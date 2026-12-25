import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  buildInboxLink,
  CHUNK_SIZE_BYTES,
  computePublicKeyFingerprint,
  createChainedHasher,
  decryptMetadata,
  decryptStream,
  fromBase64Url,
  parseInboxOwnerFragment,
  parseXWingPrivateKeyFragment,
  toBase64Url,
  unwrapFileKeyV2,
  unwrapP2PKnock,
  type FileMetadata,
  type P2PKnockPayload,
} from "@sealdrop/crypto";
import {
  INBOX_DISPLAY_NAME_MAX_CHARS,
  INBOX_PIN_MAX_CHARS,
  INBOX_PIN_MIN_CHARS,
  P2P_ROOM_ID_PATTERN,
  type InboxFileRecord,
  type InboxKnockRecord,
  type InboxOwnerStatus,
} from "@sealdrop/shared";
import {
  ApiError,
  burnPersonalInbox,
  deleteInboxKnock,
  deleteInboxOwnerFile,
  getInboxOwnerFileBlob,
  getInboxOwnerFiles,
  getInboxOwnerKnocks,
  updatePersonalInbox,
} from "../lib/api.js";
import {
  computePaddedTotalLength,
  downloadStream,
  DownloadTooLargeForMemoryError,
  formatBytes,
  formatExpiry,
  needsLargeDownloadWarning,
  prepareStreamingDownload,
} from "../lib/format.js";
import {
  classifyPreviewKind,
  collectStreamBytes,
  isSafePreviewPayload,
  safePreviewMimeType,
  saveBlobToDisk,
  type PreviewKind,
} from "../lib/preview.js";
import { LinkBox } from "../components/LinkBox.js";
import { CopyButton } from "../components/CopyButton.js";
import { QRCode } from "../components/QRCode.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import { usePageTitle } from "../lib/use-page-title.js";

interface InboxFileEntry {
  record: InboxFileRecord;
  meta: FileMetadata | null;
  unlocking: boolean;
  previewing: boolean;
  deleting: boolean;
  done: boolean;
  error: string;
  progressPct: number;
}

interface ActivePreview {
  fileId: string;
  filename: string;
  sizeBytes: number;
  kind: PreviewKind;
  blob: Blob;
  url: string | null;
  text: string | null;
}

interface DecryptedKnockEntry {
  record: InboxKnockRecord;
  payload: P2PKnockPayload;
  busy: boolean;
}

const KNOCK_POLL_INTERVAL_MS = 5000;
const P2P_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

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

export function InboxOwnerPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { inboxId } = useParams<{ inboxId: string }>();
  useNoIndex();
  usePageTitle(t("inbox.owner.pageTitle"));

  const [inbox, setInbox] = useState<InboxOwnerStatus | null>(null);
  const [files, setFiles] = useState<InboxFileEntry[]>([]);
  const [publicLink, setPublicLink] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [secretKey, setSecretKey] = useState<string | null>(null);
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [pinDraft, setPinDraft] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [burning, setBurning] = useState(false);
  const [preview, setPreview] = useState<ActivePreview | null>(null);
  const [knocks, setKnocks] = useState<DecryptedKnockEntry[]>([]);
  const previewUrlRef = useRef<string | null>(null);
  const dismissedKnockIdsRef = useRef<Set<string>>(new Set());

  const closePreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const decryptFileMetadata = useCallback(async (record: InboxFileRecord, sk: string, id: string): Promise<FileMetadata | null> => {
    try {
      const fileKey = await unwrapFileKeyV2(
        record.wrapped_file_key,
        record.kem_ciphertext,
        record.wrapped_key_iv,
        sk,
        id,
      );
      const metaIv = new Uint8Array(fromBase64Url(record.metadata_iv)) as Uint8Array<ArrayBuffer>;
      const encMeta = fromBase64Url(record.encrypted_metadata);
      return await decryptMetadata(encMeta, fileKey, metaIv);
    } catch {
      return null;
    }
  }, []);

  const loadInbox = useCallback(async (id: string, sk: string, ot: string) => {
    const data = await getInboxOwnerFiles(id, ot);
    const fp = await computePublicKeyFingerprint(data.inbox.public_key);
    setInbox(data.inbox);
    setDisplayNameDraft(data.inbox.display_name);
    setFingerprint(fp);
    setPublicLink(buildInboxLink(id, fp));

    const entries = await Promise.all(
      data.files.map(async (record): Promise<InboxFileEntry> => ({
        record,
        meta: await decryptFileMetadata(record, sk, id),
        unlocking: false,
        previewing: false,
        deleting: false,
        done: false,
        error: "",
        progressPct: 0,
      })),
    );
    setFiles(entries);
  }, [decryptFileMetadata]);

  useEffect(() => {
    let cancelled = false;
    const creds = parseInboxOwnerFragment(window.location.hash);
    if (!creds || !parseXWingPrivateKeyFragment(creds.secretKey) || !inboxId) {
      setPageError(t("inbox.owner.errorMissingKey"));
      setLoading(false);
      return;
    }

    setSecretKey(creds.secretKey);
    setOwnerToken(creds.ownerToken);

    void (async () => {
      try {
        await loadInbox(inboxId, creds.secretKey, creds.ownerToken);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "forbidden") {
          setPageError(t("inbox.owner.errorForbidden"));
        } else if (err instanceof ApiError && (err.code === "not_found" || err.code === "gone")) {
          setPageError(t("inbox.owner.errorNotFound"));
        } else {
          setPageError(t("inbox.owner.errorLoad"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [inboxId, loadInbox, t]);

  useEffect(() => {
    if (!inboxId || !secretKey || !ownerToken || pageError) return;
    let cancelled = false;
    let inFlight = false;

    const pollKnocks = async () => {
      if (cancelled || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const res = await getInboxOwnerKnocks(inboxId, ownerToken);
        if (cancelled) return;
        const nowMs = Date.now();
        const active = res.knocks.filter((k) => {
          if (dismissedKnockIdsRef.current.has(k.knock_id)) return false;
          const expiresMs = Date.parse(k.expires_at);
          return Number.isFinite(expiresMs) && expiresMs > nowMs;
        });
        const decrypted: DecryptedKnockEntry[] = [];
        for (const record of active) {
          try {
            const payload = await unwrapP2PKnock(
              {
                keyExchange: record.key_exchange,
                kemCiphertext: record.kem_ciphertext,
                wrappedKey: record.wrapped_key,
                wrappedKeyIv: record.wrapped_key_iv,
                encryptedPayload: record.encrypted_payload,
                payloadIv: record.payload_iv,
              },
              secretKey,
              inboxId,
            );
            if (!P2P_ROOM_ID_PATTERN.test(payload.roomId) || !P2P_KEY_PATTERN.test(payload.masterKey)) {
              continue;
            }
            decrypted.push({ record, payload, busy: false });
          } catch {
            // Skip malformed or undecryptable knocks without failing the page.
          }
        }
        if (!cancelled) setKnocks(decrypted);
      } catch {
        // Ignore transient polling failures.
      } finally {
        inFlight = false;
      }
    };

    void pollKnocks();
    const intervalId = window.setInterval(() => { void pollKnocks(); }, KNOCK_POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void pollKnocks();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [inboxId, secretKey, ownerToken, pageError]);

  async function handleAcceptKnock(entry: DecryptedKnockEntry) {
    if (!inboxId || !ownerToken) return;
    const knockId = entry.record.knock_id;
    dismissedKnockIdsRef.current.add(knockId);
    setKnocks((prev) => prev.map((k) => (k.record.knock_id === knockId ? { ...k, busy: true } : k)));
    await deleteInboxKnock(inboxId, knockId, ownerToken).catch(() => {});
    setKnocks((prev) => prev.filter((k) => k.record.knock_id !== knockId));
    navigate(`/p/${entry.payload.roomId}#key=${entry.payload.masterKey}`);
  }

  async function handleDismissKnock(entry: DecryptedKnockEntry) {
    if (!inboxId || !ownerToken) return;
    const knockId = entry.record.knock_id;
    dismissedKnockIdsRef.current.add(knockId);
    setKnocks((prev) => prev.filter((k) => k.record.knock_id !== knockId));
    await deleteInboxKnock(inboxId, knockId, ownerToken).catch(() => {});
  }

  async function handleRefresh() {
    if (!inboxId || !secretKey || !ownerToken || refreshing) return;
    setRefreshing(true);
    setStatusMsg("");
    try {
      await loadInbox(inboxId, secretKey, ownerToken);
    } catch {
      setStatusMsg(t("inbox.owner.errorRefresh"));
    } finally {
      setRefreshing(false);
    }
  }

  async function handlePreview(fileId: string) {
    const entry = files.find((f) => f.record.file_id === fileId);
    if (!entry || !inboxId || !secretKey || !ownerToken || !entry.meta) return;

    const kind = classifyPreviewKind(entry.meta.filename, entry.meta.mimeType, entry.meta.sizeBytes);
    if (!kind) return;

    setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, previewing: true, error: "", progressPct: 0 } : f)));
    try {
      const r = entry.record;
      const fileKey = await unwrapFileKeyV2(r.wrapped_file_key, r.kem_ciphertext, r.wrapped_key_iv, secretKey, inboxId);
      const fileIv = new Uint8Array(fromBase64Url(r.file_iv)) as Uint8Array<ArrayBuffer>;
      const meta = entry.meta;
      const chunkCount = meta.chunkCount ?? r.chunk_count;
      const chunkSizeBytes = meta.chunkSizeBytes ?? CHUNK_SIZE_BYTES;
      const decryptLength = meta.paddedSizeBytes
        ?? (meta.padded
          ? computePaddedTotalLength(meta.sizeBytes, chunkCount, chunkSizeBytes)
          : meta.sizeBytes);

      const encryptedStream = await getInboxOwnerFileBlob(inboxId, r.file_id, ownerToken);
      const plaintextStream = decryptStream(encryptedStream, fileKey, fileIv, decryptLength, (bytesDecrypted) => {
        setFiles((prev) =>
          prev.map((f) => (
            f.record.file_id === fileId
              ? { ...f, progressPct: Math.min(99, Math.round((bytesDecrypted / decryptLength) * 100)) }
              : f
          )),
        );
      }, chunkSizeBytes);

      const hasher = createChainedHasher();
      const bytes = await collectStreamBytes(plaintextStream, meta.sizeBytes, (chunk) => hasher.update(chunk));
      if (bytes.byteLength !== meta.sizeBytes) {
        throw new Error("truncated_preview_stream");
      }
      if (meta.sha256) {
        const digest = hasher.digest();
        if (digest === null || toBase64Url(digest) !== meta.sha256) {
          setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, previewing: false, error: t("inbox.owner.errorIntegrity") } : f)));
          return;
        }
      }
      if (!isSafePreviewPayload(bytes, kind)) {
        throw new Error("unsafe_preview_payload");
      }

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }

      const safeMime = safePreviewMimeType(meta.mimeType, kind, meta.filename);
      const blob = new Blob([bytes], { type: safeMime });
      if (kind === "text") {
        const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        setPreview({ fileId: r.file_id, filename: meta.filename, sizeBytes: meta.sizeBytes, kind, blob, url: null, text });
      } else {
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreview({ fileId: r.file_id, filename: meta.filename, sizeBytes: meta.sizeBytes, kind, blob, url, text: null });
      }
      setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, previewing: false, progressPct: 100 } : f)));
    } catch {
      setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, previewing: false, error: t("inbox.owner.previewError") } : f)));
    }
  }

  async function handleDownload(fileId: string) {
    const idx = files.findIndex((f) => f.record.file_id === fileId);
    const entry = idx >= 0 ? files[idx] : undefined;
    if (!entry || !inboxId || !secretKey || !ownerToken) return;

    setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, unlocking: true, error: "", progressPct: 0 } : f)));
    try {
      const preparedWritable = prepareStreamingDownload(entry.meta?.filename ?? t("inbox.owner.sealedFile", { n: idx + 1 }));
      const writable = preparedWritable ? await preparedWritable : undefined;
      const r = entry.record;
      const fileKey = await unwrapFileKeyV2(r.wrapped_file_key, r.kem_ciphertext, r.wrapped_key_iv, secretKey, inboxId);
      const metaIv = new Uint8Array(fromBase64Url(r.metadata_iv)) as Uint8Array<ArrayBuffer>;
      const fileIv = new Uint8Array(fromBase64Url(r.file_iv)) as Uint8Array<ArrayBuffer>;
      const meta = entry.meta ?? await decryptMetadata(fromBase64Url(r.encrypted_metadata), fileKey, metaIv);

      const chunkCount = meta.chunkCount ?? r.chunk_count;
      const chunkSizeBytes = meta.chunkSizeBytes ?? CHUNK_SIZE_BYTES;
      const decryptLength = meta.paddedSizeBytes
        ?? (meta.padded
          ? computePaddedTotalLength(meta.sizeBytes, chunkCount, chunkSizeBytes)
          : meta.sizeBytes);

      const encryptedStream = await getInboxOwnerFileBlob(inboxId, r.file_id, ownerToken);
      const plaintextStream = decryptStream(encryptedStream, fileKey, fileIv, decryptLength, (bytesDecrypted) => {
        setFiles((prev) =>
          prev.map((f) => (
            f.record.file_id === fileId
              ? { ...f, progressPct: Math.min(99, Math.round((bytesDecrypted / decryptLength) * 100)) }
              : f
          )),
        );
      }, chunkSizeBytes);

      const hasher = createChainedHasher();
      await downloadStream(meta.filename, plaintextStream, {
        maxBytes: meta.sizeBytes,
        totalBytes: meta.sizeBytes,
        mimeType: meta.mimeType,
        ...(writable ? { preparedWritable: writable } : {}),
        onChunk: (chunk) => hasher.update(chunk),
      });

      if (meta.sha256) {
        const digest = hasher.digest();
        if (digest === null || toBase64Url(digest) !== meta.sha256) {
          setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, meta, unlocking: false, error: t("inbox.owner.errorIntegrity") } : f)));
          return;
        }
      }

      setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, meta, unlocking: false, done: true, progressPct: 100 } : f)));
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, unlocking: false } : f)));
        return;
      }
      const msg = err instanceof DownloadTooLargeForMemoryError
        ? t("sendFile.error.downloadTooLarge")
        : t("inbox.owner.errorDecrypt");
      setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, unlocking: false, error: msg } : f)));
    }
  }

  async function handleDeleteFile(fileId: string) {
    const entry = files.find((f) => f.record.file_id === fileId);
    if (!entry || !inboxId || !ownerToken) return;
    setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, deleting: true, error: "" } : f)));
    try {
      await deleteInboxOwnerFile(inboxId, fileId, ownerToken);
      if (preview?.fileId === fileId) {
        closePreview();
      }
      setFiles((prev) => prev.filter((f) => f.record.file_id !== fileId));
      setInbox((prev) => prev ? {
        ...prev,
        file_count: Math.max(0, prev.file_count - 1),
        storage_used_bytes: Math.max(0, prev.storage_used_bytes - entry.record.size_bytes),
      } : prev);
    } catch {
      setFiles((prev) => prev.map((f) => (f.record.file_id === fileId ? { ...f, deleting: false, error: t("inbox.owner.errorDelete") } : f)));
    }
  }

  async function handleTogglePause() {
    if (!inbox || !inboxId || !ownerToken) return;
    setSavingSettings(true);
    setStatusMsg("");
    try {
      const res = await updatePersonalInbox(inboxId, ownerToken, { is_paused: !inbox.is_paused });
      setInbox(res.inbox);
    } catch {
      setStatusMsg(t("inbox.owner.errorUpdate"));
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSaveDisplayName() {
    const trimmed = displayNameDraft.trim();
    if (!trimmed || !inboxId || !ownerToken) return;
    setSavingSettings(true);
    setStatusMsg("");
    try {
      const res = await updatePersonalInbox(inboxId, ownerToken, { display_name: trimmed });
      setInbox(res.inbox);
      setStatusMsg(t("inbox.owner.savedNotice"));
    } catch {
      setStatusMsg(t("inbox.owner.errorUpdate"));
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSavePin(clear: boolean) {
    if (!inboxId || !ownerToken) return;
    const trimmed = pinDraft.trim();
    if (!clear && (trimmed.length < INBOX_PIN_MIN_CHARS || trimmed.length > INBOX_PIN_MAX_CHARS)) {
      setStatusMsg(t("inbox.owner.errorPinLength", { min: INBOX_PIN_MIN_CHARS, max: INBOX_PIN_MAX_CHARS }));
      return;
    }
    setSavingSettings(true);
    setStatusMsg("");
    try {
      const res = await updatePersonalInbox(inboxId, ownerToken, { upload_pin: clear ? null : trimmed });
      setInbox(res.inbox);
      setPinDraft("");
      setStatusMsg(clear ? t("inbox.owner.pinRemoved") : t("inbox.owner.pinUpdated"));
    } catch {
      setStatusMsg(t("inbox.owner.errorUpdate"));
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleBurn() {
    if (!inboxId || !ownerToken) return;
    setBurning(true);
    try {
      await burnPersonalInbox(inboxId, ownerToken);
      navigate("/");
    } catch {
      setStatusMsg(t("inbox.owner.errorBurn"));
      setBurning(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <div className="card" style={{ textAlign: "center" }}>
          <p className="subtitle">{t("inbox.owner.loading")}</p>
        </div>
      </div>
    );
  }

  if (pageError || !inbox) {
    return (
      <div className="page">
        <div className="card stack">
          <div className="success-icon" aria-hidden="true">🔒</div>
          <h1 className="title" style={{ textAlign: "center" }}>{t("inbox.owner.errorTitle")}</h1>
          <div className="error-box" role="alert">{pageError || t("inbox.owner.errorNotFound")}</div>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  const storagePct = Math.min(100, Math.round((inbox.storage_used_bytes / Math.max(1, inbox.max_storage_bytes)) * 100));
  const fpShort = fingerprint ? `${fingerprint.slice(0, 8)}…${fingerprint.slice(-6)}` : "";

  return (
    <div className="page">
      <div className="card stack">
        <div>
          <h1 className="title">{inbox.display_name}</h1>
          <p className="subtitle">
            {inbox.is_paused ? t("inbox.owner.statusPaused") : t("inbox.owner.statusActive")}
            {" · "}
            {inbox.tier === "plus" ? t("inbox.owner.tierPlus") : t("inbox.owner.tierFree")}
            {" · "}
            {t("inbox.owner.inactivityPolicy", { days: inbox.inactivity_days })}
          </p>
        </div>

        <div className="stack-sm">
          <p className="hint">
            {t("inbox.owner.usage", {
              files: inbox.file_count,
              maxFiles: inbox.max_files,
              used: formatBytes(inbox.storage_used_bytes),
              maxBytes: formatBytes(inbox.max_storage_bytes),
            })}
          </p>
          <ProgressBar value={storagePct} label={t("inbox.owner.usageBarLabel")} />
        </div>

        {knocks.length > 0 && (
          <div className="stack-sm" role="region" aria-label={t("inbox.owner.knockBannerTitle")}>
            {knocks.map((k) => (
              <div key={k.record.knock_id} className="file-card motion-reveal" role="status">
                <span className="file-card__icon" aria-hidden="true">⚡</span>
                <div className="file-card__info">
                  <p className="file-card__name">{t("inbox.owner.knockBannerTitle")}</p>
                  <p className="file-card__meta">
                    {k.payload.filename} · {formatBytes(k.payload.sizeBytes)}
                  </p>
                  {k.payload.senderName && (
                    <p className="hint">{t("inbox.owner.fromSender", { sender: k.payload.senderName })}</p>
                  )}
                  {k.payload.note && (
                    <p className="hint">{t("inbox.owner.notePreview", { note: k.payload.note })}</p>
                  )}
                </div>
                <div style={{ display: "flex", gap: "0.4rem", flexDirection: "column" }}>
                  <button
                    className="btn btn-primary"
                    style={{ fontSize: "0.75rem", padding: "0.35rem 0.7rem" }}
                    disabled={k.busy}
                    onClick={() => void handleAcceptKnock(k)}
                  >
                    {t("inbox.owner.knockAcceptBtn")}
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: "0.75rem", padding: "0.3rem 0.6rem" }}
                    disabled={k.busy}
                    onClick={() => void handleDismissKnock(k)}
                  >
                    {t("inbox.owner.knockDismissBtn")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {preview && (
          <div className="stack-sm motion-reveal" aria-label={t("inbox.owner.previewTitle")}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
              <div>
                <h2 className="title" style={{ fontSize: "1rem" }}>{t("inbox.owner.previewTitle")}</h2>
                <div className="chip-row">
                  <span className="chip">{preview.filename}</span>
                  <span className="chip">{formatBytes(preview.sizeBytes)}</span>
                </div>
              </div>
              <button className="btn btn-secondary" onClick={closePreview}>{t("sendFile.preview.closeBtn")}</button>
            </div>
            {preview.kind === "image" && preview.url && (
              <img className="preview-media" src={preview.url} alt={preview.filename} />
            )}
            {preview.kind === "video" && preview.url && (
              <video className="preview-media" src={preview.url} controls playsInline />
            )}
            {preview.kind === "audio" && preview.url && (
              <audio className="preview-audio" src={preview.url} controls />
            )}
            {preview.kind === "text" && preview.text !== null && (
              <pre className="preview-text">{preview.text}</pre>
            )}
            <button className="btn btn-primary" onClick={() => saveBlobToDisk(preview.blob, preview.filename)}>
              {t("sendFile.preview.saveBtn")}
            </button>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <h2 className="title" style={{ fontSize: "1.1rem" }}>{t("inbox.owner.filesHeading")}</h2>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: "0.8rem", padding: "0.3rem 0.7rem" }}
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            {refreshing ? "…" : t("inbox.owner.refreshBtn")}
          </button>
        </div>
        {files.length === 0 ? (
          <div style={{ textAlign: "center", padding: "1.5rem 0" }}>
            <p style={{ fontSize: "2rem" }} aria-hidden="true">📭</p>
            <MultiLineText text={t("inbox.owner.empty")} className="subtitle" />
          </div>
        ) : (
          <div className="stack-sm">
            {files.map((f, i) => {
              const canPreview = f.meta ? classifyPreviewKind(f.meta.filename, f.meta.mimeType, f.meta.sizeBytes) !== null : false;
              const isBusy = f.unlocking || f.previewing || f.deleting;
              return (
                <div key={f.record.file_id} className="file-card motion-reveal">
                  <span className="file-card__icon" aria-hidden="true">{f.done ? "✅" : "📄"}</span>
                  <div className="file-card__info">
                    <p className="file-card__name">
                      {f.meta ? f.meta.filename : t("inbox.owner.sealedFile", { n: i + 1 })}
                    </p>
                    <p className="file-card__meta">
                      {f.meta ? `${formatBytes(f.meta.sizeBytes)} · ${f.meta.mimeType}` : formatBytes(f.record.size_bytes)}
                      {" · "}
                      {formatExpiry(f.record.expires_at, undefined, t)}
                    </p>
                    {f.meta?.senderName && (
                      <p className="hint">{t("inbox.owner.fromSender", { sender: f.meta.senderName })}</p>
                    )}
                    {f.meta?.note && (
                      <p className="hint">{t("inbox.owner.notePreview", { note: f.meta.note })}</p>
                    )}
                    {f.error && <p role="alert" style={{ color: "var(--de-error)", fontSize: "0.8125rem" }}>{f.error}</p>}
                    {!f.done && needsLargeDownloadWarning(f.meta ? f.meta.sizeBytes : f.record.size_bytes) && (
                      <p className="hint">{t("common.largeDownloadWarning")}</p>
                    )}
                    {(f.unlocking || f.previewing) && !f.done && (
                      <ProgressBar value={f.progressPct} label={t("inbox.owner.downloading")} />
                    )}
                  </div>
                  <div style={{ display: "flex", gap: "0.4rem", flexDirection: "column" }}>
                    {canPreview && (
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: "0.75rem", padding: "0.3rem 0.6rem" }}
                        disabled={isBusy}
                        onClick={() => void handlePreview(f.record.file_id)}
                      >
                        {f.previewing ? "…" : t("inbox.owner.previewBtn")}
                      </button>
                    )}
                    <button
                      className="file-card__btn"
                      disabled={isBusy}
                      onClick={() => void handleDownload(f.record.file_id)}
                    >
                      {f.done ? t("inbox.owner.saved") : f.unlocking ? "…" : t("inbox.owner.download")}
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: "0.75rem", padding: "0.3rem 0.6rem" }}
                      disabled={isBusy}
                      onClick={() => void handleDeleteFile(f.record.file_id)}
                    >
                      {f.deleting ? "…" : t("inbox.owner.deleteFile")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <hr className="divider" />

        <LinkBox label={t("inbox.owner.publicLinkLabel")} url={publicLink} />
        {fpShort && <p className="hint">{t("inbox.owner.fingerprintLabel", { fp: fpShort })}</p>}
        <QRCode url={publicLink} />

        <hr className="divider" />

        {statusMsg && <p className="hint" role="status">{statusMsg}</p>}

        <details className="stack-sm">
          <summary className="title" style={{ fontSize: "1.05rem", cursor: "pointer" }}>
            {t("inbox.owner.settingsHeading")}
          </summary>

          <div className="stack-sm" style={{ marginTop: "0.75rem" }}>
            <button className="btn btn-secondary" disabled={savingSettings} onClick={() => void handleTogglePause()}>
              {inbox.is_paused ? t("inbox.owner.resumeBtn") : t("inbox.owner.pauseBtn")}
            </button>
          </div>

          <div className="stack-sm">
            <label className="label" htmlFor="inbox-rename">{t("inbox.owner.displayNameLabel")}</label>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <input
                id="inbox-rename"
                className="input"
                maxLength={INBOX_DISPLAY_NAME_MAX_CHARS}
                value={displayNameDraft}
                onChange={(e) => setDisplayNameDraft(e.target.value)}
              />
              <button className="btn btn-secondary" disabled={savingSettings || !displayNameDraft.trim()} onClick={() => void handleSaveDisplayName()}>
                {t("inbox.owner.saveBtn")}
              </button>
            </div>
          </div>

          <div className="stack-sm">
            <label className="label" htmlFor="inbox-pin-edit">
              {inbox.requires_pin ? t("inbox.owner.pinEnabledLabel") : t("inbox.owner.pinDisabledLabel")}
            </label>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <input
                id="inbox-pin-edit"
                className="input"
                type="password"
                autoComplete="new-password"
                maxLength={INBOX_PIN_MAX_CHARS}
                placeholder={t("inbox.owner.pinPlaceholder")}
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
              />
              <button className="btn btn-secondary" disabled={savingSettings || !pinDraft.trim()} onClick={() => void handleSavePin(false)}>
                {t("inbox.owner.setPinBtn")}
              </button>
              {inbox.requires_pin && (
                <button className="btn btn-secondary" disabled={savingSettings} onClick={() => void handleSavePin(true)}>
                  {t("inbox.owner.clearPinBtn")}
                </button>
              )}
            </div>
          </div>

          {fingerprint && (
            <details className="stack-sm">
              <summary className="hint" style={{ cursor: "pointer" }}>{t("inbox.owner.dnsHeading")}</summary>
              <p className="hint">{t("inbox.owner.dnsHint")}</p>
              <p className="hint"><strong>{t("inbox.owner.dnsHostLabel")}</strong> <code>_sealdrop.yourdomain.com</code> (TXT)</p>
              <div className="stack-sm">
                <span className="hint"><strong>{t("inbox.owner.dnsValueLabel")}</strong></span>
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                  <code style={{ wordBreak: "break-all", fontSize: "0.85rem" }}>{`v=sealdrop1; inbox=${inbox.inbox_id}; fp=${fingerprint}`}</code>
                  <CopyButton text={`v=sealdrop1; inbox=${inbox.inbox_id}; fp=${fingerprint}`} />
                </div>
              </div>
              <p className="hint">{t("inbox.owner.dnsShareHint", { url: `${window.location.origin}/to/@yourdomain.com` })}</p>
            </details>
          )}

          <hr className="divider" />

          {!confirmBurn ? (
            <button className="btn btn-secondary" style={{ color: "var(--de-error)" }} onClick={() => setConfirmBurn(true)}>
              {t("inbox.owner.burnBtn")}
            </button>
          ) : (
            <div className="error-box stack-sm" role="alertdialog" aria-label={t("inbox.owner.burnConfirmTitle")}>
              <strong>{t("inbox.owner.burnConfirmTitle")}</strong>
              <p>{t("inbox.owner.burnConfirmBody")}</p>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button className="btn btn-secondary" disabled={burning} onClick={() => setConfirmBurn(false)}>
                  {t("inbox.owner.cancelBtn")}
                </button>
                <button className="btn btn-primary" disabled={burning} onClick={() => void handleBurn()}>
                  {burning ? "…" : t("inbox.owner.burnConfirmBtn")}
                </button>
              </div>
            </div>
          )}
        </details>

        <OpenInAppBanner />
        <MultiLineText text={t("inbox.owner.safety")} className="safety-label" />
      </div>
    </div>
  );
}
