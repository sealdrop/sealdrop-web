import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { BrandLogo } from "./BrandLogo";
import { BuildBadge } from "./BuildBadge";

export function LandingFooter() {
  const { t } = useTranslation();
  return (
    <footer className="l-footer">
      <div className="l-footer__head">
        <BrandLogo height={30} />
        <p>{t("landing.footer.tagline")}</p>
      </div>
      <div className="l-footer__links">
        <Link to="/pro">SealDrop Pro</Link>
        <Link to="/apps">{t("landing.footer.apps")}</Link>
        <Link to="/cli">CLI</Link>
        <Link to="/how-it-works">{t("landing.footer.howItWorks")}</Link>
        <Link to="/security">{t("landing.footer.security")}</Link>
        <Link to="/compare">{t("landing.footer.compare")}</Link>
        <Link to="/privacy">{t("landing.footer.privacy")}</Link>
        <Link to="/terms">{t("landing.footer.terms")}</Link>
        <Link to="/support">{t("landing.footer.support")}</Link>
        <Link to="/abuse">{t("landing.footer.abuseAndLegal")}</Link>
        <a href="https://github.com/sealdrop/sealdrop-web" target="_blank" rel="noreferrer">
          {t("landing.footer.source")}
        </a>
      </div>
      <div className="l-footer__base">
        <BuildBadge />
      </div>
      <div className="l-footer__wordmark" aria-hidden="true">SEALDROP</div>
    </footer>
  );
}
