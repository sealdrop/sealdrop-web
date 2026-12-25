import { expect, test } from "@playwright/test";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";

const subtle = webcrypto.subtle;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function sha256Base64Url(bytes: Uint8Array): string {
  return toBase64Url(createHash("sha256").update(bytes).digest());
}

async function encryptPairOffer(info: {
  inboxId: string;
  displayName: string;
  publicKey: string;
  fingerprint: string;
  origin: string;
  requiresPin: boolean;
}, pairKeyBytes: Uint8Array) {
  const key = await subtle.importKey("raw", pairKeyBytes, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: Buffer.from("sealdrop-pair-a-v1", "utf8") },
    key,
    Buffer.from(JSON.stringify(info), "utf8"),
  );
  return { ciphertext: toBase64Url(new Uint8Array(ct)), iv: toBase64Url(iv) };
}

async function wrapKnockPayload(
  payload: {
    type: "p2p_knock_v1";
    roomId: string;
    masterKey: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    senderName?: string;
    note?: string;
  },
  targetPublicKeyBytes: Uint8Array,
  inboxId: string,
) {
  const ephemeralRaw = randomBytes(32);
  const ephemeralKey = await subtle.importKey("raw", ephemeralRaw, { name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(targetPublicKeyBytes);
  const hkdfKey = await subtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveKey"]);
  const wrappingKey = await subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: Buffer.from("sealdrop-file-key-xwing-v1", "utf8"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const wrappedKeyIv = randomBytes(12);
  const wrappedKey = await subtle.encrypt(
    { name: "AES-GCM", iv: wrappedKeyIv, additionalData: Buffer.from(`sealdrop-file-wrap-xwing-v1:${inboxId}`, "utf8") },
    wrappingKey,
    ephemeralRaw,
  );
  const payloadIv = randomBytes(12);
  const encryptedPayload = await subtle.encrypt(
    { name: "AES-GCM", iv: payloadIv, additionalData: Buffer.from(`sealdrop-p2p-knock-v1:${inboxId}`, "utf8") },
    ephemeralKey,
    Buffer.from(JSON.stringify(payload), "utf8"),
  );
  return {
    key_exchange: "xwing-v1" as const,
    kem_ciphertext: toBase64Url(cipherText),
    wrapped_key: toBase64Url(new Uint8Array(wrappedKey)),
    wrapped_key_iv: toBase64Url(wrappedKeyIv),
    encrypted_payload: toBase64Url(new Uint8Array(encryptedPayload)),
    payload_iv: toBase64Url(payloadIv),
  };
}

test("pair page decrypts offer, shows verified fingerprint, deep-link, and 1-tap fallback link", async ({ page }) => {
  const pairId = "1".repeat(32);
  const inboxId = "2".repeat(32);
  const { publicKey } = ml_kem768_x25519.keygen();
  const fp = sha256Base64Url(publicKey);
  const pairKeyBytes = randomBytes(32);
  const pairKey = toBase64Url(pairKeyBytes);

  const offer = await encryptPairOffer(
    {
      inboxId,
      displayName: "Voyo iPhone",
      publicKey: toBase64Url(publicKey),
      fingerprint: fp,
      origin: "https://sealdrop.io",
      requiresPin: false,
    },
    pairKeyBytes,
  );

  await page.route(`**/api/inbox/pair/${pairId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        pair_id: pairId,
        encrypted_offer: offer.ciphertext,
        offer_iv: offer.iv,
        expires_at: new Date(Date.now() + 300_000).toISOString(),
      }),
    });
  });

  await page.goto(`/pair/${pairId}#k=${pairKey}`);
  await expect(page.getByText("Verified device offer")).toBeVisible();
  await expect(page.getByText("Voyo iPhone")).toBeVisible();
  await expect(page.getByText(fp.slice(0, 8))).toBeVisible();

  await expect(page.getByRole("link", { name: "Open in SealDrop" })).toHaveAttribute(
    "href",
    `sealdrop://pair/${pairId}#k=${pairKey}`,
  );
  await expect(page.getByRole("link", { name: "Send a file via browser instead" })).toHaveAttribute(
    "href",
    `/to/${inboxId}#fp=${fp}`,
  );
});

test("pair page shows error states for expired or incomplete pair links", async ({ page }) => {
  const expiredPairId = "3".repeat(32);
  const validPairKey = toBase64Url(randomBytes(32));

  await page.route(`**/api/inbox/pair/${expiredPairId}`, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "not_found" }),
    });
  });

  await page.goto(`/pair/${expiredPairId}#k=${validPairKey}`);
  await expect(page.getByRole("alert")).toContainText("expired or was already used");

  await page.goto(`/pair/${expiredPairId}`);
  await expect(page.getByRole("alert")).toContainText("#k=");
});

test("owner page decrypts incoming P2P knock banner, dismisses one knock, and accepts another to /p/:roomId#key=...", async ({ page }) => {
  const inboxId = "4".repeat(32);
  const knockAcceptId = "5".repeat(32);
  const knockDismissId = "6".repeat(32);
  const roomId = "7".repeat(32);
  const masterKey = toBase64Url(randomBytes(32));
  const ownerToken = toBase64Url(randomBytes(32));
  const { publicKey, secretKey } = ml_kem768_x25519.keygen();
  const publicKeyB64 = toBase64Url(publicKey);
  const privateKeyFragment = `xwing-v1.${toBase64Url(secretKey)}`;

  const acceptKnock = await wrapKnockPayload(
    {
      type: "p2p_knock_v1",
      roomId,
      masterKey,
      filename: "beam-accept.zip",
      mimeType: "application/zip",
      sizeBytes: 24_576,
      senderName: "Maya",
    },
    publicKey,
    inboxId,
  );
  const dismissKnock = await wrapKnockPayload(
    {
      type: "p2p_knock_v1",
      roomId: "8".repeat(32),
      masterKey: toBase64Url(randomBytes(32)),
      filename: "beam-dismiss.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1_024,
      senderName: "Alex",
    },
    publicKey,
    inboxId,
  );

  const deletedKnockIds: string[] = [];
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 45_000).toISOString();

  await page.route(`**/api/inbox/${inboxId}/owner/files`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        inbox: {
          inbox_id: inboxId,
          display_name: "Mesh Inbox",
          tier: "free",
          key_exchange: "xwing-v1",
          public_key: publicKeyB64,
          is_paused: false,
          auto_paused_reason: null,
          requires_pin: false,
          file_count: 0,
          storage_used_bytes: 0,
          max_files: 50,
          max_storage_bytes: 5 * 1024 * 1024 * 1024,
          max_file_size_bytes: 2 * 1024 * 1024 * 1024,
          file_ttl_days: 14,
          inactivity_days: 90,
          last_owner_seen_at: nowIso,
          created_at: nowIso,
        },
        files: [],
      }),
    });
  });

  await page.route(`**/api/inbox/${inboxId}/owner/knocks`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        knocks: [
          { knock_id: knockAcceptId, ...acceptKnock, created_at: nowIso, expires_at: expiresIso },
          { knock_id: knockDismissId, ...dismissKnock, created_at: nowIso, expires_at: expiresIso },
        ],
      }),
    });
  });

  await page.route(`**/api/inbox/${inboxId}/owner/knocks/*`, async (route) => {
    if (route.request().method() === "DELETE") {
      const id = route.request().url().split("/").pop()!;
      deletedKnockIds.push(id);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    await route.abort();
  });

  await page.goto(`/to/${inboxId}/owner#sk=${privateKeyFragment}&ot=${ownerToken}`);
  await expect(page.getByText(/beam-accept\.zip/)).toBeVisible();
  await expect(page.getByText(/beam-dismiss\.pdf/)).toBeVisible();
  await expect(page.getByText(/Maya/)).toBeVisible();

  const dismissCard = page.locator(".file-card", { hasText: "beam-dismiss.pdf" });
  await dismissCard.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText(/beam-dismiss\.pdf/)).toBeHidden();
  expect(deletedKnockIds).toContain(knockDismissId);

  const acceptCard = page.locator(".file-card", { hasText: "beam-accept.zip" });
  await acceptCard.getByRole("button", { name: "Accept (P2P)" }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${roomId}#key=${masterKey}$`));
  await expect(page.getByRole("heading", { name: "Direct P2P file transfer" })).toBeVisible();
  expect(deletedKnockIds).toContain(knockAcceptId);
});
