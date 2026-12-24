import { readFileSync } from "fs";
import { pathToFileURL } from "url";
import { describe, expect, it } from "vitest";
import { resolve } from "path";

const workerUrl = pathToFileURL(resolve(__dirname, "../public/_worker.js")).href;

async function loadWorker() {
  return (await import(workerUrl)).default as {
    fetch(request: Request, env: { ASSETS: { fetch(request: Request): Response } }): Response | Promise<Response>;
  };
}

function assetsResponse() {
  return new Response("<html><body>app</body></html>", {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function jsonAssetResponse() {
  return new Response('{"ok":true}', {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

describe("Markdown content negotiation", () => {
  it("returns markdown for public pages when text/markdown is accepted", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/security", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });

    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("Vary")).toBe("Accept");
    expect(Number(response.headers.get("X-Markdown-Tokens"))).toBeGreaterThan(0);
    const body = await response.text();
    expect(body).toContain("# Security Model");
    expect(body).toContain("600,000");
    expect(body).toContain("verify-build-manifest.mjs");
  });

  it("returns markdown for /support, /privacy, and /terms with iOS App Store disclosures", async () => {
    const worker = await loadWorker();

    const supportRes = await worker.fetch(new Request("https://sealdrop.io/support", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });
    expect(supportRes.status).toBe(200);
    expect(supportRes.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const supportBody = await supportRes.text();
    expect(supportBody).toContain("# SealDrop Support");
    expect(supportBody).toContain("support@sealdrop.io");

    const privacyRes = await worker.fetch(new Request("https://sealdrop.io/privacy", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });
    const privacyBody = await privacyRes.text();
    expect(privacyBody).toContain("## SealDrop iOS, iPadOS & macOS apps");
    expect(privacyBody).toContain("29561655");
    expect(privacyBody).toContain("support@sealdrop.io");
    expect(privacyBody).toContain("PrivacyInfo.xcprivacy");

    const termsRes = await worker.fetch(new Request("https://sealdrop.io/terms", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });
    const termsBody = await termsRes.text();
    expect(termsBody).toContain("29561655");
    expect(termsBody).toContain("## SealDrop Plus subscriptions, Lifetime, and Tip Jar");
    expect(termsBody).toContain("## Apple App Store terms");
    expect(termsBody).toContain("Apple Inc.");

    const appsRes = await worker.fetch(new Request("https://sealdrop.io/apps", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });
    expect(appsRes.status).toBe(200);
    expect(appsRes.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const appsBody = await appsRes.text();
    expect(appsBody).toContain("iOS");
    expect(appsBody).toContain("macOS");
    expect(appsBody).toContain("Android");
    expect(appsBody).toContain("SealDrop Plus");

    const compareRes = await worker.fetch(new Request("https://sealdrop.io/compare", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });
    expect(compareRes.status).toBe(200);
    expect(compareRes.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const compareBody = await compareRes.text();
    expect(compareBody).toContain("# SealDrop vs. Alternatives");
    expect(compareBody).toContain("Wormhole");
    expect(compareBody).toContain("SwissTransfer");
    expect(compareBody).toContain("X-Wing");
  });

  it("keeps HTML as the browser default", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/security", {
      headers: { Accept: "text/html,application/xhtml+xml" },
    }), { ASSETS: { fetch: assetsResponse } });

    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toContain("<html>");
  });

  it("does not negotiate markdown for unlisted app routes", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/s/file-id", {
      headers: { Accept: "text/markdown" },
    }), { ASSETS: { fetch: assetsResponse } });

    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
  });

  it("returns real 404s for unknown machine discovery paths", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/.well-known/missing.json"), {
      ASSETS: { fetch: assetsResponse },
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("Not found\n");
  });

  it("passes through existing well-known JSON assets", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/.well-known/agents.json"), {
      ASSETS: { fetch: jsonAssetResponse },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
  });

  it("returns JSON 404 for bare API path handled by Pages", async () => {
    const worker = await loadWorker();
    const response = await worker.fetch(new Request("https://sealdrop.io/api"), {
      ASSETS: { fetch: assetsResponse },
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(await response.json()).toEqual({ error: "not found" });
  });

  it("includes all markdown-negotiated routes and well-known 404 routing in _routes.json", () => {
    const routes = JSON.parse(
      readFileSync(resolve(__dirname, "../public/_routes.json"), "utf-8"),
    ) as { include: string[]; exclude: string[] };

    for (const path of ["/", "/how-it-works", "/security", "/compare", "/privacy", "/terms", "/support", "/abuse", "/apps", "/pro", "/pricing", "/.well-known/*", "/assets/*", "/fonts/*", "/locales/*"]) {
      expect(routes.include).toContain(path);
    }
    expect(routes.exclude).not.toContain("/.well-known/*");
    for (const path of ["/assets/*", "/fonts/*", "/locales/*"]) {
      expect(routes.exclude).not.toContain(path);
    }
  });

  it("returns 404 no-store for HTML fallbacks on missing static assets while passing through real JS", async () => {
    const worker = await loadWorker();
    for (const path of ["/assets/missing.js", "/fonts/missing.woff2", "/locales/xx/translation.json"]) {
      const response = await worker.fetch(new Request(`https://sealdrop.io${path}`), {
        ASSETS: { fetch: assetsResponse },
      });
      expect(response.status, path).toBe(404);
      expect(response.headers.get("Content-Type"), path).toBe("text/plain; charset=utf-8");
      expect(response.headers.get("Cache-Control"), path).toBe("no-store, no-transform");
    }

    const okResponse = await worker.fetch(new Request("https://sealdrop.io/assets/index-abc.js"), {
      ASSETS: {
        fetch: () => new Response("export {};", {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        }),
      },
    });
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("Content-Type")).toBe("application/javascript; charset=utf-8");
  });

  it("serves markdown for /pro and /pricing", async () => {
    const worker = await loadWorker();
    for (const path of ["/pro", "/pricing"]) {
      const response = await worker.fetch(
        new Request(`https://sealdrop.io${path}`, { headers: { Accept: "text/markdown" } }),
        { ASSETS: { fetch: assetsResponse } },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
      expect(await response.text()).toContain("€12/mo");
    }
  });
});
