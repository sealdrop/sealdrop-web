import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { SendFileStatusResponse } from "@sealdrop/shared";
import { getSendStatus } from "../lib/api.js";
import { parseDeleteLink } from "../lib/preview.js";
import { CopyButton } from "./CopyButton.js";
import { LinkBox } from "./LinkBox.js";
import { QRCode } from "./QRCode.js";
import { formatBytes } from "../lib/format.js";

interface SendDoneViewProps {
  shareLink: string;
  deleteLink: string;
  shareExpiry: string;
  shareSize: number;
  generatedCode: string;
  passphrase: string;
  handoffStep: "idle" | "creating" | "ready" | "error";
  handoffCode: string;
  handoffExpiry: string;
  onCreateOpenCode: () => void;
}

export function SendDoneView({
  shareLink,
  deleteLink,
  shareExpiry,
  shareSize,
  generatedCode,
  passphrase,
  handoffStep,
  handoffCode,
  handoffExpiry,
  onCreateOpenCode,
}: SendDoneViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusResult, setStatusResult] = useState<SendFileStatusResponse | null>(null);
  const [statusError, setStatusError] = useState(false);

  const deleteTarget = deleteLink ? parseDeleteLink(deleteLink) : null;

  async function handleCheckStatus() {
    if (!deleteTarget) return;
    setCheckingStatus(true);
    setStatusError(false);
    try {
      const res = await getSendStatus(deleteTarget.fileId, deleteTarget.token);
      setStatusResult(res);
    } catch {
      setStatusError(true);
    } finally {
      setCheckingStatus(false);
    }
  }

  function renderStatusBadge() {
    if (statusError) {
      return <span className="status-badge status-badge--muted" role="alert">{t("send.done.status.error")}</span>;
    }
    if (!statusResult) return null;
    if (statusResult.status === "active") {
      return <span className="status-badge status-badge--active">{t("send.done.status.active")}</span>;
    }
    if (statusResult.status === "downloaded") {
      return (
        <span className="status-badge status-badge--burned">
          {statusResult.storage_cleaned ? t("send.done.status.downloadedPurged") : t("send.done.status.downloadedPending")}
        </span>
      );
    }
    if (statusResult.status === "revoked") {
      return <span className="status-badge status-badge--muted">{t("send.done.status.revoked")}</span>;
    }
    return <span className="status-badge status-badge--muted">{t("send.done.status.expired")}</span>;
  }

  return (
    <div className="page">
      <div className="card stack">
        <div className="nav">
          <button className="back" onClick={() => navigate("/")}>{t("common.back")}</button>
        </div>
        <div className="success-icon reveal-stagger" aria-hidden="true" style={{ animationDelay: "0ms" }}>✅</div>
        <div className="stack-sm reveal-stagger" style={{ textAlign: "center", animationDelay: "80ms" }}>
          <h1 className="title">{t("send.done.title")}</h1>
          <div className="chip-row" style={{ justifyContent: "center" }}>
            <span className="chip">{formatBytes(shareSize)}</span>
            <span className="chip">{shareExpiry}</span>
          </div>
        </div>
        <div className="reveal-stagger--glow" style={{ animationDelay: "200ms" }}>
          <LinkBox label={t("send.done.shareLink")} url={shareLink} warning={t("send.done.shareLinkWarning")} />
        </div>
        {generatedCode && (
          <div className="reveal-stagger" style={{ animationDelay: "300ms" }}>
            <LinkBox label={t("send.done.accessCode")} url={generatedCode} warning={t("send.done.accessCodeWarning")} />
            <p className="hint" style={{ textAlign: "center" }}>
              {t("send.done.accessCodeHint")}
            </p>
          </div>
        )}
        {deleteLink && (
          <div className="reveal-stagger stack-sm" style={{ animationDelay: "350ms" }}>
            <LinkBox label={t("send.done.deleteLink")} url={deleteLink} warning={t("send.done.deleteLinkWarning")} />
            {deleteTarget && (
              <div className="status-row">
                <div>
                  {renderStatusBadge() ?? (
                    <span className="hint">{t("send.done.status.hint")}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={checkingStatus}
                  onClick={() => void handleCheckStatus()}
                >
                  {checkingStatus ? t("send.done.status.checking") : t("send.done.status.checkBtn")}
                </button>
              </div>
            )}
          </div>
        )}
        <div className="reveal-stagger" style={{ animationDelay: "400ms" }}>
          <QRCode url={shareLink} />
        </div>
        <hr className="divider" />

        <div className="stack-sm reveal-stagger" style={{ animationDelay: "450ms" }}>
          <p className="label">{t("common.openOnDevice.title")}</p>
          <p className="hint">{t("common.openOnDevice.sendHint")}</p>
          {handoffStep === "idle" && (
            <button className="btn btn-secondary" onClick={() => void onCreateOpenCode()}>
              {t("common.openOnDevice.createCode")}
            </button>
          )}
          {handoffStep === "creating" && (
            <button className="btn btn-secondary" disabled>{t("common.openOnDevice.creating")}</button>
          )}
          {handoffStep === "error" && (
            <p className="hint motion-reveal" style={{ color: "var(--de-error)" }}>
              {t("common.openOnDevice.error")}
            </p>
          )}
          {handoffStep === "ready" && (
            <div className="stack-sm motion-reveal">
              <ol className="hint" style={{ paddingLeft: "1.25rem", margin: 0 }}>
                <li>{t("common.openOnDevice.step1")} <strong>sealdrop.io/open</strong></li>
                <li>{t("common.openOnDevice.step2")}</li>
              </ol>
              <div className="link-box handoff-code">
                <span className="link-box__url" style={{ fontFamily: "monospace", letterSpacing: "0.05em" }}>
                  {handoffCode}
                </span>
                <CopyButton text={handoffCode} />
              </div>
              <p className="hint">{t("common.openOnDevice.expires")}</p>
              <CopyButton
                className="btn btn-secondary"
                text={t("common.openOnDevice.instructionsText", { code: handoffCode, expiry: handoffExpiry })}
                label={t("common.openOnDevice.copyInstructions")}
              />
              <p className="hint" style={{ color: "var(--de-text-tertiary)" }}>
                {t("common.openOnDevice.securityNote")}
              </p>
            </div>
          )}
        </div>

        <hr className="divider" />
        <p className="safety-label reveal-stagger" style={{ animationDelay: "500ms" }}>
          {t("send.done.safetyBase")}<br />
          {generatedCode
            ? t("send.done.safetyCode")
            : passphrase
              ? t("send.done.safetyPassphrase")
              : t("send.done.safetyDefault")}
        </p>
      </div>
    </div>
  );
}
