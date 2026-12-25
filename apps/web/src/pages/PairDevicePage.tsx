import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  decryptPairPayload,
  parsePairFragment,
  type PairDeviceInfo,
} from "@sealdrop/crypto";
import { PAIR_ID_PATTERN } from "@sealdrop/shared";
import { CopyButton } from "../components/CopyButton.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import { ApiError, getPairSession } from "../lib/api.js";
import { usePageTitle } from "../lib/use-page-title.js";

type PairState =
  | { status: "loading" }
  | { status: "verified"; offer: PairDeviceInfo }
  | { status: "error"; reason: "missing_key" | "expired" | "invalid" };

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

export function PairDevicePage() {
  const { t } = useTranslation();
  const { pairId = "" } = useParams<{ pairId: string }>();
  useNoIndex();
  usePageTitle(t("pair.pageTitle"));

  const [state, setState] = useState<PairState>({ status: "loading" });
  const currentUrl = typeof window !== "undefined" ? window.location.href : "";

  useEffect(() => {
    let cancelled = false;
    const pairKey = typeof window !== "undefined" ? parsePairFragment(window.location.hash) : null;
    if (!PAIR_ID_PATTERN.test(pairId) || !pairKey) {
      setState({ status: "error", reason: "missing_key" });
      return;
    }

    setState({ status: "loading" });
    void (async () => {
      try {
        const session = await getPairSession(pairId);
        if (cancelled) return;
        const offer = await decryptPairPayload(
          session.encrypted_offer,
          session.offer_iv,
          pairKey,
          "a",
        );
        if (cancelled) return;
        setState({ status: "verified", offer });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.code === "not_found" || err.code === "gone" || err.status === 404)) {
          setState({ status: "error", reason: "expired" });
        } else {
          setState({ status: "error", reason: "invalid" });
        }
      }
    })();

    return () => { cancelled = true; };
  }, [pairId]);

  const fpShort =
    state.status === "verified"
      ? `${state.offer.fingerprint.slice(0, 8)}…${state.offer.fingerprint.slice(-6)}`
      : "";

  return (
    <div className="page">
      <div className="card stack">
        <div className="nav">
          <Link className="back" to="/">{t("common.back")}</Link>
        </div>

        <div style={{ textAlign: "center" }}>
          <h1 className="title">{t("pair.title")}</h1>
          <p className="subtitle">{t("pair.subtitle")}</p>
        </div>

        <OpenInAppBanner
          allowAllPlatforms
          label={t("pair.openInApp")}
          hint={t("pair.openInAppHint")}
        />

        {state.status === "loading" && (
          <p className="hint" style={{ textAlign: "center" }}>{t("pair.loading")}</p>
        )}

        {state.status === "verified" && (
          <div className="info-box stack-sm motion-reveal" role="status">
            <strong>{t("pair.verifiedTitle")}</strong>
            <p className="hint">
              <strong>{t("pair.peerNameLabel")}</strong> {state.offer.displayName}
            </p>
            <p className="hint">
              <strong>{t("pair.fingerprintLabel")}</strong> <code>{fpShort}</code>
            </p>
            <Link
              to={`/to/${state.offer.inboxId}#fp=${state.offer.fingerprint}`}
              className="btn btn-primary"
            >
              {t("pair.sendFallbackBtn")}
            </Link>
          </div>
        )}

        {state.status === "error" && (
          <div className="stack-sm">
            <h2 className="title" style={{ fontSize: "1.05rem", textAlign: "center" }}>
              {t("pair.errorTitle")}
            </h2>
            <div className="error-box motion-reveal" role="alert">
              {t(
                state.reason === "missing_key"
                  ? "pair.errorMissingKey"
                  : state.reason === "expired"
                    ? "pair.errorExpired"
                    : "pair.errorInvalidOffer",
              )}
            </div>
          </div>
        )}

        <div className="stack-sm">
          <p className="hint">{t("pair.instructions")}</p>
          {currentUrl && (
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", justifyContent: "center", flexWrap: "wrap" }}>
              <CopyButton text={currentUrl} label={t("pair.copyLink")} />
            </div>
          )}
        </div>

        <div style={{ textAlign: "center" }}>
          <Link to="/apps" className="btn btn-secondary">{t("pair.getApps")}</Link>
        </div>

        <p className="safety-label">{t("pair.safety")}</p>
      </div>
    </div>
  );
}
