import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CLI_P2P_EXPIRY_PRESET, CLI_RECEIVE_EXPIRY_PRESET, SEND_EXPIRY_PRESETS, MAX_FILE_SIZE_BYTES } from "@sealdrop/shared";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { ApiError, approveCliUpload, getCachedPublicLimits, getPlusStatus } from "../lib/api.js";
import { extractPlusTokenFromHash, getStoredPlusToken } from "../lib/plus-token.js";
import { FREE_TIER_MAX_FILE_BYTES } from "../lib/app-store.js";
import { formatBytes, formatLimitBytes } from "../lib/format.js";
import { usePageTitle } from "../lib/use-page-title.js";

type Step = "ready" | "approving" | "approved" | "error" | "too_large" | "invalid";

export function CliAuthorizePage() {
  const { t } = useTranslation();
  usePageTitle(t("cliAuthorize.pageTitle", { defaultValue: "Authorize CLI upload" }));
  const request = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    const requestNonce = q.get("request_nonce") ?? "";
    const secretProof = q.get("secret_proof") ?? "";
    const sizeBytes = Number(q.get("size_bytes"));
    const expiryPreset = q.get("expiry_preset") ?? "";
    const isP2p = expiryPreset === CLI_P2P_EXPIRY_PRESET;
    const isReceive = expiryPreset === CLI_RECEIVE_EXPIRY_PRESET;
    const valid = /^[A-Za-z0-9_-]{43}$/.test(requestNonce)
      && /^[A-Za-z0-9_-]{43}$/.test(secretProof)
      && ((isP2p || isReceive)
        ? sizeBytes === 1
        : Number.isSafeInteger(sizeBytes) && sizeBytes > 0 && sizeBytes <= MAX_FILE_SIZE_BYTES
          && (SEND_EXPIRY_PRESETS as readonly string[]).includes(expiryPreset));
    return valid ? { requestNonce, secretProof, sizeBytes, expiryPreset, isP2p, isReceive } : null;
  }, []);
  const [token, setToken] = useState("");
  const [step, setStep] = useState<Step>(request ? "ready" : "invalid");
  const [freeLimitBytes, setFreeLimitBytes] = useState(FREE_TIER_MAX_FILE_BYTES);
  const [plusLimitBytes, setPlusLimitBytes] = useState<number | null>(null);
  const hashPlusToken = useMemo(() => extractPlusTokenFromHash(window.location.hash), []);
  const effectivePlusToken = useMemo(
    () => hashPlusToken ?? getStoredPlusToken(),
    [hashPlusToken],
  );

  useEffect(() => {
    if (hashPlusToken && window.location.hash) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  }, [hashPlusToken]);

  useEffect(() => {
    let cancelled = false;
    void getCachedPublicLimits().then((limits) => {
      if (!cancelled && Number.isFinite(limits.free_max_file_size_bytes) && limits.free_max_file_size_bytes > 0) {
        setFreeLimitBytes(limits.free_max_file_size_bytes);
      }
    });
    if (effectivePlusToken) {
      void getPlusStatus(effectivePlusToken).then((status) => {
        if (!cancelled && status.active && status.limits.max_file_size_bytes > 0) {
          setPlusLimitBytes(status.limits.max_file_size_bytes);
        }
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [effectivePlusToken]);

  const activeLimitBytes = plusLimitBytes ?? freeLimitBytes;
  const exceedsFreeLimit = Boolean(request && !request.isP2p && !request.isReceive && request.sizeBytes > activeLimitBytes);

  async function approve() {
    if (!request || exceedsFreeLimit || (turnstileEnabled && !token)) return;
    setStep("approving");
    try {
      await approveCliUpload({
        request_nonce: request.requestNonce,
        secret_proof: request.secretProof,
        size_bytes: request.sizeBytes,
        expiry_preset: request.expiryPreset,
        ...(token ? { turnstile_token: token } : {}),
      }, effectivePlusToken);
      setStep("approved");
    } catch (err) {
      if (err instanceof ApiError && err.code === "too_large") {
        setStep("too_large");
      } else {
        setStep("error");
      }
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
              <h1 className="title">
                {request?.isReceive
                  ? "Authorize one Receive Drop"
                  : request?.isP2p
                    ? "Authorize one Direct P2P session"
                    : "Authorize one encrypted upload"}
              </h1>
              <p className="subtitle">
                {request?.isReceive
                  ? "SealDrop will permit this device to create one post-quantum Receive Drop link. Your private key never leaves your device."
                  : request?.isP2p
                    ? "SealDrop will permit this terminal to open one encrypted Direct P2P signaling room. Zero file bytes touch cloud storage."
                    : "SealDrop will permit this terminal to create one upload. File contents, filename, and encryption key stay on your device."}
              </p>
            </div>
            {request && (
              <dl className="cli-auth-facts">
                {request.isReceive ? (
                  <div><dt>Mode</dt><dd>Receive Drop (post-quantum encrypted inbox)</dd></div>
                ) : request.isP2p ? (
                  <div><dt>Mode</dt><dd>Direct P2P (no cloud storage)</dd></div>
                ) : (
                  <>
                    <div><dt>Maximum upload</dt><dd>{formatBytes(request.sizeBytes)}</dd></div>
                    <div><dt>Expiry</dt><dd>{request.expiryPreset}</dd></div>
                  </>
                )}
                <div><dt>Grant lifetime</dt><dd>5 minutes</dd></div>
              </dl>
            )}
            {(exceedsFreeLimit || step === "too_large") ? (
              <div className="info-box" role="alert">
                <strong>Over {formatLimitBytes(activeLimitBytes)} {plusLimitBytes !== null ? "Plus" : "free"} limit.</strong>{" "}
                <span>
                  This server limits {plusLimitBytes !== null ? "Plus" : "free"} CLI uploads to {formatLimitBytes(activeLimitBytes)} per file. Need up to 25 GB on Apple devices?{" "}
                  <a href="/apps">Get SealDrop Plus</a> or use <code>--server</code> with a self-hosted instance.
                </span>
              </div>
            ) : (
              <TurnstileWidget onToken={setToken} onExpire={() => setToken("")} />
            )}
            {step === "error" && <p className="hint" role="alert" style={{ color: "var(--de-error)" }}>Authorization failed. Refresh the CLI request and try again.</p>}
            <button
              className="btn btn-primary"
              disabled={exceedsFreeLimit || step === "too_large" || step === "approving" || (turnstileEnabled && !token)}
              onClick={() => void approve()}
            >
              {step === "approving"
                ? "Authorizing…"
                : request?.isReceive
                  ? "Authorize Receive Drop"
                  : request?.isP2p
                    ? "Authorize Direct P2P"
                    : "Authorize upload"}
            </button>
            <p className="safety-label">
              {request?.isReceive
                ? "Only approve requests you started. The grant can create one Receive Drop session."
                : request?.isP2p
                  ? "Only approve requests you started. The grant can open one Direct P2P signaling room."
                  : "Only approve requests you started. The grant can create one upload of the size shown above."}
            </p>
          </>
        )}
      </main>
    </div>
  );
}
