import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

const AASA_PATH = resolve(__dirname, "../public/.well-known/apple-app-site-association");
const APP_ID = "YFHC723QN9.io.sealdrop.app";

describe("apple-app-site-association", () => {
  let aasa: Record<string, unknown>;

  it("file exists and is valid JSON", () => {
    const raw = readFileSync(AASA_PATH, "utf-8");
    aasa = JSON.parse(raw);
    expect(aasa).toBeDefined();
  });

  it("contains applinks section with at least one detail entry", () => {
    const applinks = aasa.applinks as { details: unknown[] };
    expect(Array.isArray(applinks?.details)).toBe(true);
    expect(applinks.details.length).toBeGreaterThan(0);
  });

  it(`lists the correct app ID ${APP_ID}`, () => {
    const applinks = aasa.applinks as { details: Array<{ appIDs: string[] }> };
    const allIds = applinks.details.flatMap((d) => d.appIDs ?? []);
    expect(allIds).toContain(APP_ID);
  });

  it("includes /s/* component for send file links", () => {
    const applinks = aasa.applinks as { details: Array<{ components: Array<{ "/": string }> }> };
    const allPaths = applinks.details.flatMap((d) => (d.components ?? []).map((c) => c["/"]));
    expect(allPaths).toContain("/s/*");
  });

  it("includes /r/* component for receive drop links", () => {
    const applinks = aasa.applinks as { details: Array<{ components: Array<{ "/": string }> }> };
    const allPaths = applinks.details.flatMap((d) => (d.components ?? []).map((c) => c["/"]));
    expect(allPaths).toContain("/r/*");
  });

  it("includes /to/* component for personal sealed inbox links", () => {
    const applinks = aasa.applinks as { details: Array<{ components: Array<{ "/": string }> }> };
    const allPaths = applinks.details.flatMap((d) => (d.components ?? []).map((c) => c["/"]));
    expect(allPaths).toContain("/to/*");
  });

  it("includes /pair/* component for two-way device pairing links", () => {
    const applinks = aasa.applinks as { details: Array<{ components: Array<{ "/": string }> }> };
    const allPaths = applinks.details.flatMap((d) => (d.components ?? []).map((c) => c["/"]));
    expect(allPaths).toContain("/pair/*");
  });

  it("does not claim landing or CLI paths", () => {
    const applinks = aasa.applinks as { details: Array<{ components: Array<{ "/": string }> }> };
    const allPaths = applinks.details.flatMap((d) => (d.components ?? []).map((c) => c["/"]));
    expect(allPaths).not.toContain("/*");
    expect(allPaths).not.toContain("/cli/*");
  });
});
