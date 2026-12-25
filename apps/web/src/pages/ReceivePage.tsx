import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  generateOwnerKeyPairV2,
  buildOwnerLink,
  KEY_EXCHANGE_XWING_V1,
  generateInboxOwnerToken,
  hashInboxOwnerToken,
  computePublicKeyFingerprint,
  buildInboxLink,
  buildInboxOwnerLink,
} from "@sealdrop/crypto";
import {
  DEFAULT_RECEIVE_EXPIRY,
  INBOX_DISPLAY_NAME_MAX_CHARS,
  INBOX_PIN_MAX_CHARS,
  INBOX_PIN_MIN_CHARS,
} from "@sealdrop/shared";
import type { ReceiveExpiryPreset } from "@sealdrop/shared";
import { ExpirySelector } from "../components/ExpirySelector.js";
import { LinkBox } from "../components/LinkBox.js";
import { QRCode } from "../components/QRCode.js";
import { TurnstileWidget, turnstileEnabled } from "../components/TurnstileWidget.js";
import { InstallHint } from "../components/InstallHint.js";
import { MultiLineText } from "../components/MultiLineText.js";
import { receiveInit, createPersonalInbox, ApiError } from "../lib/api.js";
import { usePageTitle } from "../lib/use-page-title.js";

type Step = "idle" | "creating" | "done" | "error";
type Mode = "temporary" | "inbox";

export function ReceivePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  usePageTitle(t("common.pageTitle.receive"));
  const [mode, setMode] = useState<Mode>("temporary");
  const [expiry, setExpiry] = useState<ReceiveExpiryPreset>(DEFAULT_RECEIVE_EXPIRY);
  const [displayName, setDisplayName] = useState("");
  const [requirePin, setRequirePin] = useState(false);
  const [uploadPin, setUploadPin] = useState("");
  const [step, setStep] = useState<Step>("idle");
  const [dropLink, setDropLink] = useState("");
  const [ownerLink, setOwnerLink] = useState("");
  const [inboxFp, setInboxFp] = useState("");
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
      setTurnstileToken(null);
      setStep("error");
    }
  }

  async function handleCreateInbox() {
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setErrorMsg(t("inbox.create.errorNameRequired"));
      setStep("error");
      return;
    }
    const trimmedPin = requirePin ? uploadPin.trim() : "";
    if (requirePin && (trimmedPin.length < INBOX_PIN_MIN_CHARS || trimmedPin.length > INBOX_PIN_MAX_CHARS)) {
      setErrorMsg(t("inbox.create.errorPinRequired", { min: INBOX_PIN_MIN_CHARS, max: INBOX_PIN_MAX_CHARS }));
      setStep("error");
      return;
    }

    try {
      setStep("creating");
      setErrorMsg("");

      const keyPair = await generateOwnerKeyPairV2();
      const ownerToken = generateInboxOwnerToken();
      const ownerTokenHash = await hashInboxOwnerToken(ownerToken);
      const fp = await computePublicKeyFingerprint(keyPair.publicKey);

      const created = await createPersonalInbox({
        key_exchange: KEY_EXCHANGE_XWING_V1,
        public_key: keyPair.publicKey,
        owner_token_hash: ownerTokenHash,
        display_name: trimmedName,
        ...(trimmedPin ? { upload_pin: trimmedPin } : {}),
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      });

      setInboxFp(`${fp.slice(0, 8)}…${fp.slice(-6)}`);
      setDropLink(buildInboxLink(created.inbox_id, fp));
      setOwnerLink(buildInboxOwnerLink(created.inbox_id, keyPair.privateKeyFragment, ownerToken));
      setStep("done");
    } catch (err) {
      const msg = err instanceof ApiError ? t("inbox.create.errorServer") : t("inbox.create.errorGeneric");
      setErrorMsg(msg);
      setTurnstileToken(null);
      setStep("error");
    }
  }

  const invalidInboxPin =
    mode === "inbox" &&
    requirePin &&
    (uploadPin.trim().length < INBOX_PIN_MIN_CHARS || uploadPin.trim().length > INBOX_PIN_MAX_CHARS);

  if (step === "done") {
    const isInbox = mode === "inbox";
    return (
      <div className="page">
        <div className="card stack">
          <div className="nav">
            <button className="back" onClick={() => navigate("/")}>{t("common.back")}</button>
          </div>
          <div>
            <h1 className="title">{t(isInbox ? "inbox.create.doneTitle" : "receive.done.title")}</h1>
            <p className="subtitle">{t(isInbox ? "inbox.create.doneSubtitle" : "receive.done.subtitle")}</p>
          </div>

          <LinkBox label={t(isInbox ? "inbox.create.publicLabel" : "receive.done.dropLabel")} url={dropLink} />
          {isInbox && inboxFp && <p className="hint">{t("inbox.owner.fingerprintLabel", { fp: inboxFp })}</p>}
          <QRCode url={dropLink} />

          <hr className="divider" />

          <div className="warning">
            <strong>{t(isInbox ? "inbox.create.ownerWarning" : "receive.done.warning")}</strong>
          </div>
          <LinkBox
            label={t(isInbox ? "inbox.create.ownerLabel" : "receive.done.ownerLabel")}
            url={ownerLink}
            warning={t(isInbox ? "inbox.create.ownerLinkWarning" : "receive.done.ownerLinkWarning")}
          />
          {isInbox && (
            <a href={ownerLink} className="btn btn-secondary">{t("inbox.create.openOwnerBtn")}</a>
          )}

          <hr className="divider" />
          <MultiLineText text={t(isInbox ? "inbox.create.safety" : "receive.done.safety")} className="safety-label" />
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

        <div role="tablist" aria-label={t("inbox.create.modeAria")} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
          <button
            role="tab"
            aria-selected={mode === "temporary"}
            className={`btn ${mode === "temporary" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => { setMode("temporary"); setErrorMsg(""); setTurnstileToken(null); setStep("idle"); }}
          >
            {t("inbox.create.tabTemporary")}
          </button>
          <button
            role="tab"
            aria-selected={mode === "inbox"}
            className={`btn ${mode === "inbox" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => { setMode("inbox"); setErrorMsg(""); setTurnstileToken(null); setStep("idle"); }}
          >
            {t("inbox.create.tabPersonal")}
          </button>
        </div>

        <div>
          <h1 className="title">{t(mode === "inbox" ? "inbox.create.title" : "receive.title")}</h1>
          <p className="subtitle">{t(mode === "inbox" ? "inbox.create.subtitle" : "receive.subtitle")}</p>
        </div>
        <InstallHint />

        {mode === "temporary" ? (
          <ExpirySelector mode="receive" value={expiry} onChange={setExpiry} />
        ) : (
          <div className="stack-sm">
            <div className="note-box stack-sm">
              <p className="hint">{t("inbox.create.step1")}</p>
              <p className="hint">{t("inbox.create.step2")}</p>
              <p className="hint">{t("inbox.create.step3")}</p>
            </div>
            <div className="stack-sm">
              <label className="label" htmlFor="inbox-display-name">{t("inbox.create.nameLabel")}</label>
              <input
                id="inbox-display-name"
                className="input"
                type="text"
                maxLength={INBOX_DISPLAY_NAME_MAX_CHARS}
                placeholder={t("inbox.create.namePlaceholder")}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={step === "creating"}
              />
            </div>
            <label className="label" style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={requirePin}
                onChange={(e) => {
                  setRequirePin(e.target.checked);
                  if (!e.target.checked) setUploadPin("");
                }}
                disabled={step === "creating"}
              />
              <span>{t("inbox.create.requirePinLabel")}</span>
            </label>
            {requirePin && (
              <div className="stack-sm">
                <label className="label" htmlFor="inbox-create-pin">{t("inbox.create.pinLabel")}</label>
                <input
                  id="inbox-create-pin"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  maxLength={INBOX_PIN_MAX_CHARS}
                  placeholder={t("inbox.create.pinPlaceholder")}
                  value={uploadPin}
                  onChange={(e) => setUploadPin(e.target.value)}
                  disabled={step === "creating"}
                />
                {invalidInboxPin && (
                  <p className="hint" role="alert" style={{ color: "var(--de-error)" }}>
                    {t("inbox.create.errorPinRequired", { min: INBOX_PIN_MIN_CHARS, max: INBOX_PIN_MAX_CHARS })}
                  </p>
                )}
              </div>
            )}
            <p className="hint">{t("inbox.create.limitsNote")}</p>
          </div>
        )}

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
              disabled={(turnstileEnabled && !turnstileToken) || (mode === "inbox" && !displayName.trim()) || invalidInboxPin}
              onClick={() => void (mode === "inbox" ? handleCreateInbox() : handleCreate())}
            >
              {t(mode === "inbox" ? "inbox.create.createBtn" : "receive.createBtn")}
            </button>
          </>
        )}

        <p className="safety-label">{t(mode === "inbox" ? "inbox.create.safety" : "receive.safety")}</p>
      </div>
    </div>
  );
}
