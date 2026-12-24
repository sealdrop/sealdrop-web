import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

const ASSETLINKS_PATH = resolve(__dirname, "../public/.well-known/assetlinks.json");
const PACKAGE_NAME = "io.sealdrop.app";
const SHA256_PATTERN = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

interface AssetLinkEntry {
  relation?: string[];
  target?: {
    namespace?: string;
    package_name?: string;
    sha256_cert_fingerprints?: string[];
  };
}

describe("assetlinks.json", () => {
  const entries = JSON.parse(readFileSync(ASSETLINKS_PATH, "utf-8")) as AssetLinkEntry[];

  it("is a non-empty JSON array", () => {
    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toBeGreaterThan(0);
  });

  it("delegates handle_all_urls to io.sealdrop.app", () => {
    const match = entries.find(
      (entry) =>
        entry.target?.namespace === "android_app" &&
        entry.target?.package_name === PACKAGE_NAME,
    );
    expect(match).toBeDefined();
    expect(match?.relation).toContain("delegate_permission/common.handle_all_urls");
  });

  it("contains valid SHA-256 certificate fingerprints", () => {
    const fingerprints = entries.flatMap((e) => e.target?.sha256_cert_fingerprints ?? []);
    expect(fingerprints.length).toBeGreaterThan(0);
    for (const fp of fingerprints) {
      expect(fp).toMatch(SHA256_PATTERN);
    }
  });
});
