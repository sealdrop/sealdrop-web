import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { motion } from "motion/react";
import type { ProWaitlistRole } from "@sealdrop/shared";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget";
import { joinProWaitlist, type ProWaitlistBody } from "../lib/api";
import { usePageTitle } from "../lib/use-page-title";

interface PlanCard {
  id: "free" | "plus" | "pro";
  name: string;
  badge?: string;
  price: string;
  cadence: string;
  note: string;
  items: string[];
  ctaLabel: string;
  ctaTo: string;
}

interface ProFeature {
  title: string;
  body: string;
}

const ROLE_OPTIONS: Array<{ value: ProWaitlistRole; labelKey: string }> = [
  { value: "accountant", labelKey: "proPage.form.roles.accountant" },
  { value: "tax-advisor", labelKey: "proPage.form.roles.taxAdvisor" },
  { value: "bookkeeper", labelKey: "proPage.form.roles.bookkeeper" },
  { value: "legal", labelKey: "proPage.form.roles.legal" },
  { value: "healthcare", labelKey: "proPage.form.roles.healthcare" },
  { value: "agency", labelKey: "proPage.form.roles.agency" },
  { value: "security-it", labelKey: "proPage.form.roles.securityIt" },
  { value: "other", labelKey: "proPage.form.roles.other" },
];

export function ProPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage === "cs" || i18n.resolvedLanguage === "mk" ? i18n.resolvedLanguage : "en";
  usePageTitle(t("common.pageTitle.pro"));

  const source = useMemo(
    () => (new URLSearchParams(window.location.search).get("ref") === "accounting-outreach" ? "accounting-outreach" : "pro-page"),
    [],
  );
  const [token, setToken] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "success" | "error">("idle");
  const portalRef = useRef<HTMLDivElement>(null);
  const heroSectionRef = useRef<HTMLElement>(null);

  const plans = t("proPage.plans.items", { returnObjects: true }) as PlanCard[];
  const features = t("proPage.features", { returnObjects: true }) as ProFeature[];
  const mockMeta = t("proPage.portal.mockMeta", { returnObjects: true }) as string[];

  useEffect(() => {
    const el = portalRef.current;
    const container = heroSectionRef.current;
    if (!el || !container || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let rafId = 0;

    function tilt(cx: number, cy: number) {
      const rect = el!.getBoundingClientRect();
      const pcx = rect.left + rect.width / 2;
      const pcy = rect.top + rect.height / 2;
      const dx = (cx - pcx) / rect.width;
      const dy = (cy - pcy) / rect.height;
      const clamp = (value: number, max: number) => Math.max(-max, Math.min(max, value));
      el!.style.transform = `perspective(900px) rotateX(${clamp(-dy * 12, 7)}deg) rotateY(${clamp(dx * 14, 9)}deg)`;
    }

    function onMouseMove(event: MouseEvent) {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => tilt(event.clientX, event.clientY));
    }

    function onMouseLeave() {
      cancelAnimationFrame(rafId);
      el!.style.transform = "";
    }

    function onTouchMove(event: TouchEvent) {
      const touch = event.touches[0];
      if (!touch) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => tilt(touch.clientX, touch.clientY));
    }

    function onTouchEnd() {
      cancelAnimationFrame(rafId);
      el!.style.transform = "";
    }

    container.addEventListener("mousemove", onMouseMove);
    container.addEventListener("mouseleave", onMouseLeave);
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd);

    return () => {
      container.removeEventListener("mousemove", onMouseMove);
      container.removeEventListener("mouseleave", onMouseLeave);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      cancelAnimationFrame(rafId);
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (turnstileEnabled && !token) return;
    const data = new FormData(event.currentTarget);
    setState("sending");
    try {
      await joinProWaitlist({
        email: String(data.get("email")),
        role: String(data.get("role")) as ProWaitlistRole,
        frequency: String(data.get("frequency")) as ProWaitlistBody["frequency"],
        language: lang,
        source,
        contact_consent: true,
        ...(token ? { turnstile_token: token } : {}),
      });
      setState("success");
    } catch {
      setState("error");
    }
  }

  return (
    <div className="l-page l-pro-page">
      <LandingNav />
      <main>
        <section className="l-pro-tiers-section">
          <div className="l-section__heading">
            <p className="l-eyebrow">{t("proPage.plans.eyebrow")}</p>
            <h1>{t("proPage.plans.heading")}</h1>
            <p>{t("proPage.plans.subtitle")}</p>
          </div>
          <div className="l-pro-tiers">
            {plans.map((plan) => (
              <article
                key={plan.id}
                className={`l-pro-tier${plan.id === "plus" ? " l-pro-tier--featured" : ""}`}
              >
                <div className="l-pro-tier__head">
                  <h2>{plan.name}</h2>
                  {plan.badge && <span className="l-pro-tier__badge">{plan.badge}</span>}
                </div>
                <div className="l-pro-tier__price">
                  <strong>{plan.price}</strong>
                  <span>{plan.cadence}</span>
                </div>
                <p className="l-pro-tier__note">{plan.note}</p>
                <ul className="l-pro-tier__list">
                  {plan.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                {plan.ctaTo.startsWith("#") ? (
                  <a
                    className={`l-btn ${plan.id === "plus" ? "l-btn--primary" : "l-btn--secondary"}`}
                    href={plan.ctaTo}
                  >
                    {plan.ctaLabel}
                  </a>
                ) : (
                  <Link
                    className={`l-btn ${plan.id === "plus" ? "l-btn--primary" : "l-btn--secondary"}`}
                    to={plan.ctaTo}
                  >
                    {plan.ctaLabel}
                  </Link>
                )}
              </article>
            ))}
          </div>
        </section>

        <section ref={heroSectionRef} className="l-pro-hero">
          <motion.div className="l-pro-hero__copy" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}>
            <p className="l-kicker"><span />{t("proPage.portal.kicker")}</p>
            <h2>{t("proPage.portal.heading")}</h2>
            <p className="l-pro-hero__intro">{t("proPage.portal.intro")}</p>
            <div className="l-pro-price">
              <strong>{t("proPage.portal.price")}</strong>
              <span>{t("proPage.portal.annual")}</span>
              <small>{t("proPage.portal.proposed")}</small>
            </div>
            <a className="l-btn l-btn--primary" href="#pilot">{t("proPage.portal.cta")}</a>
            <p className="l-pro-no-card">{t("proPage.portal.noCard")}</p>
          </motion.div>
          <motion.div
            ref={portalRef}
            className="l-pro-portal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.15, duration: 0.45 }}
          >
            <div className="l-pro-portal__bar"><i /><i /><i /><span>sealdrop.io/drop/novak-advisory</span></div>
            <div className="l-pro-portal__brand">N</div>
            <p className="l-eyebrow">{t("proPage.portal.mockBusiness")}</p>
            <h3>{t("proPage.portal.mockTitle")}</h3>
            <p>{t("proPage.portal.mockText")}</p>
            <div className="l-pro-portal__drop">
              <strong>{t("proPage.portal.mockDrop")}</strong>
              <span>PDF · ZIP · XLSX · JPG</span>
            </div>
            <div className="l-pro-portal__meta">
              {mockMeta.map((chip) => (
                <span key={chip}>◈ {chip}</span>
              ))}
            </div>
          </motion.div>
        </section>

        <section className="l-pro-features">
          {features.map((feat) => (
            <article key={feat.title}>
              <h3>{feat.title}</h3>
              <p>{feat.body}</p>
            </article>
          ))}
        </section>

        <section className="l-pro-pilot" id="pilot">
          <div>
            <p className="l-eyebrow">{t("proPage.form.eyebrow")}</p>
            <h2>{t("proPage.form.title")}</h2>
            <p>{t("proPage.form.text")}</p>
          </div>
          {state === "success" ? (
            <div className="l-pro-success" role="status">{t("proPage.form.success")}</div>
          ) : (
            <form className="l-pro-form" onSubmit={(e) => void submit(e)}>
              <label>
                {t("proPage.form.email")}
                <input name="email" type="email" autoComplete="email" required maxLength={254} />
              </label>
              <label>
                {t("proPage.form.role")}
                <select name="role" required defaultValue="">
                  <option value="" disabled>{t("proPage.form.selectPlaceholder")}</option>
                  {ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("proPage.form.frequency")}
                <select name="frequency" required defaultValue="">
                  <option value="" disabled>{t("proPage.form.selectPlaceholder")}</option>
                  <option value="weekly">{t("proPage.form.frequencies.weekly")}</option>
                  <option value="monthly">{t("proPage.form.frequencies.monthly")}</option>
                  <option value="quarterly">{t("proPage.form.frequencies.quarterly")}</option>
                  <option value="rarely">{t("proPage.form.frequencies.rarely")}</option>
                </select>
              </label>
              <label className="l-pro-consent">
                <input name="consent" type="checkbox" required />
                <span>{t("proPage.form.consent")}</span>
              </label>
              <TurnstileWidget onToken={setToken} onExpire={() => setToken("")} />
              {state === "error" && <p className="l-pro-error" role="alert">{t("proPage.form.error")}</p>}
              <button className="l-btn l-btn--primary" disabled={state === "sending" || (turnstileEnabled && !token)}>
                {state === "sending" ? t("proPage.form.sending") : t("proPage.form.submit")}
              </button>
              <small>
                {t("proPage.form.privacy")}{" "}
                <Link to="/privacy">{t("proPage.form.privacyLink")}</Link> ·{" "}
                <a href="mailto:pro@sealdrop.io">pro@sealdrop.io</a>
              </small>
            </form>
          )}
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
