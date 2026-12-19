import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SEND_EXPIRY_PRESETS, MAX_FILE_SIZE_BYTES } from "@sealdrop/shared";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { approveCliUpload } from "../lib/api.js";
import { formatBytes } from "../lib/format.js";
import { usePageTitle } from "../lib/use-page-title.js";

type Step = "ready" | "approving" | "approved" | "error" | "invalid";

export function CliAuthorizePage() {
  const { t } = useTranslation();
  usePageTitle(t("cliAuthorize.pageTitle", { defaultValue: "Authorize CLI upload" }));
  const request = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    const requestNonce = q.get("request_nonce") ?? "";
    const secretProof = q.get("secret_proof") ?? "";
    const sizeBytes = Number(q.get("size_bytes"));
    const expiryPreset = q.get("expiry_preset") ?? "";
    const valid = /^[A-Za-z0-9_-]{43}$/.test(requestNonce)
      && /^[A-Za-z0-9_-]{43}$/.test(secretProof)
      && Number.isSafeInteger(sizeBytes) && sizeBytes > 0 && sizeBytes <= MAX_FILE_SIZE_BYTES
      && (SEND_EXPIRY_PRESETS as readonly string[]).includes(expiryPreset);
    return valid ? { requestNonce, secretProof, sizeBytes, expiryPreset } : null;
  }, []);
  const [token, setToken] = useState("");
  const [step, setStep] = useState<Step>(request ? "ready" : "invalid");

  async function approve() {
    if (!request || (turnstileEnabled && !token)) return;
    setStep("approving");
    try {
      await approveCliUpload({
        request_nonce: request.requestNonce,
        secret_proof: request.secretProof,
        size_bytes: request.sizeBytes,
        expiry_preset: request.expiryPreset,
        ...(token ? { turnstile_token: token } : {}),
      });
      setStep("approved");
    } catch {
      setStep("error");
    }
  }

  return (
    <div className="page cli-auth-page">
      <main className="card stack cli-auth-card">
        <a className="back" href="/">SealDrop</a>
        <div className="cli-auth-mark" aria-hidden="true">
          <span>&gt;_</span><i /><span className="cli-auth-seal">✓</span>
        </div>
        {step === "approved" ? (
          <div className="stack cli-auth-result" role="status">
            <p className="cli-auth-kicker">AUTHORIZATION COMPLETE</p>
            <h1 className="title">Return to your terminal</h1>
            <p className="subtitle">This one-time authorization expires in five minutes. You can close this tab.</p>
          </div>
        ) : step === "invalid" ? (
          <div className="stack" role="alert">
            <h1 className="title">Invalid CLI request</h1>
            <p className="subtitle">Start the authorization again from the SealDrop command line.</p>
          </div>
        ) : (
          <>
            <div className="stack-sm">
              <p className="cli-auth-kicker">TERMINAL HANDSHAKE</p>
              <h1 className="title">Authorize one encrypted upload</h1>
              <p className="subtitle">SealDrop will permit this terminal to create one upload. File contents, filename, and encryption key stay on your device.</p>
            </div>
            {request && (
              <dl className="cli-auth-facts">
                <div><dt>Maximum upload</dt><dd>{formatBytes(request.sizeBytes)}</dd></div>
                <div><dt>Expiry</dt><dd>{request.expiryPreset}</dd></div>
                <div><dt>Grant lifetime</dt><dd>5 minutes</dd></div>
              </dl>
            )}
            <TurnstileWidget onToken={setToken} onExpire={() => setToken("")} />
            {step === "error" && <p className="hint" role="alert" style={{ color: "var(--de-error)" }}>Authorization failed. Refresh the CLI request and try again.</p>}
            <button className="btn btn-primary" disabled={step === "approving" || (turnstileEnabled && !token)} onClick={() => void approve()}>
              {step === "approving" ? "Authorizing…" : "Authorize upload"}
            </button>
            <p className="safety-label">Only approve requests you started. The grant can create one upload of the size shown above.</p>
          </>
        )}
      </main>
    </div>
  );
}
