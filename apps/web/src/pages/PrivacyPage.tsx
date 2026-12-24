import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { usePageTitle } from "../lib/use-page-title.js";

export function PrivacyPage() {
  const { t } = useTranslation();
  usePageTitle(t("common.pageTitle.privacy"));

  const storedItems = t("privacy.whatStored.items", { returnObjects: true }) as string[];
  const notStoredItems = t("privacy.whatNotStored.items", { returnObjects: true }) as string[];
  const iosAppItems = t("privacy.iosApp.items", { returnObjects: true }) as string[];
  const legalBaseItems = t("privacy.legalBases.items", { returnObjects: true }) as string[];

  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <article className="l-prose">
          <p className="l-eyebrow">{t("privacy.eyebrow")}</p>
          <h1>{t("privacy.heading")}</h1>
          <p className="l-eyebrow">{t("privacy.lastUpdated")}</p>

          <div className="l-prose-section">
            <h2>{t("privacy.operator.title")}</h2>
            <p>
              {t("privacy.operator.bodyBefore")}
              <a href="mailto:support@sealdrop.io">support@sealdrop.io</a>
              {t("privacy.operator.bodyAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.whatStored.title")}</h2>
            <p>{t("privacy.whatStored.intro")}</p>
            <ul>
              {storedItems.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.whatNotStored.title")}</h2>
            <ul>
              {notStoredItems.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.retention.title")}</h2>
            <p>{t("privacy.retention.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.iosApp.title")}</h2>
            <p>{t("privacy.iosApp.intro")}</p>
            <ul>
              {iosAppItems.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
            <p>{t("privacy.iosApp.selfHosted")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.proWaitlist.title")}</h2>
            <p>
              {t("privacy.proWaitlist.bodyBefore")}
              <a href="mailto:pro@sealdrop.io">pro@sealdrop.io</a>
              {t("privacy.proWaitlist.bodyAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.legalBases.title")}</h2>
            <ul>
              {legalBaseItems.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
            <p>{t("privacy.legalBases.transfers")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.thirdParty.title")}</h2>
            <p>
              {t("privacy.thirdParty.cfBefore")}
              <a
                href="https://www.cloudflare.com/privacypolicy/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("privacy.thirdParty.cfLinkText")}
              </a>
              {t("privacy.thirdParty.cfAfter")}
            </p>
            <p>
              {t("privacy.thirdParty.appleBefore")}
              <a
                href="https://www.apple.com/legal/privacy/"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("privacy.thirdParty.appleLinkText")}
              </a>
              {t("privacy.thirdParty.appleAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.cookies.title")}</h2>
            <p>{t("privacy.cookies.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.rights.title")}</h2>
            <p>
              {t("privacy.rights.bodyBefore")}
              <a href="mailto:support@sealdrop.io">support@sealdrop.io</a>
              {t("privacy.rights.bodyMiddle")}
              <a href="mailto:pro@sealdrop.io">pro@sealdrop.io</a>
              {t("privacy.rights.bodyAuthorityBefore")}
              <a
                href="https://uoou.gov.cz"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("privacy.rights.authorityLinkText")}
              </a>
              {t("privacy.rights.bodyAfter")}
            </p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.changes.title")}</h2>
            <p>{t("privacy.changes.body")}</p>
          </div>

          <div className="l-prose-section">
            <h2>{t("privacy.contact.title")}</h2>
            <p>
              {t("privacy.contact.bodyBefore")}
              <a href="mailto:support@sealdrop.io">support@sealdrop.io</a>
              {t("privacy.contact.bodyMiddle")}
              <Link to="/abuse">{t("privacy.contact.abuseLink")}</Link>
              {t("privacy.contact.bodyAfter")}
            </p>
          </div>
        </article>
      </main>
      <LandingFooter />
    </div>
  );
}
