import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildPairLink,
  computeLanBeaconTag,
  decryptLanManifest,
  decryptPairPayload,
  deriveLanDataKey,
  encryptLanManifest,
  encryptPairPayload,
  formatLanServiceName,
  generatePairKey,
  LAN_BEACON_BUCKET_SECONDS,
  LAN_CHUNK_SIZE_BYTES,
  LAN_SERVICE_TYPE,
  matchingLanBeaconTags,
  parsePairFragment,
  unwrapP2PKnock,
  wrapP2PKnock,
  type LanManifest,
  type P2PKnockPayload,
  type PairDeviceInfo,
} from "./device-mesh.js";
import { computePublicKeyFingerprint } from "./fragments.js";
import { generateOwnerKeyPairV2 } from "./xwing.js";

describe("device-mesh wire protocol", () => {
  it("computes deterministic rotating private LAN beacon tag", async () => {
    const fingerprint = "test_fingerprint_0123456789abcdef0123456789a";
    const bucket = 5790000;
    const expected = createHmac("sha256", Buffer.from(fingerprint, "utf8"))
      .update(Buffer.from(`sealdrop-lan-v1:${bucket}`, "utf8"))
      .digest()
      .subarray(0, 8)
      .toString("hex");

    const tag = await computeLanBeaconTag(fingerprint, bucket);
    expect(tag).toBe(expected);
    expect(tag).toMatch(/^[0-9a-f]{16}$/);
    expect(LAN_SERVICE_TYPE).toBe("_sealdrop._tcp.");
    expect(LAN_BEACON_BUCKET_SECONDS).toBe(300);
    expect(formatLanServiceName(tag)).toBe(`sd-${tag}`);
    expect(formatLanServiceName(tag)).toHaveLength(19);
    expect(() => formatLanServiceName("INVALID")).toThrow();
  });

  it("matches adjacent LAN beacon buckets [bucket - 1, bucket, bucket + 1]", async () => {
    const fingerprint = "test_fingerprint_0123456789abcdef0123456789a";
    const bucket = 5790000;
    const epochSeconds = bucket * 300 + 123;
    const tags = await matchingLanBeaconTags(fingerprint, epochSeconds);
    expect(tags).toEqual([
      await computeLanBeaconTag(fingerprint, bucket - 1),
      await computeLanBeaconTag(fingerprint, bucket),
      await computeLanBeaconTag(fingerprint, bucket + 1),
    ]);
  });

  it("encrypts, decrypts, builds/parses links, and checks fingerprint & AAD for two-way pairing", async () => {
    const kpA = await generateOwnerKeyPairV2();
    const fpA = await computePublicKeyFingerprint(kpA.publicKey);
    const pairKey = generatePairKey();
    expect(pairKey).toHaveLength(43);

    const infoA: PairDeviceInfo = {
      inboxId: "a".repeat(32),
      displayName: "MacBook Pro",
      publicKey: kpA.publicKey,
      fingerprint: fpA,
      origin: "https://sealdrop.io",
      requiresPin: false,
    };

    const offer = await encryptPairPayload(infoA, pairKey, "a");
    const decryptedA = await decryptPairPayload(offer.ciphertext, offer.iv, pairKey, "a");
    expect(decryptedA).toEqual(infoA);

    // Wrong role (AAD mismatch) must fail
    await expect(decryptPairPayload(offer.ciphertext, offer.iv, pairKey, "b")).rejects.toThrow();

    // Tampered fingerprint must fail closed
    const badOffer = await encryptPairPayload({ ...infoA, fingerprint: "A".repeat(43) }, pairKey, "a");
    await expect(decryptPairPayload(badOffer.ciphertext, badOffer.iv, pairKey, "a")).rejects.toThrow(/fingerprint mismatch/);

    // Reply round-trip with role "b"
    const reply = await encryptPairPayload(infoA, pairKey, "b");
    expect(await decryptPairPayload(reply.ciphertext, reply.iv, pairKey, "b")).toEqual(infoA);

    const link = buildPairLink("f".repeat(32), pairKey, "https://sealdrop.io/");
    expect(link).toBe(`https://sealdrop.io/pair/${"f".repeat(32)}#k=${pairKey}`);
    expect(parsePairFragment(`#k=${pairKey}`)).toBe(pairKey);
    expect(parsePairFragment("#k=invalid")).toBeNull();
  });

  it("wraps and unwraps zero-knowledge P2P knocks with X-Wing and inbox-scoped AAD", async () => {
    const kp = await generateOwnerKeyPairV2();
    const inboxId = "c".repeat(32);
    const payload: P2PKnockPayload = {
      type: "p2p_knock_v1",
      roomId: "d".repeat(32),
      masterKey: "e".repeat(43),
      filename: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 424242,
      senderName: "Alex",
      note: "Quick beam",
    };

    const wrapped = await wrapP2PKnock(payload, kp.publicKey, inboxId);
    expect(wrapped.keyExchange).toBe("xwing-v1");

    const unwrapped = await unwrapP2PKnock(wrapped, kp.privateKeyFragment, inboxId);
    expect(unwrapped).toEqual(payload);

    // Wrong inboxId (AAD mismatch) must fail
    await expect(unwrapP2PKnock(wrapped, kp.privateKeyFragment, "0".repeat(32))).rejects.toThrow();

    // Wrong owner key must fail
    const otherKp = await generateOwnerKeyPairV2();
    await expect(unwrapP2PKnock(wrapped, otherKp.privateKeyFragment, inboxId)).rejects.toThrow();
  });

  it("derives LAN data key via HKDF-SHA256 and round-trips encrypted manifest", async () => {
    const inboxId = "1".repeat(32);
    const sessionKey = crypto.getRandomValues(new Uint8Array(32));
    const dataKey = await deriveLanDataKey(sessionKey, inboxId);
    const rawKey = new Uint8Array(await crypto.subtle.exportKey("raw", dataKey));
    expect(rawKey).toHaveLength(32);

    // Different inboxId yields a distinct key
    const otherKey = await deriveLanDataKey(sessionKey, "2".repeat(32));
    const rawOther = new Uint8Array(await crypto.subtle.exportKey("raw", otherKey));
    expect(Buffer.from(rawKey).equals(Buffer.from(rawOther))).toBe(false);

    const manifest: LanManifest = {
      filename: "archive.tar.gz",
      mimeType: "application/gzip",
      sizeBytes: 100000,
      chunkSizeBytes: LAN_CHUNK_SIZE_BYTES,
      chunkCount: 3,
      baseIv: "AAAAAAAAAAAAAAAA",
      senderName: "Voyo",
      note: "Over LAN",
    };

    const encrypted = await encryptLanManifest(manifest, dataKey, inboxId);
    expect(await decryptLanManifest(encrypted.encryptedManifest, encrypted.iv, dataKey, inboxId)).toEqual(manifest);
    await expect(decryptLanManifest(encrypted.encryptedManifest, encrypted.iv, dataKey, "2".repeat(32))).rejects.toThrow();
  });
});
