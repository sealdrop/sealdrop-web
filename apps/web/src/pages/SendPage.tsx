import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  generateFileKey,
  generateIV,
  encryptMetadata,
  keyToFragment,
  fragmentToKey,
  toBase64Url,
  fromBase64Url,
  buildSendLink,
  wrapKeyWithPassphrase,
  buildPassphraseLink,
  generateAccessCode,
  wrapKeyWithAccessCode,
  buildAccessCodeLink,
  enhancedPaddedSize,
  maximumPaddedSize,
  encryptHandoffUrl,
  formatHandoffCode,
  createChainedHasher,
} from "@sealdrop/crypto";
import { CHUNK_SIZE_BYTES, DEFAULT_SEND_EXPIRY, MAX_FILE_SIZE_BYTES } from "@sealdrop/shared";
import type { SendExpiryPreset } from "@sealdrop/shared";
import { FilePicker } from "../components/FilePicker.js";
import { ExpirySelector } from "../components/ExpirySelector.js";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { EncryptionGrid } from "../components/EncryptionGrid.js";
import { InstallHint } from "../components/InstallHint.js";
import { SendDoneView } from "../components/SendDoneView.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { sendInit, uploadSendPart, sendComplete, getSendUploadStatus, retryWithBackoff, createOpenLink, getCachedPublicLimits, getPlusStatus, ApiError } from "../lib/api.js";
import { getStoredPlusToken } from "../lib/plus-token.js";
import { PlusTokenPanel } from "../components/PlusTokenPanel.js";
import { saveUploadSession, loadUploadSession, clearUploadSession, type UploadSession } from "../lib/uploadSession.js";
import { formatBytes, formatExpiry, formatLimitBytes } from "../lib/format.js";
import { FREE_TIER_MAX_FILE_BYTES } from "../lib/app-store.js";
import { usePageTitle } from "../lib/use-page-title.js";
import { clearSharedTargetPayload, getSharedTargetPayload } from "../lib/share-target.js";
import { createEncryptedUploadPartBlob, TRANSPORT_CHUNKS_PER_PART } from "../lib/encrypted-upload-stream.js";
import { isWebRtcSupported, startP2PSender, type P2PSenderState, type P2PSessionHandle } from "../lib/p2p.js";
import { LinkBox } from "../components/LinkBox.js";
import { QRCode } from "../components/QRCode.js";

type Step = "idle" | "sealing" | "uploading" | "done" | "error";
type TransferMode = "relay" | "p2p";

export function SendPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  usePageTitle(t("common.pageTitle.send"));
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState<SendExpiryPreset>(DEFAULT_SEND_EXPIRY);
  const [step, setStep] = useState<Step>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [shareLink, setShareLink] = useState("");
  const [deleteLink, setDeleteLink] = useState("");
  const [shareExpiry, setShareExpiry] = useState("");
  const [shareSize, setShareSize] = useState(0);
  const [passphrase, setPassphrase] = useState("");
  const [showPassphraseInput, setShowPassphraseInput] = useState(false);
  const [useAccessCode, setUseAccessCode] = useState(false);
  const [generatedCode, setGeneratedCode] = useState("");
  const [wantDeleteLink, setWantDeleteLink] = useState(false);
  const [note, setNote] = useState("");
  const [sharedTargetMessage, setSharedTargetMessage] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [paddingLevel, setPaddingLevel] = useState<"standard" | "enhanced" | "maximum">("standard");
  const [resumeSession, setResumeSession] = useState<UploadSession | null>(null);
  const [isResuming, setIsResuming] = useState(false);
  const [freeLimitBytes, setFreeLimitBytes] = useState(FREE_TIER_MAX_FILE_BYTES);
  const [plusLimitBytes, setPlusLimitBytes] = useState<number | null>(null);
  const [showTokenPanel, setShowTokenPanel] = useState(false);
  const [mode, setMode] = useState<TransferMode>("relay");
  const webrtcSupported = isWebRtcSupported();
  const [p2pState, setP2pState] = useState<P2PSenderState | null>(null);
  const [p2pLink, setP2pLink] = useState("");
  const [p2pProgress, setP2pProgress] = useState(0);
  const [p2pVerified, setP2pVerified] = useState<boolean | null>(null);
  const [p2pError, setP2pError] = useState("");
  const p2pSessionRef = useRef<P2PSessionHandle | null>(null);

  useEffect(() => {
    return () => {
      p2pSessionRef.current?.cancel();
      p2pSessionRef.current = null;
    };
  }, []);

  const handleStartP2P = useCallback(() => {
    if (!file || !webrtcSupported) return;
    p2pSessionRef.current?.cancel();
    setP2pLink("");
    setP2pProgress(0);
    setP2pVerified(null);
    setP2pError("");
    setP2pState("creating");
    p2pSessionRef.current = startP2PSender({
      file,
      ...(note ? { note } : {}),
      turnstileToken,
      onState: setP2pState,
      onLinkReady: (link) => setP2pLink(link),
      onProgress: setP2pProgress,
      onComplete: (verified) => setP2pVerified(verified),
      onError: (code) => {
        setTurnstileToken(null);
        setP2pError(code);
      },
    });
  }, [file, note, turnstileToken, webrtcSupported]);

  const handleCancelP2P = useCallback(() => {
    p2pSessionRef.current?.cancel();
    p2pSessionRef.current = null;
    setTurnstileToken(null);
    setP2pState(null);
    setP2pLink("");
    setP2pProgress(0);
    setP2pVerified(null);
    setP2pError("");
  }, []);

  const handlePickFile = useCallback((f: File) => {
    setFile(f);
    setErrorMsg("");
    setStep((prev) => (prev === "error" ? "idle" : prev));
  }, []);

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

  // Open on another device
  type HandoffStep = "idle" | "creating" | "ready" | "error";
  const [handoffStep, setHandoffStep] = useState<HandoffStep>("idle");
  const [handoffCode, setHandoffCode] = useState("");
  const [handoffExpiry, setHandoffExpiry] = useState("");

  useEffect(() => {
    if (location.pathname !== "/send/shared") return;

    let cancelled = false;
    async function loadSharedTarget() {
      const payload = await getSharedTargetPayload().catch(() => undefined);
      await clearSharedTargetPayload().catch(() => {});
      if (cancelled) return;

      if (!payload) {
        setSharedTargetMessage(t("send.shared.empty"));
        return;
      }

      const sharedText = [payload.title, payload.text, payload.url].filter(Boolean).join("\n");
      if (sharedText) setNote(sharedText);

      if (payload.file) {
        if (payload.file.size > MAX_FILE_SIZE_BYTES) {
          setErrorMsg(t("filePicker.tooLarge", { size: formatBytes(MAX_FILE_SIZE_BYTES) }));
          setStep("error");
          setSharedTargetMessage(t("send.shared.tooLarge"));
        } else {
          setFile(payload.file);
          setSharedTargetMessage(t("send.shared.loaded"));
        }
      } else {
        setSharedTargetMessage(t("send.shared.textOnly"));
      }
    }

    void loadSharedTarget();
    return () => { cancelled = true; };
  }, [location.pathname, t]);

  // Load any interrupted upload session saved before a page reload.
  useEffect(() => {
    setResumeSession(loadUploadSession());
  }, []);

  // Detect when the selected file matches an interrupted session.
  useEffect(() => {
    if (resumeSession && file && file.name === resumeSession.filename && file.size === resumeSession.size_bytes) {
      setIsResuming(true);
    } else {
      setIsResuming(false);
    }
  }, [file, resumeSession]);

  const dismissResume = useCallback(() => {
    clearUploadSession();
    setResumeSession(null);
    setIsResuming(false);
  }, []);

  const handleCreateOpenCode = useCallback(async () => {
    if (!shareLink) return;
    setHandoffStep("creating");
    try {
      const { secret, encryptedPayload, payloadIv, kdfSalt, kdfIterations } =
        await encryptHandoffUrl(shareLink);
      const { handoff_id } = await createOpenLink({
        encrypted_payload: encryptedPayload,
        payload_iv: payloadIv,
        kdf_salt: kdfSalt,
        kdf_iterations: kdfIterations,
      });
      setHandoffCode(formatHandoffCode(handoff_id, secret));
      setHandoffExpiry(t("common.openOnDevice.expiryDuration"));
      setHandoffStep("ready");
    } catch {
      setHandoffStep("error");
    }
  }, [shareLink, t]);

  const handleSeal = useCallback(async () => {
    if (!file) return;
    try {
      setStep("sealing");
      setProgressPct(0);

      let key: CryptoKey;
      let fileIv: Uint8Array<ArrayBuffer>;
      let totalChunkCount: number;
      let paddedSizeBytes: number | undefined;
      let file_id: string;
      let expires_at: string;
      let delete_token: string | undefined;
      let effectivePassphrase: string;
      let effectiveUseAccessCode: boolean;
      let effectiveWantDeleteLink: boolean;
      let effectiveExpiry: SendExpiryPreset;

      if (isResuming && resumeSession) {
        // ── Resume path: restore key and metadata from the saved session ──────
        const session = resumeSession;
        key = await fragmentToKey(session.key_b64);
        fileIv = new Uint8Array(fromBase64Url(session.file_iv)) as Uint8Array<ArrayBuffer>;
        totalChunkCount = session.chunk_count;
        paddedSizeBytes = session.padded_size_bytes;
        file_id = session.file_id;
        expires_at = session.expires_at;
        delete_token = session.delete_token;
        effectivePassphrase = session.passphrase ?? "";
        effectiveUseAccessCode = session.use_access_code ?? false;
        effectiveWantDeleteLink = session.want_delete_link ?? false;
        effectiveExpiry = session.expiry_preset as SendExpiryPreset;
        setStep("uploading");
      } else {
        // ── Fresh path: seal the file and call sendInit ────────────────────
        key = await generateFileKey();
        fileIv = generateIV();
        const metaIv = generateIV();

        const realChunkCount = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

        if (paddingLevel !== "standard") {
          const targetSize = paddingLevel === "enhanced"
            ? enhancedPaddedSize(file.size)
            : maximumPaddedSize(file.size);
          if (targetSize > file.size) {
            paddedSizeBytes = targetSize;
            totalChunkCount = Math.ceil(targetSize / CHUNK_SIZE_BYTES);
          } else {
            totalChunkCount = realChunkCount;
          }
        } else {
          totalChunkCount = realChunkCount;
        }

        const hasher = createChainedHasher();
        for (let i = 0; i < realChunkCount; i++) {
          const start = i * CHUNK_SIZE_BYTES;
          const end = Math.min(start + CHUNK_SIZE_BYTES, file.size);
          await hasher.update(await file.slice(start, end).arrayBuffer());
          setProgressPct(Math.round(((i + 1) / realChunkCount) * 100));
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
            chunkCount: totalChunkCount,
            padded: true,
            sha256,
            ...(paddedSizeBytes !== undefined ? { paddedSizeBytes } : {}),
            ...(note ? { note } : {}),
          },
          key,
          metaIv,
        );

        setStep("uploading");

        const result = await sendInit({
          size_bytes: file.size,
          expiry_preset: expiry,
          encrypted_metadata: toBase64Url(encryptedMeta),
          metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
          file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
          chunk_count: totalChunkCount,
          want_delete_link: wantDeleteLink,
          ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
        }) as { file_id: string; expires_at: string; delete_token?: string };

        file_id = result.file_id;
        expires_at = result.expires_at;
        delete_token = result.delete_token;
        effectivePassphrase = passphrase;
        effectiveUseAccessCode = useAccessCode;
        effectiveWantDeleteLink = wantDeleteLink;
        effectiveExpiry = expiry;

        // Persist session so a page reload can resume from the last landed part.
        saveUploadSession({
          file_id,
          key_b64: await keyToFragment(key),
          file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
          chunk_count: totalChunkCount,
          ...(paddedSizeBytes !== undefined ? { padded_size_bytes: paddedSizeBytes } : {}),
          filename: file.name,
          size_bytes: file.size,
          expires_at,
          ...(delete_token ? { delete_token } : {}),
          expiry_preset: expiry,
          ...(passphrase ? { passphrase } : {}),
          ...(useAccessCode ? { use_access_code: true } : {}),
          ...(wantDeleteLink ? { want_delete_link: true } : {}),
        });
      }

      const partCount = Math.ceil(totalChunkCount / TRANSPORT_CHUNKS_PER_PART);

      // Query which parts already landed (covers both in-session retries and cross-reload resume).
      let alreadyUploadedParts: number[] = [];
      try {
        const status = await getSendUploadStatus(file_id);
        alreadyUploadedParts = status.uploaded_parts;
      } catch {
        if (isResuming) {
          // Server no longer has this file — it expired while we were away.
          clearUploadSession();
          setResumeSession(null);
          setIsResuming(false);
          throw Object.assign(new Error("upload_expired"), { _sealdrop: true });
        }
        // Fresh path: server just created the file, proceed from part 0.
      }

      const alreadyDoneChunks = alreadyUploadedParts.length * TRANSPORT_CHUNKS_PER_PART;
      setProgressPct(Math.round((alreadyDoneChunks / totalChunkCount) * 100));

      for (let partIndex = 0; partIndex < partCount; partIndex++) {
        if (alreadyUploadedParts.includes(partIndex)) continue;

        const startChunkIndex = partIndex * TRANSPORT_CHUNKS_PER_PART;
        const endChunkIndex = Math.min(startChunkIndex + TRANSPORT_CHUNKS_PER_PART, totalChunkCount);
        const encryptedPart = await createEncryptedUploadPartBlob({
          file,
          key,
          fileIv,
          chunkCount: totalChunkCount,
          startChunkIndex,
          endChunkIndex,
          ...(paddedSizeBytes !== undefined ? { paddedSizeBytes } : {}),
          onProgress: (uploadedChunks) => {
            setProgressPct(Math.round((uploadedChunks / totalChunkCount) * 100));
          },
        });
        await retryWithBackoff(() => uploadSendPart(file_id, partIndex, encryptedPart));
      }

      await sendComplete(file_id);
      clearUploadSession();
      setResumeSession(null);
      setIsResuming(false);

      let link: string;
      let code = "";
      if (effectiveUseAccessCode) {
        code = generateAccessCode();
        const wrapped = await wrapKeyWithAccessCode(key, code);
        link = buildAccessCodeLink(file_id, wrapped.wrappedKey, wrapped.salt, wrapped.iv);
      } else if (effectivePassphrase) {
        const wrapped = await wrapKeyWithPassphrase(key, effectivePassphrase);
        link = buildPassphraseLink(file_id, wrapped.wrappedKey, wrapped.salt, wrapped.iv);
      } else {
        const keyFragment = await keyToFragment(key);
        link = buildSendLink(file_id, keyFragment);
      }
      setGeneratedCode(code);

      setShareLink(link);
      if (effectiveWantDeleteLink && delete_token) {
        const origin = window.location.origin;
        setDeleteLink(`${origin}/s/${file_id}/delete#token=${delete_token}`);
      }
      setShareExpiry(formatExpiry(expires_at, effectiveExpiry === "open-once" ? 1 : 999, t));
      setShareSize(file.size);
      setStep("done");
    } catch (err) {
      if (isResuming) {
        clearUploadSession();
        setResumeSession(null);
        setIsResuming(false);
      }
      let msg: string;
      if (err instanceof ApiError) {
        if (err.code === "too_large") {
          msg = err.serverError === "file_too_large_free_tier"
            ? t("send.errors.freeTierTooLarge")
            : t("filePicker.tooLarge", { size: formatLimitBytes(MAX_FILE_SIZE_BYTES) });
        } else if (err.code === "rate_limited") {
          msg = t("send.errors.rateLimited");
        } else if (err.code === "capacity_reached") {
          msg = t("send.errors.capacityReached");
        } else {
          msg = t("drop.uploadFailed");
        }
      } else if (err instanceof Error && err.message === "upload_expired") {
        msg = t("send.resume.expiredError");
      } else {
        msg = t("receive.errorGeneric");
      }
      setErrorMsg(msg);
      setTurnstileToken(null);
      setStep("error");
    }
  }, [file, expiry, paddingLevel, passphrase, useAccessCode, wantDeleteLink, note, turnstileToken, t, navigate, isResuming, resumeSession]);

  if (step === "done") {
    return (
      <SendDoneView
        shareLink={shareLink}
        deleteLink={deleteLink}
        shareExpiry={shareExpiry}
        shareSize={shareSize}
        generatedCode={generatedCode}
        passphrase={passphrase}
        handoffStep={handoffStep}
        handoffCode={handoffCode}
        handoffExpiry={handoffExpiry}
        onCreateOpenCode={() => void handleCreateOpenCode()}
      />
    );
  }

  if (mode === "p2p" && p2pState !== null) {
    const statusLabel =
      p2pState === "creating"
        ? t("p2p.sender.creating")
        : p2pState === "waiting_peer"
          ? t("p2p.sender.waitingPeer")
          : p2pState === "connecting"
            ? t("p2p.sender.connecting")
            : p2pState === "waiting_accept"
              ? t("p2p.sender.waitingAccept")
              : p2pState === "transferring"
                ? t("p2p.sender.transferring", { pct: p2pProgress })
                : p2pState === "reconnecting"
                  ? t("p2p.sender.reconnecting", { pct: p2pProgress })
                  : p2pState === "done"
                    ? t("p2p.sender.done")
                    : t(
                        p2pError === "p2p_peer_left" || p2pError === "p2p_cancelled"
                          ? "p2p.error.peerLeft"
                          : p2pError === "p2p_room_not_found"
                            ? "p2p.error.roomNotFound"
                            : "p2p.error.generic",
                      );

    return (
      <div className="page">
        <div className="card stack">
          <div className="nav">
            <button type="button" className="back" onClick={handleCancelP2P}>{t("common.back")}</button>
          </div>
          <div style={{ textAlign: "center" }}>
            <h1 className="title">{t("p2p.sender.heading")}</h1>
            <p className="subtitle">{statusLabel}</p>
          </div>
          {file && (
            <div className="chip-row" style={{ justifyContent: "center" }}>
              <span className="chip">{file.name}</span>
              <span className="chip">{formatBytes(file.size)}</span>
            </div>
          )}
          {p2pLink && p2pState !== "done" && p2pState !== "error" && (
            <>
              <LinkBox label={t("p2p.sender.linkLabel")} url={p2pLink} warning={t("p2p.sender.linkWarning")} />
              <QRCode url={p2pLink} />
            </>
          )}
          {(p2pState === "transferring" || p2pState === "reconnecting") && (
            <ProgressBar
              value={p2pProgress}
              label={t(p2pState === "reconnecting" ? "p2p.sender.reconnecting" : "p2p.sender.transferring", { pct: p2pProgress })}
            />
          )}
          {p2pState !== "done" && p2pState !== "error" && (
            <p className="hint" style={{ textAlign: "center" }}>{t("p2p.keepAwakeHint")}</p>
          )}
          {p2pState === "done" && p2pVerified === true && (
            <p className="hint" style={{ textAlign: "center" }}>{t("sendFile.done.integrityOk")}</p>
          )}
          {p2pState === "done" && p2pVerified === false && (
            <p className="hint" role="alert" style={{ textAlign: "center", color: "var(--de-error)" }}>
              {t("sendFile.done.integrityFailed")}
            </p>
          )}
          {p2pState === "error" && (
            <div className="stack-sm">
              <div className="error-box motion-reveal" role="alert">{statusLabel}</div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  handleCancelP2P();
                  setMode("relay");
                }}
              >
                {t("p2p.sender.switchToRelayBtn")}
              </button>
            </div>
          )}
          <div className="info-box" role="note">
            <strong>{t("p2p.disclosure.title")}</strong>{" "}
            <span>{t("p2p.disclosure.body")}</span>
          </div>
          <button type="button" className="btn btn-secondary" onClick={handleCancelP2P}>
            {p2pState === "done" || p2pState === "error" ? t("p2p.sender.newBtn") : t("p2p.cancelBtn")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="card send-card">
        <div className="send-layout">

          {/* ── Left column: identity + file ── */}
          <div className="send-col">
            <div className="nav">
              <button className="back" onClick={() => navigate("/")}>{t("common.back")}</button>
            </div>
            <div>
              <h1 className="title">{t("send.title")}</h1>
              <p className="subtitle">{t("send.subtitle")}</p>
            </div>
            <InstallHint />
            {sharedTargetMessage && (
              <div className="info-box motion-reveal" role="status">
                <strong>{t("send.shared.title")}</strong>
                <span>{sharedTargetMessage}</span>
              </div>
            )}
            {resumeSession && (step === "idle" || step === "error") && (
              <div className="info-box motion-reveal" role="status">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
                  <span>
                    <strong>{t("send.resume.bannerTitle")}</strong>{" "}
                    {t("send.resume.bannerBody", { filename: resumeSession.filename })}
                  </span>
                  <button className="back" style={{ flexShrink: 0 }} onClick={dismissResume}>
                    {t("send.resume.dismiss")}
                  </button>
                </div>
              </div>
            )}
            <FilePicker file={file} onFile={handlePickFile} maxFileSizeBytes={activeLimitBytes} unlimited={mode === "p2p"} />
            {(step === "idle" || step === "error") && mode === "relay" && plusLimitBytes !== null && (
              <PlusTokenPanel
                compact
                onStatusChange={(next) => setPlusLimitBytes(next?.active ? next.limits.max_file_size_bytes : null)}
              />
            )}
            {(step === "idle" || step === "error") && mode === "relay" && exceedsFreeLimit && (
              <div className="info-box motion-reveal" role="note">
                <strong>{t("send.freeLimitNudge.title")}</strong>{" "}
                <span>
                  {t("send.freeLimitNudge.body")}{" "}
                  <Link to="/apps">{t("send.freeLimitNudge.cta")}</Link>{" "}
                  <button
                    type="button"
                    className="back"
                    onClick={() => setShowTokenPanel((prev) => !prev)}
                  >
                    {t("plusToken.toggleBtn")}
                  </button>
                  {webrtcSupported && (
                    <>
                      {" · "}
                      <button
                        type="button"
                        className="back"
                        onClick={() => setMode("p2p")}
                      >
                        {t("send.mode.switchToP2P")}
                      </button>
                    </>
                  )}
                </span>
              </div>
            )}
            {(step === "idle" || step === "error") && mode === "relay" && plusLimitBytes === null && showTokenPanel && (
              <PlusTokenPanel
                compact
                onStatusChange={(next) => {
                  setPlusLimitBytes(next?.active ? next.limits.max_file_size_bytes : null);
                  if (next?.active) setShowTokenPanel(false);
                }}
              />
            )}
          </div>

          {/* ── Right column: options + action ── */}
          <div className="send-col">
            {(step === "idle" || step === "error") && webrtcSupported && (
              <div className="stack-sm">
                <p className="hint" id="send-mode-label">{t("send.mode.label")}</p>
                <div role="radiogroup" aria-labelledby="send-mode-label" className="seg-control">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={mode === "relay"}
                    className={`seg-btn${mode === "relay" ? " seg-btn--active" : ""}`}
                    onClick={() => setMode("relay")}
                  >
                    {t("send.mode.relay")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={mode === "p2p"}
                    className={`seg-btn${mode === "p2p" ? " seg-btn--active" : ""}`}
                    onClick={() => setMode("p2p")}
                  >
                    {t("send.mode.p2p")}
                  </button>
                </div>
              </div>
            )}

            {(step === "idle" || step === "error") && mode === "p2p" && (
              <>
                <div className="info-box motion-reveal" role="note">
                  <strong>{t("p2p.disclosure.title")}</strong>{" "}
                  <span>{t("p2p.disclosure.body")}</span>
                </div>
                <label className="sr-only" htmlFor="send-note">{t("send.notePlaceholder")}</label>
                <textarea
                  id="send-note"
                  className="input"
                  placeholder={t("send.notePlaceholder")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={3}
                  style={{ resize: "vertical" }}
                />
              </>
            )}

            {(step === "idle" || step === "error") && mode === "relay" && (
              <>
                <ExpirySelector mode="send" value={expiry} onChange={setExpiry} />

                {/* a11y: 3.3.2 - associate textarea with a label (visually hidden, placeholder remains visible) */}
                <label className="sr-only" htmlFor="send-note">{t("send.notePlaceholder")}</label>
                <textarea
                  id="send-note"
                  className="input"
                  placeholder={t("send.notePlaceholder")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={3}
                  style={{ resize: "vertical" }}
                />

                <div className="stack-sm">
                  <p className="hint" id="send-padding-label">{t("send.sizePrivacy")}</p>
                  <div role="radiogroup" aria-labelledby="send-padding-label" className="seg-control">
                    {(["standard", "enhanced", "maximum"] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        role="radio"
                        aria-checked={paddingLevel === level}
                        className={`seg-btn${paddingLevel === level ? " seg-btn--active" : ""}`}
                        onClick={() => setPaddingLevel(level)}
                      >
                        {t(`send.padding.${level}`)}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const level = paddingLevel;
                    let desc: string;
                    if (!file) {
                      desc = t(`send.padding.desc${level.charAt(0).toUpperCase() + level.slice(1)}`);
                    } else {
                      const target =
                        level === "standard" ? file.size
                        : level === "enhanced" ? enhancedPaddedSize(file.size)
                        : maximumPaddedSize(file.size);
                      desc = t("send.padding.descFile", { size: formatBytes(target) });
                    }
                    return <p key={level} className="hint seg-desc">{desc}</p>;
                  })()}
                </div>

                <div className="stack-sm">
                  <label className={`toggle-label${useAccessCode ? " toggle-label--disabled" : ""}`}>
                    <span className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={showPassphraseInput}
                        disabled={useAccessCode}
                        onChange={(e) => {
                          setShowPassphraseInput(e.target.checked);
                          if (!e.target.checked) setPassphrase("");
                        }}
                      />
                      <span aria-hidden="true" />
                    </span>
                    <span>{t("send.passphrase.label")}</span>
                  </label>
                  {showPassphraseInput && (
                    <>
                      <input
                        className="input"
                        type="password"
                        placeholder={t("send.passphrase.placeholder")}
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        autoComplete="off"
                      />
                      {passphrase.length > 0 && passphrase.length < 8 && (
                        <p className="hint" style={{ color: "var(--de-error)" }}>{t("send.passphrase.tooShort")}</p>
                      )}
                    </>
                  )}
                </div>

                <div className="stack-sm">
                  <label className="toggle-label">
                    <span className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={useAccessCode}
                        onChange={(e) => {
                          setUseAccessCode(e.target.checked);
                          if (e.target.checked) {
                            setShowPassphraseInput(false);
                            setPassphrase("");
                          }
                        }}
                      />
                      <span aria-hidden="true" />
                    </span>
                    <span>{t("send.accessCode.label")}</span>
                  </label>
                  {useAccessCode && (
                    <p className="hint">{t("send.accessCode.hint")}</p>
                  )}
                </div>

                <label className="toggle-label">
                  <span className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={wantDeleteLink}
                      onChange={(e) => setWantDeleteLink(e.target.checked)}
                    />
                    <span aria-hidden="true" />
                  </span>
                  <span>{t("send.deleteLink")}</span>
                </label>
              </>
            )}

            {step === "error" && <div className="error-box motion-reveal" role="alert">{errorMsg}</div>}

            {(step === "sealing" || step === "uploading") ? (
              <div className="stack-sm motion-reveal">
                {step === "sealing" ? (
                  <>
                    <EncryptionGrid progress={progressPct} />
                    <p className="hint" style={{ textAlign: "center" }}>
                      {t("send.hashing", { pct: progressPct })}
                    </p>
                  </>
                ) : (
                  <>
                    <ProgressBar
                      value={progressPct}
                      label={t("send.uploading", { pct: progressPct })}
                    />
                    <p className="hint" style={{ textAlign: "center" }}>
                      {t("send.uploading", { pct: progressPct })}
                    </p>
                  </>
                )}
              </div>
            ) : mode === "p2p" ? (
              <>
                <TurnstileWidget
                  onToken={setTurnstileToken}
                  onExpire={() => setTurnstileToken(null)}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!file || (turnstileEnabled && !turnstileToken)}
                  onClick={handleStartP2P}
                >
                  {t("send.mode.startP2PBtn")}
                </button>
              </>
            ) : (
              <>
                {!isResuming && !exceedsFreeLimit && (
                  <TurnstileWidget
                    onToken={setTurnstileToken}
                    onExpire={() => setTurnstileToken(null)}
                  />
                )}
                <button
                  className="btn btn-primary"
                  disabled={
                    !file ||
                    exceedsFreeLimit ||
                    (!isResuming && turnstileEnabled && !turnstileToken) ||
                    (!isResuming && showPassphraseInput && passphrase.length < 8)
                  }
                  onClick={() => void handleSeal()}
                >
                  {isResuming ? t("send.resume.resumeBtn") : t("send.sealBtn")}
                </button>
              </>
            )}

            <MultiLineText text={t("send.safety")} className="safety-label" />
          </div>

        </div>
      </div>
    </div>
  );
}
