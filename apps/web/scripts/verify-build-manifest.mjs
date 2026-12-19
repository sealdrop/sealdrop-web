#!/usr/bin/env node
// Verify a deployed SealDrop build manifest against its published hybrid keys.
// Usage: node scripts/verify-build-manifest.mjs [https://sealdrop.io]
import { ML_DSA_65_ALG, verifyEcdsa, verifyMlDsa } from "./manifest-crypto.mjs";

const baseUrl = (process.argv[2] || "https://sealdrop.io").replace(/\/$/, "");
const allowClassical = process.argv.includes("--allow-classical");

async function get(path) {
  const res = await fetch(`${baseUrl}${path}`);
  if (!res.ok) throw new Error(`GET ${path} returned ${res.status}`);
  return res.text();
}

try {
  const manifest = JSON.parse(await get("/build-manifest.json"));
  const { signature, ...unsigned } = manifest;
  const message = JSON.stringify(unsigned);

  if (!signature?.value) throw new Error("manifest is missing signature.value");
  const ecdsaKey = await get("/build-manifest-public.pem");
  if (!verifyEcdsa(message, signature.value, ecdsaKey)) {
    throw new Error("ECDSA signature does not verify against build-manifest-public.pem");
  }
  console.log("ECDSA signature: valid");

  if (signature.pq?.value) {
    if (signature.pq.alg !== ML_DSA_65_ALG) {
      throw new Error(`unsupported post-quantum signature algorithm: ${String(signature.pq.alg)}`);
    }
    const pqKey = await get("/build-manifest-pq-public.pem");
    if (!verifyMlDsa(message, signature.pq.value, pqKey)) {
      throw new Error("ML-DSA-65 signature does not verify against build-manifest-pq-public.pem");
    }
    console.log("ML-DSA-65 signature: valid");
  } else if (allowClassical) {
    console.warn("ML-DSA-65 signature: missing (accepted because --allow-classical was passed)");
  } else {
    throw new Error("manifest is missing the required post-quantum signature.pq field");
  }

  console.log(`Verified manifest for commit ${manifest.commit} built ${manifest.built}`);
} catch (err) {
  console.error(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
