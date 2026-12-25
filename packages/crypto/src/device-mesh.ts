import { fromBase64Url, toBase64Url } from "./encoding.js";
import { computePublicKeyFingerprint } from "./fragments.js";
import { generateFileKey } from "./symmetric.js";
import { KEY_EXCHANGE_XWING_V1, unwrapFileKeyV2, wrapFileKeyV2 } from "./xwing.js";

// ─── Constants (shared wire protocol contract) ───────────────────────────────

export const LAN_SERVICE_TYPE = "_sealdrop._tcp." as const;
export const LAN_BEACON_BUCKET_SECONDS = 300;
export const LAN_CHUNK_SIZE_BYTES = 49152;
export const PAIR_KEY_BYTES = 32;
const IV_BYTES = 12;

const PAIR_AAD_OFFER = "sealdrop-pair-a-v1";
const PAIR_AAD_REPLY = "sealdrop-pair-b-v1";
const P2P_KNOCK_AAD_PREFIX = "sealdrop-p2p-knock-v1:";
const LAN_SALT_PREFIX = "sealdrop-lan-v1:";
const LAN_DATA_INFO = "sealdrop-lan-data-v1";
const LAN_MANIFEST_AAD_PREFIX = "sealdrop-lan-manifest-v1:";

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const LAN_TAG_PATTERN = /^[0-9a-f]{16}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function isCanonicalBase64UrlBytes(value: string, byteLength: number): boolean {
  const expectedLength = Math.ceil((byteLength * 4) / 3);
  if (value.length !== expectedLength || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const remainder = byteLength % 3;
  if (remainder === 0) return true;
  const last = BASE64URL_ALPHABET.indexOf(value[value.length - 1]!);
  return remainder === 1 ? (last & 0x0f) === 0 : (last & 0x03) === 0;
}

function decodeBase64UrlBytes(value: string, label: string, expectedBytes?: number): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`invalid ${label}: must be base64url`);
  }
  if (expectedBytes !== undefined && !isCanonicalBase64UrlBytes(value, expectedBytes)) {
    throw new Error(`invalid ${label}: expected canonical ${expectedBytes} bytes`);
  }
  return new Uint8Array(fromBase64Url(value)) as Uint8Array<ArrayBuffer>;
}

function bytesToHexLower(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function importAesGcmKey(rawKey: Uint8Array<ArrayBuffer>, extractable = false): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "AES-GCM", length: 256 },
    extractable,
    ["encrypt", "decrypt"],
  );
}

// ─── 1. Rotating Private LAN Beacon (`sealdrop-lan-v1`) ───────────────────────

/**
 * Computes the 16-char lowercase hex rotating beacon tag for a given
 * fingerprint and 5-minute time bucket:
 *   hexLower(HMAC-SHA256(key = UTF8(fingerprint), msg = UTF8("sealdrop-lan-v1:" + bucket))[0..<8])
 */
export async function computeLanBeaconTag(fingerprint: string, bucket: number): Promise<string> {
  if (!fingerprint) throw new Error("fingerprint is required");
  if (!Number.isInteger(bucket) || bucket < 0) throw new Error("bucket must be a non-negative integer");

  const keyBytes = textEncoder.encode(fingerprint) as Uint8Array<ArrayBuffer>;
  const msgBytes = textEncoder.encode(`sealdrop-lan-v1:${bucket}`) as Uint8Array<ArrayBuffer>;
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, msgBytes));
  return bytesToHexLower(signature.subarray(0, 8));
}

/**
 * Returns the 3 rotating beacon tags matching `[bucket - 1, bucket, bucket + 1]`
 * for the given unix epoch time in seconds (defaults to current time).
 */
export async function matchingLanBeaconTags(
  fingerprint: string,
  unixEpochSeconds = Math.floor(Date.now() / 1000),
): Promise<string[]> {
  const bucket = Math.floor(unixEpochSeconds / LAN_BEACON_BUCKET_SECONDS);
  const buckets = [bucket - 1, bucket, bucket + 1].filter((b) => b >= 0);
  return Promise.all(buckets.map((b) => computeLanBeaconTag(fingerprint, b)));
}

/** Formats a 16-char lowercase hex beacon tag as the mDNS instance name `"sd-" + tag`. */
export function formatLanServiceName(tag: string): string {
  if (!LAN_TAG_PATTERN.test(tag)) {
    throw new Error("invalid LAN beacon tag: expected 16 lowercase hex chars");
  }
  return `sd-${tag}`;
}

// ─── 2. Two-Way Device Pairing (`sealdrop-pair-{a,b}-v1`) ─────────────────────

export type PairRole = "a" | "b";

export interface PairDeviceInfo {
  inboxId: string;
  displayName: string;
  publicKey: string;
  fingerprint: string;
  origin: string;
  requiresPin: boolean;
}

export interface EncryptedPairPayload {
  ciphertext: string;
  iv: string;
}

function pairAad(role: PairRole): Uint8Array<ArrayBuffer> {
  return textEncoder.encode(role === "a" ? PAIR_AAD_OFFER : PAIR_AAD_REPLY) as Uint8Array<ArrayBuffer>;
}

function validatePairDeviceInfo(value: unknown): PairDeviceInfo {
  if (!value || typeof value !== "object") throw new Error("invalid pair device info");
  const v = value as Record<string, unknown>;
  if (
    typeof v["inboxId"] !== "string" || !v["inboxId"] ||
    typeof v["displayName"] !== "string" || !v["displayName"] ||
    typeof v["publicKey"] !== "string" || !v["publicKey"] ||
    typeof v["fingerprint"] !== "string" || !v["fingerprint"] ||
    typeof v["origin"] !== "string" || !v["origin"] ||
    typeof v["requiresPin"] !== "boolean"
  ) {
    throw new Error("invalid pair device info fields");
  }
  return {
    inboxId: v["inboxId"],
    displayName: v["displayName"],
    publicKey: v["publicKey"],
    fingerprint: v["fingerprint"],
    origin: v["origin"],
    requiresPin: v["requiresPin"],
  };
}

export function generatePairKey(): string {
  const raw = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(PAIR_KEY_BYTES)));
  return toBase64Url(raw.buffer as ArrayBuffer);
}

export async function encryptPairPayload(
  info: PairDeviceInfo,
  pairKeyBase64Url: string,
  role: PairRole,
): Promise<EncryptedPairPayload> {
  const keyBytes = decodeBase64UrlBytes(pairKeyBase64Url, "pair key", PAIR_KEY_BYTES);
  const key = await importAesGcmKey(keyBytes);
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_BYTES)));
  const plaintext = textEncoder.encode(JSON.stringify(info)) as Uint8Array<ArrayBuffer>;
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: pairAad(role) },
    key,
    plaintext,
  );
  return {
    ciphertext: toBase64Url(ciphertext),
    iv: toBase64Url(iv.buffer as ArrayBuffer),
  };
}

/**
 * Decrypts a pairing offer (`role = "a"`) or reply (`role = "b"`) and verifies
 * that `SHA256(base64urlDecode(info.publicKey)) == info.fingerprint`.
 */
export async function decryptPairPayload(
  ciphertextBase64Url: string,
  ivBase64Url: string,
  pairKeyBase64Url: string,
  role: PairRole,
): Promise<PairDeviceInfo> {
  const keyBytes = decodeBase64UrlBytes(pairKeyBase64Url, "pair key", PAIR_KEY_BYTES);
  const iv = decodeBase64UrlBytes(ivBase64Url, "pair IV", IV_BYTES);
  const ciphertext = decodeBase64UrlBytes(ciphertextBase64Url, "pair ciphertext");
  const key = await importAesGcmKey(keyBytes);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: pairAad(role) },
    key,
    ciphertext,
  );
  const info = validatePairDeviceInfo(JSON.parse(textDecoder.decode(plaintext)));
  const computedFingerprint = await computePublicKeyFingerprint(info.publicKey);
  if (!constantTimeStringEqual(computedFingerprint, info.fingerprint)) {
    throw new Error("pair device fingerprint mismatch");
  }
  return info;
}

export function buildPairLink(
  pairId: string,
  pairKeyBase64Url: string,
  explicitOrigin?: string,
): string {
  if (!pairId) throw new Error("pairId is required");
  if (!isCanonicalBase64UrlBytes(pairKeyBase64Url, PAIR_KEY_BYTES)) {
    throw new Error("invalid pair key: expected canonical 32-byte base64url");
  }
  const rawOrigin = explicitOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const origin = rawOrigin.replace(/\/+$/, "");
  return `${origin}/pair/${pairId}#k=${pairKeyBase64Url}`;
}

export function parsePairFragment(hash: string): string | null {
  const match = /[#&]k=([^&]+)/.exec(hash);
  const candidate = match?.[1] ?? null;
  if (!candidate || !isCanonicalBase64UrlBytes(candidate, PAIR_KEY_BYTES)) return null;
  return candidate;
}

// ─── 3. Zero-Knowledge P2P Knock (`sealdrop-p2p-knock-v1`) ────────────────────

export interface P2PKnockPayload {
  type: "p2p_knock_v1";
  roomId: string;
  masterKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  senderName?: string;
  note?: string;
}

export interface WrappedP2PKnock {
  keyExchange: typeof KEY_EXCHANGE_XWING_V1;
  kemCiphertext: string;
  wrappedKey: string;
  wrappedKeyIv: string;
  encryptedPayload: string;
  payloadIv: string;
}

function p2pKnockAad(inboxId: string): Uint8Array<ArrayBuffer> {
  if (!inboxId) throw new Error("inboxId is required");
  return textEncoder.encode(`${P2P_KNOCK_AAD_PREFIX}${inboxId}`) as Uint8Array<ArrayBuffer>;
}

function validateP2PKnockPayload(value: unknown): P2PKnockPayload {
  if (!value || typeof value !== "object") throw new Error("invalid p2p knock payload");
  const v = value as Record<string, unknown>;
  if (
    v["type"] !== "p2p_knock_v1" ||
    typeof v["roomId"] !== "string" || !v["roomId"] ||
    typeof v["masterKey"] !== "string" || !v["masterKey"] ||
    typeof v["filename"] !== "string" || !v["filename"] ||
    typeof v["mimeType"] !== "string" ||
    typeof v["sizeBytes"] !== "number" || !Number.isFinite(v["sizeBytes"]) || v["sizeBytes"] < 0
  ) {
    throw new Error("invalid p2p knock payload fields");
  }
  if (v["senderName"] !== undefined && typeof v["senderName"] !== "string") {
    throw new Error("invalid p2p knock senderName");
  }
  if (v["note"] !== undefined && typeof v["note"] !== "string") {
    throw new Error("invalid p2p knock note");
  }
  return {
    type: "p2p_knock_v1",
    roomId: v["roomId"],
    masterKey: v["masterKey"],
    filename: v["filename"],
    mimeType: v["mimeType"],
    sizeBytes: v["sizeBytes"],
    ...(v["senderName"] !== undefined ? { senderName: v["senderName"] } : {}),
    ...(v["note"] !== undefined ? { note: v["note"] } : {}),
  };
}

export async function wrapP2PKnock(
  payload: P2PKnockPayload,
  targetPublicKey: string,
  inboxId: string,
): Promise<WrappedP2PKnock> {
  const validPayload = validateP2PKnockPayload(payload);
  const ephemeralKey = await generateFileKey();
  const wrapped = await wrapFileKeyV2(ephemeralKey, targetPublicKey, inboxId);
  const payloadIv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_BYTES)));
  const plaintext = textEncoder.encode(JSON.stringify(validPayload)) as Uint8Array<ArrayBuffer>;
  const encryptedPayload = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: payloadIv, additionalData: p2pKnockAad(inboxId) },
    ephemeralKey,
    plaintext,
  );
  return {
    keyExchange: KEY_EXCHANGE_XWING_V1,
    kemCiphertext: wrapped.kemCiphertext,
    wrappedKey: wrapped.wrappedKey,
    wrappedKeyIv: wrapped.wrappedKeyIv,
    encryptedPayload: toBase64Url(encryptedPayload),
    payloadIv: toBase64Url(payloadIv.buffer as ArrayBuffer),
  };
}

export async function unwrapP2PKnock(
  knock: Omit<WrappedP2PKnock, "keyExchange"> & { keyExchange?: string },
  ownerPrivateKeyFragment: string,
  inboxId: string,
): Promise<P2PKnockPayload> {
  if (knock.keyExchange !== undefined && knock.keyExchange !== KEY_EXCHANGE_XWING_V1) {
    throw new Error("unsupported knock key exchange");
  }
  const ephemeralKey = await unwrapFileKeyV2(
    knock.wrappedKey,
    knock.kemCiphertext,
    knock.wrappedKeyIv,
    ownerPrivateKeyFragment,
    inboxId,
  );
  const payloadIv = decodeBase64UrlBytes(knock.payloadIv, "knock payload IV", IV_BYTES);
  const encryptedPayload = decodeBase64UrlBytes(knock.encryptedPayload, "knock payload");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: payloadIv, additionalData: p2pKnockAad(inboxId) },
    ephemeralKey,
    encryptedPayload,
  );
  return validateP2PKnockPayload(JSON.parse(textDecoder.decode(plaintext)));
}

// ─── 4. Direct LAN TCP Transfer (`sealdrop-lan-tcp-v1`) ───────────────────────

export interface LanManifest {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkSizeBytes: number;
  chunkCount: number;
  baseIv: string;
  senderName?: string;
  note?: string;
}

export interface EncryptedLanManifest {
  encryptedManifest: string;
  iv: string;
}

function lanManifestAad(targetInboxId: string): Uint8Array<ArrayBuffer> {
  if (!targetInboxId) throw new Error("targetInboxId is required");
  return textEncoder.encode(`${LAN_MANIFEST_AAD_PREFIX}${targetInboxId}`) as Uint8Array<ArrayBuffer>;
}

function validateLanManifest(value: unknown): LanManifest {
  if (!value || typeof value !== "object") throw new Error("invalid LAN manifest");
  const v = value as Record<string, unknown>;
  if (
    typeof v["filename"] !== "string" || !v["filename"] ||
    typeof v["mimeType"] !== "string" ||
    typeof v["sizeBytes"] !== "number" || !Number.isFinite(v["sizeBytes"]) || v["sizeBytes"] < 0 ||
    typeof v["chunkSizeBytes"] !== "number" || !Number.isInteger(v["chunkSizeBytes"]) || v["chunkSizeBytes"] <= 0 ||
    typeof v["chunkCount"] !== "number" || !Number.isInteger(v["chunkCount"]) || v["chunkCount"] < 0 ||
    typeof v["baseIv"] !== "string" || !v["baseIv"]
  ) {
    throw new Error("invalid LAN manifest fields");
  }
  if (v["senderName"] !== undefined && typeof v["senderName"] !== "string") {
    throw new Error("invalid LAN manifest senderName");
  }
  if (v["note"] !== undefined && typeof v["note"] !== "string") {
    throw new Error("invalid LAN manifest note");
  }
  return {
    filename: v["filename"],
    mimeType: v["mimeType"],
    sizeBytes: v["sizeBytes"],
    chunkSizeBytes: v["chunkSizeBytes"],
    chunkCount: v["chunkCount"],
    baseIv: v["baseIv"],
    ...(v["senderName"] !== undefined ? { senderName: v["senderName"] } : {}),
    ...(v["note"] !== undefined ? { note: v["note"] } : {}),
  };
}

/**
 * Derives the 32-byte AES-256-GCM data key for Direct LAN TCP transfer:
 *   HKDF-SHA256(ikm = sessionKey, salt = UTF8("sealdrop-lan-v1:" + targetInboxId), info = UTF8("sealdrop-lan-data-v1"), len = 32)
 */
export async function deriveLanDataKey(
  sessionKey: Uint8Array | ArrayBuffer,
  targetInboxId: string,
): Promise<CryptoKey> {
  if (!targetInboxId) throw new Error("targetInboxId is required");
  const rawBytes = sessionKey instanceof Uint8Array
    ? new Uint8Array(sessionKey) as Uint8Array<ArrayBuffer>
    : new Uint8Array(sessionKey.slice(0)) as Uint8Array<ArrayBuffer>;
  const hkdfKey = await crypto.subtle.importKey("raw", rawBytes, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: textEncoder.encode(`${LAN_SALT_PREFIX}${targetInboxId}`) as Uint8Array<ArrayBuffer>,
      info: textEncoder.encode(LAN_DATA_INFO) as Uint8Array<ArrayBuffer>,
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function encryptLanManifest(
  manifest: LanManifest,
  dataKey: CryptoKey,
  targetInboxId: string,
): Promise<EncryptedLanManifest> {
  const validManifest = validateLanManifest(manifest);
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_BYTES)));
  const plaintext = textEncoder.encode(JSON.stringify(validManifest)) as Uint8Array<ArrayBuffer>;
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: lanManifestAad(targetInboxId) },
    dataKey,
    plaintext,
  );
  return {
    encryptedManifest: toBase64Url(encrypted),
    iv: toBase64Url(iv.buffer as ArrayBuffer),
  };
}

export async function decryptLanManifest(
  encryptedManifestBase64Url: string,
  ivBase64Url: string,
  dataKey: CryptoKey,
  targetInboxId: string,
): Promise<LanManifest> {
  const iv = decodeBase64UrlBytes(ivBase64Url, "LAN manifest IV", IV_BYTES);
  const ciphertext = decodeBase64UrlBytes(encryptedManifestBase64Url, "LAN manifest ciphertext");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: lanManifestAad(targetInboxId) },
    dataKey,
    ciphertext,
  );
  return validateLanManifest(JSON.parse(textDecoder.decode(plaintext)));
}
