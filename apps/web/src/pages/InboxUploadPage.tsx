import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  computePublicKeyFingerprint,
  createChainedHasher,
  encryptMetadata,
  generateFileKey,
  generateIV,
  KEY_EXCHANGE_XWING_V1,
  parseInboxFingerprint,
  toBase64Url,
  wrapFileKeyV2,
} from "@sealdrop/crypto";
import {
  CHUNK_SIZE_BYTES,
  INBOX_SENDER_NAME_MAX_CHARS,
  normalizeInboxDomain,
  type InboxPublicInfoResponse,
} from "@sealdrop/shared";
import { FilePicker } from "../components/FilePicker.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { EncryptionGrid } from "../components/EncryptionGrid.js";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import {
  ApiError,
  getInboxUploadStatus,
  getPersonalInbox,
  inboxComplete,
  inboxFileInit,
  resolveDomainInbox,
  retryWithBackoff,
  uploadInboxPart,
} from "../lib/api.js";
import { createEncryptedUploadPartBlob, TRANSPORT_CHUNKS_PER_PART } from "../lib/encrypted-upload-stream.js";
import { usePageTitle } from "../lib/use-page-title.js";

type Step = "loading" | "ready" | "sealing" | "uploading" | "done" | "error" | "unavailable" | "fp_mismatch";

function useNoIndex() {
  useEffect(() => {
    const existing = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (existing) {
      const prev = existing.getAttribute("content");
      existing.setAttribute("content", "noindex, nofollow");
      return () => {
        if (prev !== null) existing.setAttribute("content", prev);
        else existing.remove();
      };
    }
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);
}

export function InboxUploadPage() {
  const { t } = useTranslation();
  const { inboxId } = useParams<{ inboxId: string }>();
  useNoIndex();
  usePageTitle(t("inbox.upload.pageTitle"));

  const [info, setInfo] = useState<InboxPublicInfoResponse | null>(null);
  const [resolvedInboxId, setResolvedInboxId] = useState<string>("");
  const [verifiedDomain, setVerifiedDomain] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<string>("");
  const [expectedFp, setExpectedFp] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [senderName, setSenderName] = useState("");
  const [note, setNote] = useState("");
  const [uploadPin, setUploadPin] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [unavailableReason, setUnavailableReason] = useState<"not_found" | "paused" | "inactive" | "full">("not_found");
  const [errorMsg, setErrorMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStep("loading");
    setErrorMsg("");
    const pinnedFp = parseInboxFingerprint(window.location.hash);
    const domainParam = inboxId && (inboxId.startsWith("@") || inboxId.includes("."))
      ? normalizeInboxDomain(inboxId)
      : null;
    setExpectedFp(pinnedFp);
    setVerifiedDomain(null);
    setResolvedInboxId("");
    setInfo(null);

    void (async () => {
      try {
        if (!inboxId) throw new ApiError("not_found", 404);
        if (domainParam) {
          const resolved = await resolveDomainInbox(domainParam);
          if (cancelled) return;
          const computedFp = await computePublicKeyFingerprint(resolved.public_key);
          if (cancelled) return;
          setInfo(resolved);
          setResolvedInboxId(resolved.inbox_id);
          setFingerprint(computedFp);
          setVerifiedDomain(resolved.domain);
          if (computedFp !== resolved.fingerprint || (pinnedFp && pinnedFp !== computedFp)) {
            setStep("fp_mismatch");
            return;
          }
          if (!resolved.is_accepting) {
            setUnavailableReason(resolved.unavailable_reason ?? "paused");
            setStep("unavailable");
            return;
          }
          setStep("ready");
          return;
        }

        const data = await getPersonalInbox(inboxId);
        if (cancelled) return;
        const computedFp = await computePublicKeyFingerprint(data.public_key);
        if (cancelled) return;
        setInfo(data);
        setResolvedInboxId(data.inbox_id || inboxId);
        setFingerprint(computedFp);

        if (pinnedFp && pinnedFp !== computedFp) {
          setStep("fp_mismatch");
          return;
        }
        if (!data.is_accepting) {
          setUnavailableReason(data.unavailable_reason ?? "paused");
          setStep("unavailable");
          return;
        }
        setStep("ready");
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.serverError === "fingerprint_mismatch")) {
          setStep("fp_mismatch");
        } else if (err instanceof ApiError && (err.code === "not_found" || err.code === "gone" || err.status === 404 || err.status === 400)) {
          setUnavailableReason("not_found");
          setStep("unavailable");
        } else {
          setErrorMsg(t("inbox.upload.errorLoad"));
          setStep("error");
        }
      }
    })();

    return () => { cancelled = true; };
  }, [inboxId, loadAttempt, t]);

  async function handleUpload() {
    const targetInboxId = resolvedInboxId || info?.inbox_id || inboxId;
    if (!file || !info || !targetInboxId) return;
    if (info.key_exchange !== KEY_EXCHANGE_XWING_V1) {
      setErrorMsg(t("inbox.upload.errorUnsupported"));
      setStep("error");
      return;
    }
    if (info.requires_pin && !uploadPin.trim()) {
      setErrorMsg(t("inbox.upload.errorPinRequired"));
      setStep("error");
      return;
    }

    try {
      setErrorMsg("");
      setStep("sealing");
      setProgressPct(0);

      const fileKey = await generateFileKey();
      const fileIv = generateIV();
      const metaIv = generateIV();
      const chunkCount = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

      const wrapping = await wrapFileKeyV2(fileKey, info.public_key, targetInboxId);

      const hasher = createChainedHasher();
      for (let i = 0; i < chunkCount; i++) {
        const start = i * CHUNK_SIZE_BYTES;
        const end = Math.min(start + CHUNK_SIZE_BYTES, file.size);
        await hasher.update(await file.slice(start, end).arrayBuffer());
        setProgressPct(Math.round(((i + 1) / chunkCount) * 100));
      }
      const sha256 = toBase64Url(hasher.digest()!);
      setProgressPct(0);

      const trimmedSender = senderName.trim();
      const trimmedNote = note.trim();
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
          ...(trimmedSender ? { senderName: trimmedSender } : {}),
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
        fileKey,
        metaIv,
      );

      setStep("uploading");

      const { file_id } = await inboxFileInit(
        targetInboxId,
        {
          size_bytes: file.size,
          chunk_count: chunkCount,
          key_exchange: KEY_EXCHANGE_XWING_V1,
          encrypted_metadata: toBase64Url(encryptedMeta),
          metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
          file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
          wrapped_file_key: wrapping.wrappedKey,
          kem_ciphertext: wrapping.kemCiphertext,
          wrapped_key_iv: wrapping.wrappedKeyIv,
          ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
        },
        info.requires_pin ? uploadPin : undefined,
      );

      const partCount = Math.ceil(chunkCount / TRANSPORT_CHUNKS_PER_PART);
      let alreadyUploadedParts: number[] = [];
      try {
        const status = await getInboxUploadStatus(targetInboxId, file_id);
        alreadyUploadedParts = status.uploaded_parts;
      } catch {
        // Proceed from scratch if status lookup fails.
      }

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
        await retryWithBackoff(() => uploadInboxPart(targetInboxId, file_id, partIndex, encryptedPart));
      }

      await inboxComplete(targetInboxId, file_id);
      setProgressPct(100);
      setStep("done");
    } catch (err) {
      setTurnstileToken(null);
      if (err instanceof ApiError) {
        if (err.serverError === "pin_required") {
          setErrorMsg(t("inbox.upload.errorPinRequired"));
          setStep("error");
          return;
        }
        if (err.serverError === "invalid_pin") {
          setErrorMsg(t("inbox.upload.errorPinInvalid"));
          setStep("error");
          return;
        }
        if (err.serverError === "too_many_pin_attempts") {
          setErrorMsg(t("inbox.upload.errorPinRateLimited"));
          setStep("error");
          return;
        }
        if (err.serverError === "inbox_paused" || err.serverError === "inbox_inactive" || err.serverError === "inbox_full") {
          setUnavailableReason(
            err.serverError === "inbox_paused"
              ? "paused"
              : err.serverError === "inbox_inactive"
                ? "inactive"
                : "full",
          );
          setStep("unavailable");
          return;
        }
        if (err.code === "too_large") {
          setErrorMsg(t("inbox.upload.errorTooLarge"));
          setStep("error");
          return;
        }
        if (err.code === "rate_limited") {
          setErrorMsg(t("send.errors.rateLimited"));
          setStep("error");
          return;
        }
        if (err.code === "capacity_reached") {
          setErrorMsg(t("send.errors.capacityReached"));
          setStep("error");
          return;
        }
      }
      setErrorMsg(t("inbox.upload.errorUpload"));
      setStep("error");
    }
  }

  if (step === "loading") {
    return (
      <div className="page">
        <div className="card" style={{ textAlign: "center" }}>
          <p className="subtitle">{t("inbox.upload.loading")}</p>
        </div>
      </div>
    );
  }

  if (step === "error" && !info) {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">⚠️</div>
          <h1 className="title">{t("inbox.upload.errorTitle")}</h1>
          <div className="error-box motion-reveal" role="alert">{errorMsg || t("inbox.upload.errorLoad")}</div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setLoadAttempt((n) => n + 1)}
          >
            {t("inbox.upload.retryBtn")}
          </button>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  if (step === "fp_mismatch") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">⚠️</div>
          <h1 className="title">{t("inbox.upload.fpMismatchTitle")}</h1>
          <div className="error-box" role="alert">{t("inbox.upload.fpMismatch")}</div>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  if (step === "unavailable") {
    const subtitleKey =
      unavailableReason === "paused"
        ? "inbox.upload.paused"
        : unavailableReason === "inactive"
          ? "inbox.upload.inactive"
          : unavailableReason === "full"
            ? "inbox.upload.full"
            : "inbox.upload.notFound";
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">🔒</div>
          <h1 className="title">{t("inbox.upload.unavailableTitle")}</h1>
          <p className="subtitle">{t(subtitleKey)}</p>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  if (step === "done") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">✅</div>
          <h1 className="title">{t("inbox.upload.doneTitle")}</h1>
          <p className="subtitle">{t("inbox.upload.doneSubtitle", { name: info?.display_name ?? "" })}</p>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setFile(null);
              setNote("");
              setProgressPct(0);
              setTurnstileToken(null);
              setStep("ready");
            }}
          >
            {t("inbox.upload.sendAnother")}
          </button>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
          <Link to="/abuse" className="hint">{t("inbox.upload.reportAbuse")}</Link>
        </div>
      </div>
    );
  }

  const exceedsLimit = Boolean(file && info && file.size > info.max_file_size_bytes);
  const fpShort = fingerprint ? `${fingerprint.slice(0, 8)}…${fingerprint.slice(-6)}` : "";

  return (
    <div className="page">
      <div className="card stack">
        <div className="success-icon" style={{ textAlign: "center" }} aria-hidden="true">📬</div>
        <div>
          <h1 className="title">{info ? t("inbox.upload.title", { name: info.display_name }) : t("inbox.upload.pageTitle")}</h1>
          <p className="subtitle">{t("inbox.upload.subtitle")}</p>
          {fpShort && (
            <p className="hint" style={{ marginTop: "0.35rem" }}>
              {verifiedDomain
                ? t("inbox.upload.dnsVerified", { domain: verifiedDomain, fp: fpShort })
                : expectedFp
                  ? t("inbox.upload.fpVerified", { fp: fpShort })
                  : t("inbox.upload.fpUnpinned", { fp: fpShort })}
            </p>
          )}
        </div>

        <FilePicker file={file} onFile={setFile} {...(info ? { maxFileSizeBytes: info.max_file_size_bytes } : {})} />
        {exceedsLimit && (
          <p className="hint motion-reveal" role="alert" style={{ color: "var(--de-error)" }}>
            {t("inbox.upload.errorTooLarge")}
          </p>
        )}

        <div className="stack-sm">
          <label className="label" htmlFor="inbox-sender-name">{t("inbox.upload.senderNameLabel")}</label>
          <input
            id="inbox-sender-name"
            className="input"
            type="text"
            maxLength={INBOX_SENDER_NAME_MAX_CHARS}
            placeholder={t("inbox.upload.senderNamePlaceholder")}
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            disabled={step === "sealing" || step === "uploading"}
          />
        </div>

        <div className="stack-sm">
          <label className="label" htmlFor="inbox-note">{t("inbox.upload.noteLabel")}</label>
          <textarea
            id="inbox-note"
            className="input"
            rows={2}
            maxLength={1000}
            placeholder={t("inbox.upload.notePlaceholder")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={step === "sealing" || step === "uploading"}
          />
        </div>

        {info?.requires_pin && (
          <div className="stack-sm">
            <label className="label" htmlFor="inbox-pin">{t("inbox.upload.pinLabel")}</label>
            <input
              id="inbox-pin"
              className="input"
              type="password"
              autoComplete="off"
              placeholder={t("inbox.upload.pinPlaceholder")}
              value={uploadPin}
              onChange={(e) => setUploadPin(e.target.value)}
              disabled={step === "sealing" || step === "uploading"}
            />
          </div>
        )}

        {step === "error" && <div className="error-box motion-reveal" role="alert">{errorMsg}</div>}

        {step === "sealing" || step === "uploading" ? (
          <div className="stack-sm motion-reveal">
            {step === "sealing" ? (
              <>
                <EncryptionGrid progress={progressPct} />
                <p className="hint" style={{ textAlign: "center" }}>{t("inbox.upload.sealing")}</p>
              </>
            ) : (
              <>
                <ProgressBar value={progressPct} label={t("inbox.upload.uploading", { pct: progressPct })} />
                <p className="hint" style={{ textAlign: "center" }}>{t("inbox.upload.uploading", { pct: progressPct })}</p>
              </>
            )}
          </div>
        ) : (
          <>
            <TurnstileWidget
              onToken={setTurnstileToken}
              onExpire={() => setTurnstileToken(null)}
            />
            <button
              className="btn btn-primary"
              disabled={!file || exceedsLimit || (turnstileEnabled && !turnstileToken) || Boolean(info?.requires_pin && !uploadPin.trim())}
              onClick={() => void handleUpload()}
            >
              {t("inbox.upload.sealBtn")}
            </button>
          </>
        )}

        <MultiLineText text={t("inbox.upload.safety")} className="safety-label" />
        <OpenInAppBanner />
        <div style={{ textAlign: "center" }}>
          <Link to="/abuse" className="hint">{t("inbox.upload.reportAbuse")}</Link>
        </div>
      </div>
    </div>
  );
}
