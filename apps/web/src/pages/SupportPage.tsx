import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { usePageTitle } from "../lib/use-page-title.js";

interface FaqItem {
  q: string;
  a: string;
}

export function SupportPage() {
  const { t } = useTranslation();
  usePageTitle(t("common.pageTitle.support"));

  const faqs = t("support.faqs", { returnObjects: true }) as FaqItem[];

  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <article className="l-prose">
          <p className="l-eyebrow">{t("support.eyebrow")}</p>
          <h1>{t("support.title")}</h1>

          <div className="l-prose-section">
            <p>{t("support.intro")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("support.faqTitle")}</h2>
            {faqs.map((item, i) => (
              <div key={i}>
                <h3>{item.q}</h3>
                <p>{item.a}</p>
              </div>
            ))}
          </div>

          <div className="l-prose-section">
            <h2>{t("support.contactTitle")}</h2>
            <p>
              {t("support.contactEmailBefore")}
              <a href="mailto:support@sealdrop.io">support@sealdrop.io</a>
              {t("support.contactEmailAfter")}
            </p>
            <p>
              {t("support.githubBefore")}
              <a
                href="https://github.com/sealdrop/sealdrop-web/issues"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("support.githubLink")}
              </a>
              {t("support.githubAfter")}
            </p>
            <p>
              {t("support.abuseBefore")}
              <Link to="/abuse">{t("support.abuseLink")}</Link>
              {t("support.abuseAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("support.resourcesTitle")}</h2>
            <ul>
              <li><Link to="/how-it-works">{t("support.resources.howItWorks")}</Link></li>
              <li><Link to="/security">{t("support.resources.security")}</Link></li>
              <li><Link to="/privacy">{t("support.resources.privacy")}</Link></li>
              <li><Link to="/terms">{t("support.resources.terms")}</Link></li>
            </ul>
          </div>
        </article>
      </main>
      <LandingFooter />
    </div>
  );
}
