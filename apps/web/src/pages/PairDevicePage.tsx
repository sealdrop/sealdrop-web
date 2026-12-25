import { useEffect } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { CopyButton } from "../components/CopyButton.js";
import { OpenInAppBanner } from "../components/OpenInAppBanner.js";
import { usePageTitle } from "../lib/use-page-title.js";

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
  useNoIndex();
  usePageTitle(t("pair.pageTitle"));

  const currentUrl = typeof window !== "undefined" ? window.location.href : "";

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

        <OpenInAppBanner />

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
