import { useCallback, useEffect, useRef, useState } from "react";
import { Turnstile } from "@marsidev/react-turnstile";

const SITE_KEY = import.meta.env["VITE_TURNSTILE_SITE_KEY"] as string | undefined;

interface Props {
  onToken: (token: string) => void;
  onExpire: () => void;
}

const isIOS = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);

/**
 * Renders a Cloudflare Turnstile widget when VITE_TURNSTILE_SITE_KEY is configured.
 * In local dev (no key set) the component renders nothing — validation is also
 * skipped server-side when TURNSTILE_SECRET_KEY is absent.
 *
 * Handles all failure modes: unsupported browsers, script load errors, widget
 * timeouts, and iOS Safari silent failures — showing a visible error message
 * instead of silently leaving the action button disabled.
 */
export function TurnstileWidget({ onToken, onExpire }: Props) {
  const [error, setError] = useState<string | null>(null);
  const widgetLoaded = useRef(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const handleWidgetLoad = useCallback(() => {
    widgetLoaded.current = true;
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = undefined;
    }
  }, []);

  const handleError = useCallback(() => {
    setError("Verification challenge failed. Please try again.");
    onExpire();
  }, [onExpire]);

  const handleUnsupported = useCallback(() => {
    setError(
      isIOS
        ? "Verification is not supported in this browser. Try opening sealdrop.io in Chrome or Firefox."
        : "Verification is not supported in this browser. Try Chrome, Firefox, or Safari.",
    );
    onExpire();
  }, [onExpire]);

  const handleTimeout = useCallback(() => {
    setError("Verification timed out. Please check your connection and try again.");
    onExpire();
  }, [onExpire]);

  const handleScriptError = useCallback(() => {
    setError("Failed to load the verification challenge. Check your connection and reload the page.");
    onExpire();
  }, [onExpire]);

  // Detect when the widget never loads (silent failure — common on iOS Safari)
  useEffect(() => {
    if (!SITE_KEY) return;

    timeoutRef.current = setTimeout(() => {
      if (!widgetLoaded.current) {
        setError(
          isIOS
            ? "Verification could not load. Try opening sealdrop.io in Chrome or Firefox, or disable Private Browsing mode."
            : "Verification could not load. Try reloading the page or using a different browser.",
        );
        onExpire();
      }
    }, 20_000);

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [onExpire]);

  if (!SITE_KEY) return null;

  return (
    <div className="turnstile-wrapper">
      <Turnstile
        siteKey={SITE_KEY}
        options={{ theme: "light", size: "flexible", retry: "never" }}
        onSuccess={onToken}
        onExpire={onExpire}
        onError={handleError}
        onUnsupported={handleUnsupported}
        onTimeout={handleTimeout}
        onWidgetLoad={handleWidgetLoad}
        scriptOptions={{ onError: handleScriptError }}
      />
      {error && (
        <p className="hint" style={{ color: "var(--de-error)", marginTop: "0.25rem" }}>
          {error}
        </p>
      )}
    </div>
  );
}

export const turnstileEnabled = Boolean(SITE_KEY);
