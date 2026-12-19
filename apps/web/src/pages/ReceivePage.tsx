import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { generateOwnerKeyPairV2, buildOwnerLink, KEY_EXCHANGE_XWING_V1 } from "@sealdrop/crypto";
import { DEFAULT_RECEIVE_EXPIRY } from "@sealdrop/shared";
import type { ReceiveExpiryPreset } from "@sealdrop/shared";
import { ExpirySelector } from "../components/ExpirySelector.js";
import { LinkBox } from "../components/LinkBox.js";
import { QRCode } from "../components/QRCode.js";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { InstallHint } from "../components/InstallHint.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { receiveInit, ApiError } from "../lib/api.js";
import { usePageTitle } from "../lib/use-page-title.js";

type Step = "idle" | "creating" | "done" | "error";

export function ReceivePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  usePageTitle(t("common.pageTitle.receive"));
  const [expiry, setExpiry] = useState<ReceiveExpiryPreset>(DEFAULT_RECEIVE_EXPIRY);
  const [step, setStep] = useState<Step>("idle");
  const [dropLink, setDropLink] = useState("");
  const [ownerLink, setOwnerLink] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);

  async function handleCreate() {
    try {
      setStep("creating");

      const keyPair = await generateOwnerKeyPairV2();

      const { drop_id } = await receiveInit({
        key_exchange: KEY_EXCHANGE_XWING_V1,
        public_key: keyPair.publicKey,
        expiry_preset: expiry,
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      });

      setDropLink(`${window.location.origin}/r/${drop_id}`);
      setOwnerLink(buildOwnerLink(drop_id, keyPair.privateKeyFragment));
      setStep("done");
    } catch (err) {
      const msg =
        err instanceof ApiError && err.code === "upgrade_required"
          ? t("receive.errorUpgrade")
          : err instanceof ApiError
            ? t("receive.errorServer")
            : t("receive.errorGeneric");
      setErrorMsg(msg);
      setStep("error");
    }
  }

  if (step === "done") {
    return (
      <div className="page">
        <div className="card stack">
          <div className="nav">
            <button className="back" onClick={() => navigate("/")}>{t("common.back")}</button>
          </div>
          <div>
            <h1 className="title">{t("receive.done.title")}</h1>
            <p className="subtitle">{t("receive.done.subtitle")}</p>
          </div>

          <LinkBox label={t("receive.done.dropLabel")} url={dropLink} />
          <QRCode url={dropLink} />

          <hr className="divider" />

          <div className="warning">
            <strong>{t("receive.done.warning")}</strong>
          </div>
          <LinkBox label={t("receive.done.ownerLabel")} url={ownerLink} warning={t("receive.done.ownerLinkWarning")} />

          <hr className="divider" />
          <MultiLineText text={t("receive.done.safety")} className="safety-label" />
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="card stack">
        <div className="nav">
          <button className="back" onClick={() => navigate("/")}>{t("common.back")}</button>
        </div>
        <div>
          <h1 className="title">{t("receive.title")}</h1>
          <p className="subtitle">{t("receive.subtitle")}</p>
        </div>
        <InstallHint />

        <ExpirySelector mode="receive" value={expiry} onChange={setExpiry} />

        {step === "error" && <div className="error-box motion-reveal" role="alert">{errorMsg}</div>}

        {step === "creating" ? (
          <div className="stack-sm motion-reveal">
            {/* a11y: 4.1.2/4.1.3 - expose progress state to assistive tech */}
            <div className="progress" role="progressbar" aria-label={t("receive.creating")} aria-valuenow={60} aria-valuemin={0} aria-valuemax={100}>
              <div className="progress__bar" style={{ width: "60%" }} />
            </div>
            <p className="hint" style={{ textAlign: "center" }}>{t("receive.creating")}</p>
          </div>
        ) : (
          <>
            <TurnstileWidget
              onToken={setTurnstileToken}
              onExpire={() => setTurnstileToken(null)}
            />
            <button
              className="btn btn-primary"
              disabled={turnstileEnabled && !turnstileToken}
              onClick={() => void handleCreate()}
            >
              {t("receive.createBtn")}
            </button>
          </>
        )}

        <p className="safety-label">{t("receive.safety")}</p>
      </div>
    </div>
  );
}
