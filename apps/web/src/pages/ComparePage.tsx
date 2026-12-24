import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { FadeIn } from "../components/FadeIn";
import { usePageTitle } from "../lib/use-page-title.js";

interface CompareRow {
  feature: string;
  values: string[];
}

interface ComparePillar {
  title: string;
  body: string;
}

export function ComparePage() {
  const { t } = useTranslation();
  usePageTitle(t("common.pageTitle.compare"));

  const columns = t("compare.matrix.columns", { returnObjects: true }) as string[];
  const rows = t("compare.matrix.rows", { returnObjects: true }) as CompareRow[];
  const chooseSealDrop = t("compare.tradeoffs.chooseSealDrop", { returnObjects: true }) as string[];
  const chooseOther = t("compare.tradeoffs.chooseOther", { returnObjects: true }) as string[];
  const pillars = t("compare.pillars.items", { returnObjects: true }) as ComparePillar[];

  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("compare.hero.eyebrow")}</p>
              <h1>{t("compare.hero.heading")}</h1>
              <p>{t("compare.hero.body")}</p>
            </div>
          </FadeIn>
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("compare.matrix.eyebrow")}</p>
              <h2>{t("compare.matrix.heading")}</h2>
            </div>
          </FadeIn>
          <FadeIn delay={0.08}>
            <div className="l-table-wrap">
              <table className="l-table l-table--compare">
                <thead>
                  <tr>
                    {columns.map((col) => (
                      <th key={col}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.feature}>
                      <td><strong>{row.feature}</strong></td>
                      {row.values.map((val, idx) => (
                        <td key={`${row.feature}-${idx}`}>{val}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="l-apps-note">{t("compare.matrix.note")}</p>
          </FadeIn>
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("compare.tradeoffs.eyebrow")}</p>
              <h2>{t("compare.tradeoffs.heading")}</h2>
            </div>
          </FadeIn>
          <div className="l-threat-grid">
            <FadeIn delay={0.08}>
              <div className="l-threat-col l-threat-col--yes">
                <h3>{t("compare.tradeoffs.sealDropTitle")}</h3>
                <ul>
                  {chooseSealDrop.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </FadeIn>
            <FadeIn delay={0.14}>
              <div className="l-threat-col l-threat-col--no">
                <h3>{t("compare.tradeoffs.otherTitle")}</h3>
                <ul>
                  {chooseOther.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </FadeIn>
          </div>
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("compare.pillars.eyebrow")}</p>
              <h2>{t("compare.pillars.heading")}</h2>
            </div>
          </FadeIn>
          <div className="l-steps">
            {pillars.map((pillar) => (
              <article key={pillar.title} className="l-card">
                <h3>{pillar.title}</h3>
                <p>{pillar.body}</p>
              </article>
            ))}
          </div>
        </section>

        <FadeIn>
          <section className="l-final">
            <div>
              <p className="l-eyebrow">{t("compare.cta.eyebrow")}</p>
              <h2>{t("compare.cta.heading")}</h2>
            </div>
            <div className="l-final__actions">
              <Link to="/send" className="l-btn l-btn--primary">{t("compare.cta.sendBtn")}</Link>
              <Link to="/apps" className="l-btn l-btn--secondary">{t("compare.cta.appsBtn")}</Link>
              <Link to="/security" className="l-btn l-btn--secondary">{t("compare.cta.securityBtn")}</Link>
            </div>
          </section>
        </FadeIn>
      </main>
      <LandingFooter />
    </div>
  );
}
