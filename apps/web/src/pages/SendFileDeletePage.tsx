import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { SendFileStatusResponse } from "@sealdrop/shared";
import { deleteSendFile, getSendStatus, ApiError } from "../lib/api.js";
import { MultiLineText } from "../components/MultiLineText.js";

type Step = "confirming" | "deleting" | "done" | "error";

export function SendFileDeletePage() {
  const { t } = useTranslation();
  const { fileId } = useParams<{ fileId: string }>();
  const [step, setStep] = useState<Step>("confirming");
  const [errorMsg, setErrorMsg] = useState("");
  const [fileStatus, setFileStatus] = useState<SendFileStatusResponse | null>(null);

  useEffect(() => {
    const match = /[#&]token=([^&]+)/.exec(window.location.hash);
    if (!match) {
      setErrorMsg(t("deleteFile.error.missingToken"));
      setStep("error");
      return;
    }
    if (!fileId) return;

    let cancelled = false;
    void getSendStatus(fileId, match[1]!)
      .then((res) => {
        if (!cancelled) setFileStatus(res);
      })
      .catch(() => {
        // Leave confirm UI available if status endpoint is unavailable.
      });
    return () => { cancelled = true; };
  }, [fileId, t]);

  async function handleDelete() {
    if (!fileId) return;
    const match = /[#&]token=([^&]+)/.exec(window.location.hash);
    if (!match) return;

    if (!window.confirm(t("deleteFile.confirm.title"))) return;

    try {
      setStep("deleting");
      await deleteSendFile(fileId, match[1]!);
      setStep("done");
    } catch (err) {
      if (err instanceof ApiError && err.code === "not_found") {
        setErrorMsg(t("deleteFile.error.expired"));
      } else {
        setErrorMsg(t("deleteFile.error.failed"));
      }
      setStep("error");
    }
  }

  if (step === "done") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">🗑️</div>
          <h1 className="title">{t("deleteFile.done.title")}</h1>
          <p className="subtitle">{t("deleteFile.done.subtitle")}</p>
          <a href="/" className="btn btn-secondary">{t("common.goToSealDrop")}</a>
        </div>
      </div>
    );
  }

  if (step === "error") {
    return (
      <div className="page">
        <div className="card stack">
          <div className="success-icon" aria-hidden="true">🔒</div>
          <h1 className="title" style={{ textAlign: "center" }}>{t("deleteFile.error.title")}</h1>
          <div className="error-box" role="alert">{errorMsg}</div>
          <a href="/" className="btn btn-secondary">{t("common.goToSealDrop")}</a>
        </div>
      </div>
    );
  }

  if (fileStatus && fileStatus.status !== "active") {
    const titleKey = fileStatus.status === "downloaded"
      ? "deleteFile.status.downloadedTitle"
      : fileStatus.status === "revoked"
        ? "deleteFile.status.revokedTitle"
        : "deleteFile.status.expiredTitle";
    const subtitleKey = fileStatus.status === "downloaded"
      ? (fileStatus.storage_cleaned
        ? "deleteFile.status.downloadedPurgedSubtitle"
        : "deleteFile.status.downloadedPendingSubtitle")
      : fileStatus.status === "revoked"
        ? "deleteFile.status.revokedSubtitle"
        : "deleteFile.status.expiredSubtitle";

    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">{fileStatus.status === "downloaded" ? "✅" : "🗑️"}</div>
          <h1 className="title">{t(titleKey)}</h1>
          <p className="subtitle">{t(subtitleKey)}</p>
          <a href="/" className="btn btn-secondary">{t("common.goToSealDrop")}</a>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="card stack" style={{ textAlign: "center" }}>
        <div className="success-icon" aria-hidden="true">🗑️</div>
        <h1 className="title">{t("deleteFile.confirm.title")}</h1>
        {fileStatus?.status === "active" && (
          <div>
            <span className="status-badge status-badge--active">{t("send.done.status.active")}</span>
          </div>
        )}
        <MultiLineText text={t("deleteFile.confirm.subtitle")} className="subtitle" />
        {step === "deleting" ? (
          <div className="stack-sm">
            {/* a11y: 4.1.2/4.1.3 - expose progress state to assistive tech */}
            <div className="progress" role="progressbar" aria-label={t("deleteFile.confirm.deleting")} aria-valuenow={70} aria-valuemin={0} aria-valuemax={100}>
              <div className="progress__bar" style={{ width: "70%" }} />
            </div>
            <p className="hint" style={{ textAlign: "center" }}>{t("deleteFile.confirm.deleting")}</p>
          </div>
        ) : (
          <button className="btn btn-primary" onClick={() => void handleDelete()} style={{ background: "var(--de-error)" }}>
            {t("deleteFile.confirm.deleteBtn")}
          </button>
        )}
      </div>
    </div>
  );
}
