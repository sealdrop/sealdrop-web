import { describe, it, expect } from "vitest";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import {
  ML_DSA_65_ALG,
  decodePqSeed,
  keyPairFromPqSeed,
  rawPublicKeyFromSpkiPem,
  rawPublicKeyToSpkiPem,
  signEcdsa,
  signMlDsa,
  verifyEcdsa,
  verifyHybridSignatures,
  verifyMlDsa,
} from "../scripts/manifest-crypto.mjs";

function ecdsaPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

describe("hybrid release-manifest signatures", () => {
  it("round-trips a 32-byte ML-DSA-65 seed and SPKI public key", () => {
    const seed = new Uint8Array(randomBytes(32));
    const encoded = Buffer.from(seed).toString("base64");
    expect(Buffer.from(decodePqSeed(encoded))).toEqual(Buffer.from(seed));
    const { publicKey } = keyPairFromPqSeed(seed);
    const pem = rawPublicKeyToSpkiPem(publicKey);
    expect(pem).toContain("-----BEGIN PUBLIC KEY-----");
    expect(Buffer.from(rawPublicKeyFromSpkiPem(pem))).toEqual(Buffer.from(publicKey));
  });

  it("rejects malformed seeds and public keys", () => {
    expect(() => decodePqSeed("short")).toThrow();
    expect(() => rawPublicKeyToSpkiPem(new Uint8Array(10))).toThrow();
    expect(() => rawPublicKeyFromSpkiPem("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n")).toThrow();
  });

  it("signs and verifies both ECDSA and ML-DSA-65 signatures", () => {
    const ecdsa = ecdsaPair();
    const seed = new Uint8Array(randomBytes(32));
    const { publicKey } = keyPairFromPqSeed(seed);
    const pqPublicKeyPem = rawPublicKeyToSpkiPem(publicKey);
    const message = JSON.stringify({ schema: "v2", assets: [{ path: "a.js", sha256: "00" }] });

    const signature = {
      alg: "SHA256withECDSA",
      value: signEcdsa(message, ecdsa.privateKeyPem),
      pq: { alg: ML_DSA_65_ALG, value: signMlDsa(message, seed) },
    };

    expect(verifyEcdsa(message, signature.value, ecdsa.publicKeyPem)).toBe(true);
    expect(verifyMlDsa(message, signature.pq.value, pqPublicKeyPem)).toBe(true);
    expect(verifyHybridSignatures(message, signature, ecdsa.publicKeyPem, pqPublicKeyPem)).toEqual({
      ecdsa: true,
      pq: true,
      valid: true,
    });
  });

  it("fails closed when the message is tampered or either key is wrong", () => {
    const ecdsa = ecdsaPair();
    const otherEcdsa = ecdsaPair();
    const seed = new Uint8Array(randomBytes(32));
    const { publicKey } = keyPairFromPqSeed(seed);
    const pqPublicKeyPem = rawPublicKeyToSpkiPem(publicKey);
    const message = "original payload";
    const signature = {
      value: signEcdsa(message, ecdsa.privateKeyPem),
      pq: { value: signMlDsa(message, seed) },
    };

    expect(verifyEcdsa("tampered payload", signature.value, ecdsa.publicKeyPem)).toBe(false);
    expect(verifyMlDsa("tampered payload", signature.pq.value, pqPublicKeyPem)).toBe(false);
    expect(verifyEcdsa(message, signature.value, otherEcdsa.publicKeyPem)).toBe(false);

    const wrongSeed = new Uint8Array(randomBytes(32));
    const wrongPqPem = rawPublicKeyToSpkiPem(keyPairFromPqSeed(wrongSeed).publicKey);
    expect(verifyMlDsa(message, signature.pq.value, wrongPqPem)).toBe(false);
    expect(verifyHybridSignatures(message, signature, ecdsa.publicKeyPem, wrongPqPem).valid).toBe(false);
    expect(verifyHybridSignatures(message, { value: signature.value }, ecdsa.publicKeyPem, pqPublicKeyPem).valid).toBe(false);
  });
});
