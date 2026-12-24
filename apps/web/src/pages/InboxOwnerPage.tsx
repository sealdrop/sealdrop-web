import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  buildInboxLink,
  CHUNK_SIZE_BYTES,
  computePublicKeyFingerprint,
  decryptMetadata,
  decryptStream,
  fromBase64Url,
  parseInboxOwnerFragment,
  parseXWingPrivateKeyFragment,
  unwrapFileKeyV2,
  type FileMetadata,
} from "@sealdrop/crypto";
import {
  INBOX_DISPLAY_NAME_MAX_CHARS,
  INBOX_PIN_MAX_CHARS,
  INBOX_PIN_MIN_CHARS,
  type InboxFileRecord,
  type InboxOwnerStatus,
} from "@sealdrop/shared";
import {
  ApiError,
  burnPersonalInbox,
  deleteInboxOwnerFile,
  getInboxOwnerFileBlob,
  getInboxOwnerFiles,
  updatePersonalInbox,
} from "../lib/api.js";
import {
  computePaddedTotalLength,
  downloadStream,
  formatBytes,
  formatExpiry,
  needsLargeDownloadWarning,
  prepareStreamingDownload,
} from "../lib/format.js";
import { LinkBox } from "../components/LinkBox.js";
import { CopyButton } from "../components/CopyButton.js";
import { QRCode } from "../components/QRCode.js";
import { ProgressBar } from "../components/ProgressBar.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { usePageTitle } from "../lib/use-page-title.js";

interface InboxFileEntry {
  record: InboxFileRecord;
  meta: FileMetadata | null;
  unlocking: boolean;
  deleting: boolean;
  done: boolean;
  error: string;
  progressPct: number;
}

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
  const [pageError, setPageError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  const [displayNameDraft, setDisplayNameDraft] = useState("");
  const [pinDraft, setPinDraft] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [burning, setBurning] = useState(false);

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

  async function handleDownload(index: number) {
    const entry = files[index];
    if (!entry || !inboxId || !secretKey || !ownerToken) return;

    setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, unlocking: true, error: "", progressPct: 0 } : f)));
    try {
      const preparedWritable = prepareStreamingDownload(entry.meta?.filename ?? t("inbox.owner.sealedFile", { n: index + 1 }));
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
          prev.map((f, j) => (
            j === index
              ? { ...f, progressPct: Math.min(99, Math.round((bytesDecrypted / decryptLength) * 100)) }
              : f
          )),
        );
      }, chunkSizeBytes);

      await downloadStream(meta.filename, plaintextStream, {
        maxBytes: meta.sizeBytes,
        totalBytes: meta.sizeBytes,
        mimeType: meta.mimeType,
        ...(writable ? { preparedWritable: writable } : {}),
      });

      setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, meta, unlocking: false, done: true, progressPct: 100 } : f)));
    } catch {
      setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, unlocking: false, error: t("inbox.owner.errorDecrypt") } : f)));
    }
  }

  async function handleDeleteFile(index: number) {
    const entry = files[index];
    if (!entry || !inboxId || !ownerToken) return;
    setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, deleting: true, error: "" } : f)));
    try {
      await deleteInboxOwnerFile(inboxId, entry.record.file_id, ownerToken);
      setFiles((prev) => prev.filter((_, i) => i !== index));
      setInbox((prev) => prev ? {
        ...prev,
        file_count: Math.max(0, prev.file_count - 1),
        storage_used_bytes: Math.max(0, prev.storage_used_bytes - entry.record.size_bytes),
      } : prev);
    } catch {
      setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, deleting: false, error: t("inbox.owner.errorDelete") } : f)));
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

        <LinkBox label={t("inbox.owner.publicLinkLabel")} url={publicLink} />
        {fpShort && <p className="hint">{t("inbox.owner.fingerprintLabel", { fp: fpShort })}</p>}
        <QRCode url={publicLink} />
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

        <h2 className="title" style={{ fontSize: "1.1rem" }}>{t("inbox.owner.filesHeading")}</h2>
        {files.length === 0 ? (
          <div style={{ textAlign: "center", padding: "1.5rem 0" }}>
            <p style={{ fontSize: "2rem" }} aria-hidden="true">📭</p>
            <MultiLineText text={t("inbox.owner.empty")} className="subtitle" />
          </div>
        ) : (
          <div className="stack-sm">
            {files.map((f, i) => (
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
                  {f.unlocking && !f.done && (
                    <ProgressBar value={f.progressPct} label={t("inbox.owner.downloading")} />
                  )}
                </div>
                <div style={{ display: "flex", gap: "0.4rem", flexDirection: "column" }}>
                  <button
                    className="file-card__btn"
                    disabled={f.unlocking || f.deleting}
                    onClick={() => void handleDownload(i)}
                  >
                    {f.done ? t("inbox.owner.saved") : f.unlocking ? "…" : t("inbox.owner.download")}
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: "0.75rem", padding: "0.3rem 0.6rem" }}
                    disabled={f.unlocking || f.deleting}
                    onClick={() => void handleDeleteFile(i)}
                  >
                    {f.deleting ? "…" : t("inbox.owner.deleteFile")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <hr className="divider" />

        <h2 className="title" style={{ fontSize: "1.1rem" }}>{t("inbox.owner.settingsHeading")}</h2>

        <div className="stack-sm">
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

        {statusMsg && <p className="hint" role="status">{statusMsg}</p>}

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

        <MultiLineText text={t("inbox.owner.safety")} className="safety-label" />
      </div>
    </div>
  );
}
