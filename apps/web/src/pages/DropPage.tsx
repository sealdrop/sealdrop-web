import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  importPublicKey,
  generateFileKey,
  generateIV,
  encryptMetadata,
  wrapFileKey,
  wrapFileKeyV2,
  toBase64Url,
  createChainedHasher,
  KEY_EXCHANGE_XWING_V1,
  KEY_EXCHANGE_P256_V1,
} from "@sealdrop/crypto";
import { CHUNK_SIZE_BYTES, MAX_FILE_SIZE_BYTES } from "@sealdrop/shared";
import { FilePicker } from "../components/FilePicker.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { EncryptionGrid } from "../components/EncryptionGrid.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import { getReceiveSession, receiveFileInit, uploadReceivePart, receiveComplete, getReceiveUploadStatus, retryWithBackoff, getCachedPublicLimits, getPlusStatus, ApiError } from "../lib/api.js";
import { getStoredPlusToken } from "../lib/plus-token.js";
import { formatExpiry, formatLimitBytes } from "../lib/format.js";
import { FREE_TIER_MAX_FILE_BYTES } from "../lib/app-store.js";
import type { KeyExchange, ReceiveSessionResponse } from "@sealdrop/shared";
import { createEncryptedUploadPartBlob, TRANSPORT_CHUNKS_PER_PART } from "../lib/encrypted-upload-stream.js";

type Step = "loading" | "ready" | "sealing" | "uploading" | "done" | "error" | "closed";

export function DropPage() {
  const { t } = useTranslation();
  const { dropId } = useParams<{ dropId: string }>();
  const [session, setSession] = useState<ReceiveSessionResponse | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<Step>("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [freeLimitBytes, setFreeLimitBytes] = useState(FREE_TIER_MAX_FILE_BYTES);
  const [plusLimitBytes, setPlusLimitBytes] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getCachedPublicLimits().then((limits) => {
      if (!cancelled && Number.isFinite(limits.free_max_file_size_bytes) && limits.free_max_file_size_bytes > 0) {
        setFreeLimitBytes(limits.free_max_file_size_bytes);
      }
    });
    if (getStoredPlusToken()) {
      void getPlusStatus().then((status) => {
        if (!cancelled && status.active && status.limits.max_file_size_bytes > 0) {
          setPlusLimitBytes(status.limits.max_file_size_bytes);
        }
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, []);

  const activeLimitBytes = plusLimitBytes ?? freeLimitBytes;
  const exceedsFreeLimit = Boolean(file && file.size > activeLimitBytes);

  useEffect(() => {
    void (async () => {
      try {
        if (!dropId) throw new Error("no drop id");
        const s = await getReceiveSession(dropId);
        if (!s.is_open) { setStep("closed"); return; }
        setSession(s);
        setStep("ready");
      } catch (err) {
        if (err instanceof ApiError && (err.code === "not_found" || err.code === "gone")) {
          setStep("closed");
        } else {
          setErrorMsg(t("drop.errorLoad"));
          setStep("error");
        }
      }
    })();
  }, [dropId, t]);

  async function handleUpload() {
    if (!file || !session || !dropId) return;
    try {
      setStep("sealing");
      setProgressPct(0);

      const fileKey = await generateFileKey();
      const fileIv = generateIV();
      const metaIv = generateIV();
      const chunkCount = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

      let wrappingFields: {
        key_exchange: KeyExchange;
        wrapped_file_key: string;
        wrapped_key_iv: string;
        ephemeral_public_key?: string;
        kem_ciphertext?: string;
      };

      if (session.key_exchange === KEY_EXCHANGE_XWING_V1) {
        const wrapping = await wrapFileKeyV2(fileKey, session.public_key, dropId);
        wrappingFields = {
          key_exchange: session.key_exchange,
          wrapped_file_key: wrapping.wrappedKey,
          kem_ciphertext: wrapping.kemCiphertext,
          wrapped_key_iv: wrapping.wrappedKeyIv,
        };
      } else if (session.key_exchange === KEY_EXCHANGE_P256_V1) {
        // Legacy drop created before the X-Wing migration.
        const ownerPubKey = await importPublicKey(session.public_key);
        const wrapping = await wrapFileKey(fileKey, ownerPubKey);
        wrappingFields = {
          key_exchange: session.key_exchange,
          wrapped_file_key: wrapping.wrappedKey,
          ephemeral_public_key: wrapping.ephemeralPublicKey,
          wrapped_key_iv: wrapping.wrappedKeyIv,
        };
      } else {
        throw new Error("UNSUPPORTED_KEY_EXCHANGE");
      }

      const hasher = createChainedHasher();
      for (let i = 0; i < chunkCount; i++) {
        const start = i * CHUNK_SIZE_BYTES;
        const end = Math.min(start + CHUNK_SIZE_BYTES, file.size);
        await hasher.update(await file.slice(start, end).arrayBuffer());
        setProgressPct(Math.round(((i + 1) / chunkCount) * 100));
      }
      const sha256 = toBase64Url(hasher.digest()!);
      setProgressPct(0);

      const encryptedMeta = await encryptMetadata(
        {
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          storageFormat: "stream-v1",
          chunkSizeBytes: CHUNK_SIZE_BYTES,
          padded: true,
          chunkCount,
          sha256,
        },
        fileKey,
        metaIv,
      );

      setStep("uploading");

      const { received_file_id } = await receiveFileInit(dropId, {
        size_bytes: file.size,
        chunk_count: chunkCount,
        encrypted_metadata: toBase64Url(encryptedMeta),
        metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
        file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
        ...wrappingFields,
      });

      const partCount = Math.ceil(chunkCount / TRANSPORT_CHUNKS_PER_PART);

      // Query which parts already landed (in-session resume after a failed part).
      let alreadyUploadedParts: number[] = [];
      try {
        const status = await getReceiveUploadStatus(dropId, received_file_id);
        alreadyUploadedParts = status.uploaded_parts;
      } catch {
        // 404 or network error — proceed from scratch.
      }

      // Pre-fill progress bar with already-completed parts.
      const alreadyDoneChunks = alreadyUploadedParts.length * TRANSPORT_CHUNKS_PER_PART;
      setProgressPct(Math.round((alreadyDoneChunks / chunkCount) * 100));

      for (let partIndex = 0; partIndex < partCount; partIndex++) {
        if (alreadyUploadedParts.includes(partIndex)) continue;

        const startChunkIndex = partIndex * TRANSPORT_CHUNKS_PER_PART;
        const endChunkIndex = Math.min(startChunkIndex + TRANSPORT_CHUNKS_PER_PART, chunkCount);
        const encryptedPart = await createEncryptedUploadPartBlob({
          file,
          key: fileKey,
          fileIv,
          chunkCount,
          startChunkIndex,
          endChunkIndex,
          onProgress: (uploadedChunks) => {
            setProgressPct(Math.round((uploadedChunks / chunkCount) * 100));
          },
        });
        await retryWithBackoff(() => uploadReceivePart(dropId, received_file_id, partIndex, encryptedPart));
      }

      await receiveComplete(dropId, received_file_id);
      setProgressPct(100);
      setStep("done");
    } catch (err) {
      if (err instanceof ApiError && (err.code === "not_found" || err.code === "gone")) {
        setStep("closed");
      } else if (err instanceof ApiError && err.code === "too_large") {
        setErrorMsg(
          err.serverError === "file_too_large_free_tier"
            ? t("send.errors.freeTierTooLarge")
            : t("filePicker.tooLarge", { size: formatLimitBytes(MAX_FILE_SIZE_BYTES) }),
        );
        setStep("error");
      } else if (err instanceof ApiError && err.code === "rate_limited") {
        setErrorMsg(t("send.errors.rateLimited"));
        setStep("error");
      } else if (err instanceof ApiError && err.code === "capacity_reached") {
        setErrorMsg(t("send.errors.capacityReached"));
        setStep("error");
      } else if (err instanceof Error && err.message === "UNSUPPORTED_KEY_EXCHANGE") {
        setErrorMsg(t("drop.unsupported"));
        setStep("error");
      } else {
        setErrorMsg(t("drop.uploadFailed"));
        setStep("error");
      }
    }
  }

  if (step === "loading") {
    return (
      <div className="page">
        <div className="card" style={{ textAlign: "center" }}>
          <p className="subtitle">{t("drop.loading")}</p>
        </div>
      </div>
    );
  }

  if (step === "closed") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">🔒</div>
          <h1 className="title">{t("drop.closed.title")}</h1>
          <p className="subtitle">{t("drop.closed.subtitle")}</p>
          <a href="/" className="btn btn-secondary">{t("common.goToSealDrop")}</a>
        </div>
      </div>
    );
  }

  if (step === "done") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">✅</div>
          <h1 className="title">{t("drop.done.title")}</h1>
          <p className="subtitle">{t("drop.done.subtitle")}</p>
          <a href="/" className="btn btn-secondary">{t("common.goToSealDrop")}</a>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="card stack">
        <div className="success-icon" style={{ textAlign: "center" }} aria-hidden="true">📥</div>
        <div>
          <h1 className="title">{t("drop.ready.title")}</h1>
          {session && (
            <p className="subtitle">{formatExpiry(session.expires_at, undefined, t)} · {session.received_file_count}/{session.max_files} files</p>
          )}
        </div>

        <FilePicker file={file} onFile={setFile} maxFileSizeBytes={activeLimitBytes} />
        {(step === "ready" || step === "error") && exceedsFreeLimit && (
          <div className="info-box motion-reveal" role="note">
            <strong>{t("send.freeLimitNudge.title")}</strong>{" "}
            <span>
              {t("send.freeLimitNudge.body")}{" "}
              <Link to="/apps">{t("send.freeLimitNudge.cta")}</Link>
            </span>
          </div>
        )}

        {step === "error" && <div className="error-box motion-reveal" role="alert">{errorMsg}</div>}

        {step === "sealing" || step === "uploading" ? (
          <div className="stack-sm motion-reveal">
            {step === "sealing" ? (
              <>
                <EncryptionGrid progress={progressPct} />
                <p className="hint" style={{ textAlign: "center" }}>
                  {t("drop.ready.sealing")}
                </p>
              </>
            ) : (
              <>
                <ProgressBar
                  value={progressPct}
                  label={t("drop.ready.uploading", { pct: progressPct })}
                />
                <p className="hint" style={{ textAlign: "center" }}>
                  {t("drop.ready.uploading", { pct: progressPct })}
                </p>
              </>
            )}
          </div>
        ) : (
          <button className="btn btn-primary" disabled={!file || exceedsFreeLimit} onClick={() => void handleUpload()}>
            {t("drop.ready.sealBtn")}
          </button>
        )}

        <MultiLineText text={t("drop.ready.safety")} className="safety-label" />
        <OpenInAppBanner />
      </div>
    </div>
  );
}
