import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { usePageTitle } from "../lib/use-page-title.js";

export function TermsPage() {
  const { t } = useTranslation();
  usePageTitle(t("common.pageTitle.terms"));

  const acceptableUseItems = t("terms.acceptableUse.items", { returnObjects: true }) as string[];

  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <article className="l-prose">
          <p className="l-eyebrow">{t("terms.eyebrow")}</p>
          <h1>{t("terms.title")}</h1>
          <p className="l-eyebrow">{t("terms.lastUpdated")}</p>

          <div className="l-prose-section">
            <h2>{t("terms.usingService.heading")}</h2>
            <p>{t("terms.usingService.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.paidPlans.heading")}</h2>
            <p>{t("terms.paidPlans.body1")}</p>
            <p>
              {t("terms.paidPlans.body2Before")}
              <a
                href="https://reportaproblem.apple.com"
                target="_blank"
                rel="noopener noreferrer"
              >
                reportaproblem.apple.com
              </a>
              {t("terms.paidPlans.body2After")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.acceptableUse.heading")}</h2>
            <p>{t("terms.acceptableUse.intro")}</p>
            <ul>
              {acceptableUseItems.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
            <p>{t("terms.acceptableUse.enforcement")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.contentEncryption.heading")}</h2>
            <p>{t("terms.contentEncryption.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.iosAndApps.heading")}</h2>
            <p>{t("terms.iosAndApps.body1")}</p>
            <p>{t("terms.iosAndApps.body2")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.noWarranty.heading")}</h2>
            <p>{t("terms.noWarranty.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.takedowns.heading")}</h2>
            <p>{t("terms.takedowns.body1")}</p>
            <p>
              {t("terms.takedowns.body2Before")}
              <Link to="/abuse">{t("terms.takedowns.body2Link")}</Link>
              {t("terms.takedowns.body2After")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.liability.heading")}</h2>
            <p>{t("terms.liability.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.appleAppStore.heading")}</h2>
            <p>{t("terms.appleAppStore.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.governingLaw.heading")}</h2>
            <p>
              {t("terms.governingLaw.bodyBefore")}
              <a
                href="https://www.coi.gov.cz"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("terms.governingLaw.adrLinkText")}
              </a>
              {t("terms.governingLaw.bodyAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.changes.heading")}</h2>
            <p>{t("terms.changes.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("terms.contact.heading")}</h2>
            <p>
              {t("terms.contact.bodyBefore")}
              <Link to="/support">{t("terms.contact.supportLink")}</Link>
              {t("terms.contact.bodyMiddle")}
              <Link to="/privacy">{t("terms.contact.privacyLink")}</Link>
              {t("terms.contact.bodyAbuse")}
              <Link to="/abuse">{t("terms.contact.abuseLink")}</Link>
              {t("terms.contact.bodyAfter")}
            </p>
          </div>
        </article>
      </main>
      <LandingFooter />
    </div>
  );
}
