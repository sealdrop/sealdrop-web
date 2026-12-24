import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlusStatusResponse } from "@sealdrop/shared";
import { getPlusStatus } from "../lib/api.js";
import {
  clearStoredPlusToken,
  getStoredPlusToken,
  isPlausiblePlusToken,
  setStoredPlusToken,
} from "../lib/plus-token.js";
import { formatLimitBytes } from "../lib/format.js";

interface PlusTokenPanelProps {
  compact?: boolean;
  onStatusChange?: (status: PlusStatusResponse | null) => void;
}

export function PlusTokenPanel({ compact = false, onStatusChange }: PlusTokenPanelProps) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<PlusStatusResponse | null>(null);
  const [hasStored, setHasStored] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const stored = getStoredPlusToken();
    if (!stored) {
      setHasStored(false);
      setStatus(null);
      return;
    }
    setHasStored(true);
    let cancelled = false;
    void getPlusStatus(stored)
      .then((res) => {
        if (cancelled) return;
        if (res.active) {
          setStatus(res);
          onStatusChange?.(res);
        } else {
          setStatus(null);
          onStatusChange?.(null);
        }
      })
      .catch(() => {
        if (!cancelled) onStatusChange?.(null);
      });
    return () => { cancelled = true; };
  }, [onStatusChange]);

  async function handleActivate(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!isPlausiblePlusToken(trimmed)) {
      setError(t("plusToken.invalidFormat"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await getPlusStatus(trimmed);
      if (!res.active) {
        setError(t("plusToken.inactiveError"));
        return;
      }
      setStoredPlusToken(trimmed);
      setHasStored(true);
      setStatus(res);
      setInput("");
      onStatusChange?.(res);
    } catch {
      setError(t("plusToken.verifyError"));
    } finally {
      setBusy(false);
    }
  }

  function handleRemove() {
    clearStoredPlusToken();
    setHasStored(false);
    setStatus(null);
    setError("");
    onStatusChange?.(null);
  }

  if (status?.active && hasStored) {
    const limitLabel = formatLimitBytes(status.limits.max_file_size_bytes);
    const planText = status.expires_at
      ? t("plusToken.activeExpiry", { date: new Date(status.expires_at).toLocaleDateString() })
      : t("plusToken.activeLifetime");
    return (
      <div className="status-row" style={{ marginTop: compact ? "0.25rem" : "1rem" }}>
        <div>
          <span className="status-badge status-badge--burned">
            {t("plusToken.activeBadge", { limit: limitLabel })}
          </span>
          <p className="hint" style={{ margin: "0.35rem 0 0" }}>{planText}</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={handleRemove}>
          {t("plusToken.removeBtn")}
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleActivate(e)}
      className="stack-sm"
      style={{
        marginTop: compact ? "0.5rem" : "1.25rem",
        padding: compact ? "0.75rem" : "1rem",
        border: "1px solid var(--de-border)",
        background: "var(--de-bg-elevated)",
      }}
    >
      <p className="label" style={{ margin: 0 }}>{t("plusToken.title")}</p>
      {!compact && <p className="hint" style={{ margin: 0 }}>{t("plusToken.subtitle")}</p>}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <input
          type="text"
          className="input"
          aria-label={t("plusToken.inputLabel")}
          placeholder={t("plusToken.placeholder")}
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(""); }}
          autoComplete="off"
          spellCheck={false}
          style={{ flex: "1 1 220px", fontFamily: "var(--de-font-mono)", fontSize: "0.8rem" }}
        />
        <button type="submit" className="btn btn-secondary" disabled={busy || !input.trim()}>
          {busy ? t("plusToken.activating") : t("plusToken.activateBtn")}
        </button>
      </div>
      {error && (
        <p className="hint" role="alert" style={{ margin: 0, color: "var(--de-error)" }}>
          {error}
        </p>
      )}
    </form>
  );
}
