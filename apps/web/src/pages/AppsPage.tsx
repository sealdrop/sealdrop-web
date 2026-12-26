import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { FadeIn } from "../components/FadeIn";
import { PlusTokenPanel } from "../components/PlusTokenPanel";
import { CopyButton } from "../components/CopyButton";
import { QRCode } from "../components/QRCode";
import { usePageTitle } from "../lib/use-page-title.js";
import {
  ANDROID_APK_SIGNING_FINGERPRINT,
  ANDROID_FDROID_DEEP_LINK,
  ANDROID_FDROID_FINGERPRINT,
  ANDROID_FDROID_REPO_URL,
  ANDROID_FDROID_REPO_WITH_FP,
  ANDROID_OBTAINIUM_URL,
  ANDROID_RELEASES_URL,
  ANDROID_REPO_URL,
  IOS_APP_STORE_URL,
  MACOS_APP_STORE_URL,
} from "../lib/app-store.js";
import macosHomeShot from "../assets/apps/macos-home.webp";
import macosHomeShotCs from "../assets/apps/macos-home-cs.webp";
import iosSendShot from "../assets/apps/ios-send.webp";
import iosSendShotCs from "../assets/apps/ios-send-cs.webp";
import iosReceiveShot from "../assets/apps/ios-receive.webp";
import iosReceiveShotCs from "../assets/apps/ios-receive-cs.webp";
import iosOpenShot from "../assets/apps/ios-open.webp";
import iosOpenShotCs from "../assets/apps/ios-open-cs.webp";

function AppleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return <span className="l-badge">{children}</span>;
}

function AppsPreview() {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let rafId: number;

    function tilt(cx: number, cy: number) {
      const rect = el!.getBoundingClientRect();
      const dx = (cx - (rect.left + rect.width / 2)) / rect.width;
      const dy = (cy - (rect.top + rect.height / 2)) / rect.height;
      const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
      el!.style.transform = `perspective(900px) rotateX(${clamp(-dy * 12, 7)}deg) rotateY(${clamp(dx * 14, 9)}deg)`;
    }

    function onMouseMove(e: MouseEvent) {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => tilt(e.clientX, e.clientY));
    }

    function onTouchMove(e: TouchEvent) {
      const touch = e.touches[0];
      if (!touch) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => tilt(touch.clientX, touch.clientY));
    }

    function onTouchEnd() {
      cancelAnimationFrame(rafId);
      el!.style.transform = "";
    }

    document.addEventListener("mousemove", onMouseMove);
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd);

    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <motion.div
      ref={ref}
      className="l-apps-preview"
      aria-label={t("apps.preview.ariaLabel")}
      initial={{ opacity: 0, scale: 0.95, rotateY: -8 }}
      animate={{ opacity: 1, scale: 1, rotateY: 0 }}
      transition={{ duration: 0.7, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="l-apps-panel">
        <div className="l-apps-panel__head">
          <div>
            <p className="l-preview__eyebrow">{t("apps.preview.iosEyebrow")}</p>
            <h2>{t("apps.preview.iosHeading")}</h2>
          </div>
          <Badge>{t("apps.preview.iosBadge")}</Badge>
        </div>
        <div className="l-selected-file">
          <span className="l-selected-file__dot" />
          <div>
            <strong>{t("apps.preview.iosFile")}</strong>
            <span>{t("apps.preview.iosDetail")}</span>
          </div>
        </div>
        <div className="l-progress" aria-hidden="true"><span /></div>
        <div className="l-apps-panel__meta">
          <span>{t("apps.preview.iosStatus")}</span>
          <strong>{t("apps.preview.iosAuth")}</strong>
        </div>
      </div>

      <div className="l-apps-panel">
        <div className="l-apps-panel__head">
          <div>
            <p className="l-preview__eyebrow">{t("apps.preview.macEyebrow")}</p>
            <h2>{t("apps.preview.macHeading")}</h2>
          </div>
          <Badge>{t("apps.preview.macBadge")}</Badge>
        </div>
        <div className="l-apps-panel__meta">
          <span>{t("apps.preview.macAction")}</span>
          <strong>⌥⌘S / ⌥⌘⇧S</strong>
        </div>
        <div className="l-apps-panel__meta">
          <span>{t("apps.preview.macSync")}</span>
          <strong>{t("apps.preview.macVault")}</strong>
        </div>
      </div>
    </motion.div>
  );
}

export function AppsPage() {
  const { t, i18n } = useTranslation();
  const isCzech = (i18n.resolvedLanguage ?? i18n.language ?? "").toLowerCase().startsWith("cs");
  usePageTitle(t("common.pageTitle.apps"));

  const iosFeatures = [
    t("apps.platforms.ios.f1"),
    t("apps.platforms.ios.f2"),
    t("apps.platforms.ios.f3"),
    t("apps.platforms.ios.f4"),
    t("apps.platforms.ios.f5"),
    t("apps.platforms.ios.f6"),
  ];

  const macFeatures = [
    t("apps.platforms.mac.f1"),
    t("apps.platforms.mac.f2"),
    t("apps.platforms.mac.f3"),
    t("apps.platforms.mac.f4"),
    t("apps.platforms.mac.f5"),
    t("apps.platforms.mac.f6"),
  ];

  const androidFeatures = [
    t("apps.platforms.android.f1"),
    t("apps.platforms.android.f2"),
    t("apps.platforms.android.f3"),
    t("apps.platforms.android.f4"),
    t("apps.platforms.android.f5"),
    t("apps.platforms.android.f6"),
  ];

  const rows = [
    {
      label: t("apps.plans.rows.fileSize"),
      free: t("apps.plans.rows.fileSizeFree"),
      plus: t("apps.plans.rows.fileSizePlus"),
    },
    {
      label: t("apps.plans.rows.dailyVolume"),
      free: t("apps.plans.rows.dailyVolumeFree"),
      plus: t("apps.plans.rows.dailyVolumePlus"),
    },
    {
      label: t("apps.plans.rows.hourlyUploads"),
      free: t("apps.plans.rows.hourlyUploadsFree"),
      plus: t("apps.plans.rows.hourlyUploadsPlus"),
    },
    {
      label: t("apps.plans.rows.personalInbox"),
      free: t("apps.plans.rows.personalInboxFree"),
      plus: t("apps.plans.rows.personalInboxPlus"),
    },
    {
      label: t("apps.plans.rows.encryption"),
      free: t("apps.plans.rows.encryptionValue"),
      plus: t("apps.plans.rows.encryptionValue"),
    },
    {
      label: t("apps.plans.rows.account"),
      free: t("apps.plans.rows.accountFree"),
      plus: t("apps.plans.rows.accountPlus"),
    },
    {
      label: t("apps.plans.rows.platforms"),
      free: t("apps.plans.rows.platformsFree"),
      plus: t("apps.plans.rows.platformsPlus"),
    },
  ];

  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <section className="l-hero">
          <div className="l-hero__content">
            <motion.div
              className="l-kicker"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            >
              <span /> {t("apps.hero.kicker")}
            </motion.div>
            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
            >
              {t("apps.hero.heading")}
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {t("apps.hero.body")}
            </motion.p>
            <motion.div
              className="l-hero__actions"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
            >
              {IOS_APP_STORE_URL ? (
                <>
                  <a
                    href={IOS_APP_STORE_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="l-btn l-btn--primary"
                  >
                    <AppleIcon />
                    <span>{t("apps.hero.downloadBtn")}</span>
                  </a>
                  <Link to="/send" className="l-btn l-btn--secondary">
                    {t("apps.hero.browserBtn")}
                  </Link>
                  <a
                    href={ANDROID_RELEASES_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="l-btn l-btn--secondary"
                  >
                    {t("apps.hero.androidBtn")}
                  </a>
                </>
              ) : (
                <>
                  <Link to="/send" className="l-btn l-btn--primary">
                    {t("apps.hero.browserBtn")}
                  </Link>
                  <a
                    href={ANDROID_RELEASES_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="l-btn l-btn--secondary"
                  >
                    {t("apps.hero.androidBtn")}
                  </a>
                  <Badge>{t("apps.hero.comingSoonBadge")}</Badge>
                </>
              )}
            </motion.div>
            <motion.div
              className="l-trust-note"
              aria-label="App highlights"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.5, delay: 0.45 }}
            >
              <Badge>{t("apps.hero.badgeNoAccount")}</Badge>
              <Badge>{t("apps.hero.badgeAppAttest")}</Badge>
              <Badge>{t("apps.hero.badgeUniversal")}</Badge>
            </motion.div>
          </div>
          <AppsPreview />
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("apps.gallery.eyebrow")}</p>
              <h2>{t("apps.gallery.heading")}</h2>
            </div>
          </FadeIn>
          <FadeIn delay={0.08}>
            <div className="l-apps-gallery">
              <figure className="l-apps-shot l-apps-shot--hero">
                <img
                  src={isCzech ? macosHomeShotCs : macosHomeShot}
                  alt={t("apps.gallery.macAlt")}
                  width={1440}
                  height={900}
                  loading="lazy"
                />
                <figcaption>{t("apps.gallery.macCaption")}</figcaption>
              </figure>
              <figure className="l-apps-shot">
                <img
                  src={isCzech ? iosSendShotCs : iosSendShot}
                  alt={t("apps.gallery.sendAlt")}
                  width={520}
                  height={1130}
                  loading="lazy"
                />
                <figcaption>{t("apps.gallery.sendCaption")}</figcaption>
              </figure>
              <figure className="l-apps-shot">
                <img
                  src={isCzech ? iosReceiveShotCs : iosReceiveShot}
                  alt={t("apps.gallery.receiveAlt")}
                  width={520}
                  height={1130}
                  loading="lazy"
                />
                <figcaption>{t("apps.gallery.receiveCaption")}</figcaption>
              </figure>
              <figure className="l-apps-shot">
                <img
                  src={isCzech ? iosOpenShotCs : iosOpenShot}
                  alt={t("apps.gallery.openAlt")}
                  width={520}
                  height={1130}
                  loading="lazy"
                />
                <figcaption>{t("apps.gallery.openCaption")}</figcaption>
              </figure>
            </div>
          </FadeIn>
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("apps.platforms.eyebrow")}</p>
              <h2>{t("apps.platforms.heading")}</h2>
            </div>
          </FadeIn>
          <div className="l-threat-grid l-threat-grid--3">
            <FadeIn>
              <article className="l-threat-col l-threat-col--yes">
                <h3>{t("apps.platforms.ios.title")}</h3>
                <ul>
                  {iosFeatures.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
                {IOS_APP_STORE_URL && (
                  <p className="l-apps-note">
                    <a href={IOS_APP_STORE_URL} target="_blank" rel="noreferrer">
                      {t("apps.hero.downloadBtn")}
                    </a>
                  </p>
                )}
              </article>
            </FadeIn>
            <FadeIn delay={0.1}>
              <article className="l-threat-col l-threat-col--yes">
                <h3>{t("apps.platforms.mac.title")}</h3>
                <ul>
                  {macFeatures.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
                {MACOS_APP_STORE_URL ? (
                  <p className="l-apps-note">
                    <a href={MACOS_APP_STORE_URL} target="_blank" rel="noreferrer">
                      {t("apps.hero.downloadBtn")}
                    </a>
                  </p>
                ) : IOS_APP_STORE_URL ? (
                  <p className="l-apps-note">
                    <Badge>{t("apps.hero.comingSoonBadge")}</Badge>
                  </p>
                ) : null}
              </article>
            </FadeIn>
            <FadeIn delay={0.18}>
              <article className="l-threat-col l-threat-col--yes">
                <h3>{t("apps.platforms.android.title")}</h3>
                <ul>
                  {androidFeatures.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
                <p className="l-apps-note">
                  <a href={ANDROID_RELEASES_URL} target="_blank" rel="noreferrer">
                    {t("apps.platforms.android.downloadBtn")}
                  </a>
                  {" · "}
                  <a href={ANDROID_OBTAINIUM_URL} target="_blank" rel="noreferrer">
                    {t("apps.platforms.android.obtainiumLink")}
                  </a>
                  {" · "}
                  <a href="#android-install">
                    {t("apps.platforms.android.fdroidLink")}
                  </a>
                  {" · "}
                  <a href={ANDROID_REPO_URL} target="_blank" rel="noreferrer">
                    {t("apps.platforms.android.sourceLink")}
                  </a>
                </p>
              </article>
            </FadeIn>
          </div>
        </section>

        <section id="android-install" className="l-section l-android-install">
          <FadeIn>
            <div className="l-security-note">
              <div>
                <p className="l-eyebrow">{t("apps.androidInstall.eyebrow")}</p>
                <h2>{t("apps.androidInstall.heading")}</h2>
              </div>
              <div className="l-security-note__copy">
                <p>{t("apps.androidInstall.body")}</p>
                <div className="l-hero__actions">
                  <a
                    href={ANDROID_RELEASES_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="l-btn l-btn--secondary"
                  >
                    {t("apps.androidInstall.apkBtn")}
                  </a>
                  <a
                    href={ANDROID_OBTAINIUM_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="l-btn l-btn--primary"
                  >
                    {t("apps.androidInstall.obtainiumBtn")}
                  </a>
                  <a
                    href={ANDROID_FDROID_DEEP_LINK}
                    className="l-btn l-btn--secondary"
                  >
                    {t("apps.androidInstall.fdroidBtn")}
                  </a>
                </div>
                <div className="l-android-meta">
                  <div className="l-android-meta__row">
                    <span className="l-android-meta__label">{t("apps.androidInstall.repoUrlLabel")}</span>
                    <div className="l-android-meta__value">
                      <code>{ANDROID_FDROID_REPO_URL}</code>
                      <CopyButton text={ANDROID_FDROID_REPO_URL} />
                    </div>
                  </div>
                  <div className="l-android-meta__row">
                    <span className="l-android-meta__label">{t("apps.androidInstall.repoFpLabel")}</span>
                    <div className="l-android-meta__value">
                      <code>{ANDROID_FDROID_FINGERPRINT.replace(/(.{4})/g, "$1 ").trim()}</code>
                      <CopyButton text={ANDROID_FDROID_FINGERPRINT} />
                    </div>
                  </div>
                  <div className="l-android-meta__row">
                    <span className="l-android-meta__label">{t("apps.androidInstall.apkFpLabel")}</span>
                    <div className="l-android-meta__value">
                      <code>{ANDROID_APK_SIGNING_FINGERPRINT}</code>
                      <CopyButton text={ANDROID_APK_SIGNING_FINGERPRINT} />
                    </div>
                  </div>
                </div>
                <div className="l-android-install__qr">
                  <QRCode url={ANDROID_FDROID_REPO_WITH_FP} />
                </div>
                <p className="l-apps-note">{t("apps.androidInstall.qrHint")}</p>
              </div>
            </div>
          </FadeIn>
        </section>

        <section id="plus" className="l-section">
          <FadeIn>
            <div className="l-section__heading">
              <p className="l-eyebrow">{t("apps.plans.eyebrow")}</p>
              <h2>{t("apps.plans.heading")}</h2>
            </div>
          </FadeIn>
          <FadeIn delay={0.08}>
            <div className="l-table-wrap">
              <table className="l-table">
                <thead>
                  <tr>
                    <th>{t("apps.plans.colFeature")}</th>
                    <th>{t("apps.plans.colFree")}</th>
                    <th>{t("apps.plans.colPlus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.label}>
                      <td><strong>{row.label}</strong></td>
                      <td>{row.free}</td>
                      <td>{row.plus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="l-apps-note">
              {t("apps.plans.note")}{" "}
              <Link to="/pro">{t("apps.plans.proLink")}</Link>
            </p>
            <PlusTokenPanel />
          </FadeIn>
        </section>

        <section className="l-section">
          <FadeIn>
            <div className="l-security-note">
              <div>
                <p className="l-eyebrow">{t("apps.verify.eyebrow")}</p>
                <h2>{t("apps.verify.heading")}</h2>
              </div>
              <div className="l-security-note__copy">
                <p>{t("apps.verify.body1")}</p>
                <p>{t("apps.verify.body2")}</p>
                <div className="l-hero__actions">
                  <Link to="/security" className="l-btn l-btn--secondary">
                    {t("apps.verify.securityLink")}
                  </Link>
                  <Link to="/privacy" className="l-btn l-btn--secondary">
                    {t("apps.verify.privacyLink")}
                  </Link>
                </div>
              </div>
            </div>
          </FadeIn>
        </section>

        <FadeIn>
          <section className="l-final">
            <div>
              <p className="l-eyebrow">{t("apps.cta.eyebrow")}</p>
              <h2>{t("apps.cta.heading")}</h2>
            </div>
            <div className="l-final__actions">
              {IOS_APP_STORE_URL ? (
                <a
                  href={IOS_APP_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="l-btn l-btn--primary"
                >
                  <AppleIcon />
                  <span>{t("apps.hero.downloadBtn")}</span>
                </a>
              ) : (
                <Link to="/send" className="l-btn l-btn--primary">
                  {t("apps.hero.browserBtn")}
                </Link>
              )}
              <Link to="/receive" className="l-btn l-btn--secondary">
                {t("landing.cta.dropBtn")}
              </Link>
            </div>
          </section>
        </FadeIn>
      </main>
      <LandingFooter />
    </div>
  );
}
