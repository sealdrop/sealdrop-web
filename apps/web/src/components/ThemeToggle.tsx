import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

type ThemePreference = "system" | "light" | "dark";

const NEXT_PREFERENCE: Record<ThemePreference, ThemePreference> = {
  system: "light",
  light: "dark",
  dark: "system",
};

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // Storage may be unavailable in private contexts; default to system.
  }
  return "system";
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const [preference, setPreference] = useState<ThemePreference>(readPreference);

  useEffect(() => {
    const media = typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;

    function apply() {
      const resolved: "light" | "dark" = preference === "system"
        ? (media?.matches ? "dark" : "light")
        : preference;
      document.documentElement.setAttribute("data-theme", resolved);
    }

    apply();
    if (preference !== "system" || !media) return;
    media.addEventListener?.("change", apply);
    return () => media.removeEventListener?.("change", apply);
  }, [preference]);

  function cycle() {
    const next = NEXT_PREFERENCE[preference];
    setPreference(next);
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Storage may be unavailable; the in-memory preference still applies.
    }
  }

  const currentLabel = t(`theme.${preference}`, {
    defaultValue: preference === "system" ? "System" : preference === "light" ? "Light" : "Dark",
  });
  const nextPreference = NEXT_PREFERENCE[preference];
  const nextLabel = t(`theme.${nextPreference}`, {
    defaultValue: nextPreference === "system" ? "System" : nextPreference === "light" ? "Light" : "Dark",
  });
  const ariaLabel = t("theme.ariaLabel", {
    current: currentLabel,
    next: nextLabel,
    defaultValue: `Theme: ${currentLabel}. Click to switch to ${nextLabel}.`,
  });

  return (
    <button
      className="theme-toggle"
      type="button"
      onClick={cycle}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-theme-preference={preference}
    >
      <span className="theme-toggle__dot" aria-hidden="true" />
      <span className="theme-toggle__label">{currentLabel}</span>
    </button>
  );
}
