import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { parseP2PFragment } from "@sealdrop/crypto";
import { P2P_ROOM_ID_PATTERN } from "@sealdrop/shared";
import { ProgressBar } from "../components/ProgressBar.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import {
  isWebRtcSupported,
  startP2PReceiver,
  type P2PFileManifest,
  type P2PReceiverState,
  type P2PSessionHandle,
} from "../lib/p2p.js";
import {
  formatBytes,
  needsLargeDownloadWarning,
  prepareStreamingDownload,
  type DownloadStreamOptions,
} from "../lib/format.js";
import { usePageTitle } from "../lib/use-page-title.js";

type PageStep = "consent" | "cancelled" | P2PReceiverState;

export function P2PReceivePage() {
  const { t } = useTranslation();
  const { roomId = "" } = useParams<{ roomId: string }>();
  usePageTitle(t("common.pageTitle.p2p"));

  const masterKey = useMemo(() => parseP2PFragment(window.location.hash), []);
  const validRoom = P2P_ROOM_ID_PATTERN.test(roomId);
  const supported = isWebRtcSupported();

  const [step, setStep] = useState<PageStep>(!validRoom || !masterKey || !supported ? "error" : "consent");
  const [errorCode, setErrorCode] = useState<string>(
    !supported ? "p2p_unsupported" : !validRoom || !masterKey ? "p2p_missing_key" : "",
  );
  const [manifest, setManifest] = useState<P2PFileManifest | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [integrityVerified, setIntegrityVerified] = useState<boolean | null>(null);

  const sessionRef = useRef<P2PSessionHandle | null>(null);
  const acceptRef = useRef<((preparedWritable?: DownloadStreamOptions["preparedWritable"]) => Promise<void>) | null>(null);

  useEffect(() => {
    return () => {
      sessionRef.current?.cancel();
      sessionRef.current = null;
    };
  }, []);

  function handleConnect() {
    if (!validRoom || !masterKey || !supported) return;
    sessionRef.current?.cancel();
    sessionRef.current = startP2PReceiver({
      roomId,
      masterKey,
      onState: (next) => setStep(next),
      onManifest: (incoming, acceptFn) => {
        setManifest(incoming);
        acceptRef.current = acceptFn;
      },
      onProgress: setProgressPct,
      onComplete: (verified) => {
        setIntegrityVerified(verified);
      },
      onError: (code) => {
        setErrorCode(code);
      },
    });
  }

  async function handleAccept() {
    if (!manifest || !acceptRef.current) return;
    try {
      const preparedWritable = prepareStreamingDownload(manifest.filename);
      await acceptRef.current(preparedWritable);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      setErrorCode("p2p_receive_failed");
      setStep("error");
    }
  }

  function handleCancel() {
    sessionRef.current?.cancel();
    sessionRef.current = null;
    acceptRef.current = null;
    setStep("cancelled");
    setManifest(null);
    setProgressPct(0);
  }

  if (step === "cancelled") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <div className="success-icon" aria-hidden="true">✕</div>
          <h1 className="title">{t("p2p.receive.cancelledTitle")}</h1>
          <p className="subtitle">{t("p2p.receive.cancelledSubtitle")}</p>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  if (step === "error") {
    const errorKey =
      errorCode === "p2p_unsupported"
        ? "p2p.error.unsupported"
        : errorCode === "p2p_missing_key"
          ? "p2p.error.missingKey"
          : errorCode === "p2p_peer_left"
            ? "p2p.error.peerLeft"
            : errorCode === "p2p_room_not_found"
              ? "p2p.error.roomNotFound"
              : errorCode === "p2p_download_too_large"
                ? "p2p.error.downloadTooLarge"
                : "p2p.error.generic";
    return (
      <div className="page">
        <div className="card stack">
          <div className="success-icon" aria-hidden="true">🔒</div>
          <h1 className="title" style={{ textAlign: "center" }}>{t("p2p.receive.errorTitle")}</h1>
          <div className="error-box motion-reveal" role="alert">{t(errorKey)}</div>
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
          <h1 className="title">{t("p2p.receive.doneTitle")}</h1>
          <p className="subtitle">{t("p2p.receive.doneSubtitle")}</p>
          {integrityVerified === true && (
            <p className="hint motion-reveal">{t("sendFile.done.integrityOk")}</p>
          )}
          {integrityVerified === false && (
            <p className="hint motion-reveal" role="alert" style={{ color: "var(--de-error)" }}>
              {t("sendFile.done.integrityFailed")}
            </p>
          )}
          <p className="safety-label">{t("p2p.receive.doneSafety")}</p>
          <Link to="/" className="btn btn-secondary">{t("common.goToSealDrop")}</Link>
        </div>
      </div>
    );
  }

  if (step === "reconnecting") {
    return (
      <div className="page">
        <div className="card stack">
          <div style={{ textAlign: "center" }}>
            <h1 className="title">{t("p2p.receive.reconnectingTitle")}</h1>
            <p className="subtitle">{t("p2p.receive.reconnectingSubtitle")}</p>
          </div>
          {manifest && (
            <>
              <div className="chip-row" style={{ justifyContent: "center" }}>
                <span className="chip">{manifest.filename}</span>
                <span className="chip">{formatBytes(manifest.sizeBytes)}</span>
              </div>
              <ProgressBar value={progressPct} label={t("p2p.receive.reconnectingPct", { pct: progressPct })} />
              <p className="hint" style={{ textAlign: "center" }}>{t("p2p.receive.reconnectingPct", { pct: progressPct })}</p>
            </>
          )}
          <p className="hint" style={{ textAlign: "center" }}>{t("p2p.keepAwakeHint")}</p>
          <button type="button" className="btn btn-secondary" onClick={handleCancel}>
            {t("p2p.cancelBtn")}
          </button>
        </div>
      </div>
    );
  }

  if (step === "receiving") {
    return (
      <div className="page">
        <div className="card stack">
          <h1 className="title" style={{ textAlign: "center" }}>{t("p2p.receive.receivingTitle")}</h1>
          {manifest && (
            <div className="chip-row" style={{ justifyContent: "center" }}>
              <span className="chip">{manifest.filename}</span>
              <span className="chip">{formatBytes(manifest.sizeBytes)}</span>
            </div>
          )}
          <ProgressBar value={progressPct} label={t("p2p.receive.receivingPct", { pct: progressPct })} />
          <p className="hint" style={{ textAlign: "center" }}>{t("p2p.receive.receivingPct", { pct: progressPct })}</p>
          <p className="hint" style={{ textAlign: "center" }}>{t("p2p.keepAwakeHint")}</p>
          <button type="button" className="btn btn-secondary" onClick={handleCancel}>
            {t("p2p.cancelBtn")}
          </button>
        </div>
      </div>
    );
  }

  if (step === "ready" && manifest) {
    return (
      <div className="page">
        <div className="card stack">
          <div className="success-icon" aria-hidden="true">📨</div>
          <div style={{ textAlign: "center" }}>
            <h1 className="title">{t("p2p.receive.readyTitle")}</h1>
            <p className="subtitle">{t("p2p.receive.readySubtitle")}</p>
          </div>
          <div className="chip-row" style={{ justifyContent: "center" }}>
            <span className="chip">{manifest.filename}</span>
            <span className="chip">{formatBytes(manifest.sizeBytes)}</span>
          </div>
          {needsLargeDownloadWarning(manifest.sizeBytes) && (
            <p className="hint" style={{ textAlign: "center" }}>{t("common.largeDownloadWarning")}</p>
          )}
          {manifest.note && (
            <div className="note-box">
              <p className="note-box__label">{t("sendFile.openOnce.senderNote")}</p>
              <p className="note-box__text">{manifest.note}</p>
            </div>
          )}
          <button type="button" className="btn btn-primary" onClick={() => void handleAccept()}>
            {t("p2p.receive.acceptBtn")}
          </button>
          <p className="hint" style={{ textAlign: "center" }}>{t("p2p.keepAwakeHint")}</p>
          <button type="button" className="btn btn-secondary" onClick={handleCancel}>
            {t("p2p.cancelBtn")}
          </button>
        </div>
      </div>
    );
  }

  if (step === "connecting") {
    return (
      <div className="page">
        <div className="card stack" style={{ textAlign: "center" }}>
          <h1 className="title">{t("p2p.receive.connectingTitle")}</h1>
          <p className="subtitle">{t("p2p.receive.connectingSubtitle")}</p>
          <p className="hint" style={{ textAlign: "center" }}>{t("p2p.keepAwakeHint")}</p>
          <button type="button" className="btn btn-secondary" onClick={handleCancel}>
            {t("p2p.cancelBtn")}
          </button>
        </div>
      </div>
    );
  }

  // Explicit privacy consent gate: zero WebSocket or WebRTC traffic before user clicks Connect.
  return (
    <div className="page">
      <div className="card stack">
        <div className="success-icon" aria-hidden="true">🔗</div>
        <div style={{ textAlign: "center" }}>
          <h1 className="title">{t("p2p.receive.consentTitle")}</h1>
          <p className="subtitle">{t("p2p.receive.consentSubtitle")}</p>
        </div>
        <div className="info-box" role="note">
          <strong>{t("p2p.disclosure.title")}</strong>{" "}
          <span>{t("p2p.disclosure.body")}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleConnect}>
          {t("p2p.receive.connectBtn")}
        </button>
        <OpenInAppBanner />
        <p className="safety-label">{t("p2p.receive.consentSafety")}</p>
      </div>
    </div>
  );
}
