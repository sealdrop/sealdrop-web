import { useState, useRef, useEffect } from "react";
import { motion } from "motion/react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import "../landing.css";
import { LandingNav } from "../components/LandingNav";
import { LandingFooter } from "../components/LandingFooter";
import { FadeIn } from "../components/FadeIn";
import { usePageTitle } from "../lib/use-page-title.js";

// ─── Icons ────────────────────────────────────────────────────────────────────

function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// ─── Syntax highlighting ───────────────────────────────────────────────────────

type HlType = "comment" | "flag" | "str" | "cmd" | "text";

function tokenizeLine(line: string): Array<{ t: HlType; v: string }> {
  if (line.trimStart().startsWith("#")) return [{ t: "comment", v: line }];
  const out: Array<{ t: HlType; v: string }> = [];
  let s = line;
  while (s.length) {
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^'[^']*'/)))    { out.push({ t: "str",     v: m[0] }); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^--[\w-]+/)))   { out.push({ t: "flag",    v: m[0] }); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^sealdrop\b/))) { out.push({ t: "cmd",     v: m[0] }); s = s.slice(m[0].length); continue; }
    const candidates = [s.indexOf("'"), s.indexOf("--"), s.indexOf("sealdrop")].filter(n => n > 0);
    const next = candidates.length ? Math.min(...candidates) : -1;
    if (next < 0) { out.push({ t: "text", v: s }); break; }
    out.push({ t: "text", v: s.slice(0, next) });
    s = s.slice(next);
  }
  return out;
}

function highlightLine(line: string): React.ReactNode {
  return tokenizeLine(line).map((tok, j) =>
    tok.t === "text" ? tok.v : <span key={j} className={`hl-${tok.t}`}>{tok.v}</span>
  );
}

// ─── Code units (per-command parsing) ─────────────────────────────────────────

type CodeUnit =
  | { kind: "comment"; text: string }
  | { kind: "blank" }
  | { kind: "command"; lines: string[]; copyText: string };

function parseCodeUnits(code: string): CodeUnit[] {
  const raw = code.split("\n");
  const units: CodeUnit[] = [];
  let i = 0;
  while (i < raw.length) {
    const line = raw[i]!;
    if (line.trim() === "") {
      units.push({ kind: "blank" });
      i++;
    } else if (line.trimStart().startsWith("#")) {
      units.push({ kind: "comment", text: line });
      i++;
    } else {
      const cmdLines: string[] = [];
      while (i < raw.length) {
        const l = raw[i]!;
        cmdLines.push(l);
        i++;
        if (!l.endsWith("\\")) break;
      }
      units.push({ kind: "command", lines: cmdLines, copyText: cmdLines.join("\n") });
    }
  }
  return units;
}

// ─── Copy button ───────────────────────────────────────────────────────────────

function CopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  }
  return (
    <button
      className={`l-code-copy${copied ? " l-code-copy--copied" : ""}`}
      onClick={copy}
      aria-label={copied ? "Copied" : "Copy code"}
      title={copied ? "Copied!" : "Copy"}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

// ─── Code card ────────────────────────────────────────────────────────────────

function CodeCard({ title, code, note }: { title: string; code: string; note?: string }) {
  const units = parseCodeUnits(code);
  return (
    <article className="l-card l-card--compact l-card--code">
      <h3 className="l-code-title">{title}</h3>
      <div className="l-code-block">
        {units.map((unit, i) => {
          if (unit.kind === "blank") return <div key={i} className="l-code-blank" />;
          if (unit.kind === "comment") return (
            <div key={i} className="l-code-comment hl-comment">{unit.text}</div>
          );
          return (
            <div key={i} className="l-cmd-unit">
              <div className="l-cmd-lines">
                {unit.lines.map((line, j) => <div key={j}>{highlightLine(line)}</div>)}
              </div>
              <CopyButton code={unit.copyText} />
            </div>
          );
        })}
      </div>
      {note && <p className="l-code-note">{note}</p>}
    </article>
  );
}

// ─── Terminal preview (hero right column) ─────────────────────────────────────

function TerminalPreview() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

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
      const t = e.touches[0];
      if (!t) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => tilt(t.clientX, t.clientY));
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
      className="l-terminal"
      initial={{ opacity: 0, scale: 0.95, rotateY: -8 }}
      animate={{ opacity: 1, scale: 1, rotateY: 0 }}
      transition={{ duration: 0.7, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="l-terminal__bar">
        <span className="l-terminal__dot" style={{ background: "#ff5f57" }} />
        <span className="l-terminal__dot" style={{ background: "#febc2e" }} />
        <span className="l-terminal__dot" style={{ background: "#28c840" }} />
        <span className="l-terminal__title">terminal</span>
      </div>
      <div className="l-terminal__body">
        <div className="l-terminal__line"><span className="l-terminal__ps">$</span><span> sealdrop send ./contract.pdf</span></div>
        <div className="l-terminal__line l-terminal__line--out">Approve this upload in the browser…</div>
        <div className="l-terminal__line l-terminal__line--out">Hashing file…</div>
        <div className="l-terminal__line l-terminal__line--out">Uploading 1/1…</div>
        <div className="l-terminal__line l-terminal__line--gap" />
        <div className="l-terminal__line"><span className="l-terminal__key">Share URL: </span><span className="l-terminal__val">https://sealdrop.io/s/xK7m#key=…</span></div>
        <div className="l-terminal__line"><span className="l-terminal__key">Delete URL: </span><span className="l-terminal__val">https://sealdrop.io/s/xK7m/delete#…</span></div>
        <div className="l-terminal__line l-terminal__line--gap" />
        <div className="l-terminal__line"><span className="l-terminal__ps">$</span><span> sealdrop download <span className="l-terminal__str">'https://…#key=…'</span></span></div>
        <div className="l-terminal__line l-terminal__line--out">Downloading… Verifying… Saved.</div>
        <div className="l-terminal__line"><span className="l-terminal__ps">$</span><span className="l-terminal__cursor"> ▋</span></div>
      </div>
    </motion.div>
  );
}

// ─── Sections ─────────────────────────────────────────────────────────────────

const SEND_CODE = `sealdrop send ./file.pdf
sealdrop send ./file.pdf --expires 7d
sealdrop send ./file.pdf --passphrase
sealdrop send ./file.pdf --access-code --qr
sealdrop send ./archive.tar --p2p`;

const INBOX_CODE = `# Create a reusable Personal Sealed Inbox
sealdrop inbox create --name "Alex"

# Send to someone's inbox (verifies #fp= pin)
sealdrop to 'https://sealdrop.io/to/<id>#fp=…' ./file.pdf \\
  --from "Sam" --note "Q4 report"

# List & download as owner
sealdrop inbox list 'OWNER_URL'
sealdrop inbox download 'OWNER_URL' <fileId>`;

const DOWNLOAD_CODE = `# Always quote — shell must keep #key=
sealdrop download 'URL#key=…'
sealdrop download 'URL#key=…' \\
  --output ./received.pdf`;

const UTIL_CODE = `# Handoff to another device (10 min)
sealdrop handoff 'URL#key=…' --qr

# Revoke before expiry
sealdrop delete 'DELETE_URL'`;

const AUTO_CODE = `# Target any compatible instance
SEALDROP_SERVER=https://drop.example.com \\
  sealdrop send ./archive.tar --json

# Parse output in a script
URL=$(sealdrop send ./file.bin --json | jq -r '.shareUrl')

# Pipe passphrase from a secret manager
printf '%s' "$SECRET" | \\
  sealdrop send ./config --passphrase --passphrase-file -`;

function Hero() {
  const { t } = useTranslation();
  return (
    <section className="l-hero">
      <div className="l-hero__content">
        <motion.div className="l-kicker" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
          <span /> {t("cliPage.hero.kicker")}
        </motion.div>
        <motion.h1 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}>
          {t("cliPage.hero.heading")}
        </motion.h1>
        <motion.p initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}>
          {t("cliPage.hero.body")}
        </motion.p>
        <motion.div className="l-hero__install-group" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}>
          <div className="l-hero__install-row">
            <p className="l-hero__install-label">{t("cliPage.hero.installLabelNpm")}</p>
            <div className="l-hero__install">
              <code>{t("cliPage.hero.installCmd")}</code>
              <CopyButton code="npm install -g @sealdrop/cli" />
            </div>
          </div>
          <div className="l-hero__install-row">
            <p className="l-hero__install-label">{t("cliPage.hero.installLabelShell")}</p>
            <div className="l-hero__install">
              <code>{t("cliPage.hero.installCmdShell")}</code>
              <CopyButton code="curl -fsSL https://sealdrop.io/install-cli.sh | bash" />
            </div>
          </div>
          <div className="l-hero__install-row">
            <p className="l-hero__install-label">{t("cliPage.hero.installLabelPowershell")}</p>
            <div className="l-hero__install">
              <code>{t("cliPage.hero.installCmdPowershell")}</code>
              <CopyButton code="irm https://sealdrop.io/install-cli.ps1 | iex" />
            </div>
          </div>
        </motion.div>
        <motion.div className="l-trust-note" aria-label="Requirements" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, delay: 0.4 }}>
          <span className="l-badge">{t("cliPage.hero.badgeNode")}</span>
          <span className="l-badge">{t("cliPage.hero.badgeNoKey")}</span>
          <span className="l-badge">{t("cliPage.hero.badgeOpen")}</span>
        </motion.div>
      </div>
      <TerminalPreview />
    </section>
  );
}

function Commands() {
  const { t } = useTranslation();
  return (
    <section className="l-section">
      <FadeIn>
        <div className="l-section__heading">
          <p className="l-eyebrow">{t("cliPage.commands.eyebrow")}</p>
          <h2>{t("cliPage.commands.heading")}</h2>
        </div>
      </FadeIn>
      <div className="l-feature-grid">
        <FadeIn delay={0.05}><CodeCard title={t("cliPage.commands.sendTitle")} code={SEND_CODE} note={t("cliPage.commands.sendNote")} /></FadeIn>
        <FadeIn delay={0.1}><CodeCard title={t("cliPage.commands.downloadTitle")} code={DOWNLOAD_CODE} note={t("cliPage.commands.downloadNote")} /></FadeIn>
        <FadeIn delay={0.15}><CodeCard title={t("cliPage.commands.inboxTitle")} code={INBOX_CODE} note={t("cliPage.commands.inboxNote")} /></FadeIn>
        <FadeIn delay={0.2}><CodeCard title={t("cliPage.commands.utilTitle")} code={UTIL_CODE} note={t("cliPage.commands.utilNote")} /></FadeIn>
      </div>
    </section>
  );
}

function AuthNote() {
  const { t } = useTranslation();
  return (
    <section className="l-section">
      <FadeIn>
        <div className="l-security-note">
          <div>
            <p className="l-eyebrow">{t("cliPage.auth.eyebrow")}</p>
            <h2>{t("cliPage.auth.heading")}</h2>
          </div>
          <ul className="l-auth-bullets">
            <li>
              {t("cliPage.auth.point1before")}
              <code className="l-inline-code">/cli/authorize</code>
              {t("cliPage.auth.point1after")}
            </li>
            <li>{t("cliPage.auth.point2")}</li>
            <li>{t("cliPage.auth.point3")}</li>
            <li>{t("cliPage.auth.point4")}</li>
          </ul>
        </div>
      </FadeIn>
    </section>
  );
}

function Automation() {
  const { t } = useTranslation();
  return (
    <section className="l-section">
      <FadeIn>
        <div className="l-section__heading">
          <p className="l-eyebrow">{t("cliPage.automation.eyebrow")}</p>
          <h2>{t("cliPage.automation.heading")}</h2>
        </div>
      </FadeIn>
      <FadeIn delay={0.1}>
        <CodeCard title={t("cliPage.automation.examplesTitle")} code={AUTO_CODE} note={t("cliPage.automation.note")} />
      </FadeIn>
    </section>
  );
}

function Cta() {
  const { t } = useTranslation();
  return (
    <FadeIn>
      <section className="l-final">
        <div>
          <p className="l-eyebrow">{t("cliPage.cta.eyebrow")}</p>
          <h2>{t("cliPage.cta.heading")}</h2>
        </div>
        <div className="l-final__actions">
          <a href="https://www.npmjs.com/package/@sealdrop/cli" className="l-btn l-btn--primary" target="_blank" rel="noreferrer">{t("cliPage.cta.npmBtn")}</a>
          <Link to="/send" className="l-btn l-btn--secondary">{t("cliPage.cta.webBtn")}</Link>
        </div>
      </section>
    </FadeIn>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function CliLandingPage() {
  const { t } = useTranslation();
  usePageTitle(t("cliPage.pageTitle"));
  return (
    <div className="l-page">
      <LandingNav />
      <main>
        <Hero />
        <Commands />
        <AuthNote />
        <Automation />
        <Cta />
      </main>
      <LandingFooter />
    </div>
  );
}
