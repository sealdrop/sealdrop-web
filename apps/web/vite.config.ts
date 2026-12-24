import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { execSync } from "child_process";
import { createHash } from "crypto";
import { ML_DSA_65_ALG, decodePqSeed, normalizePem, signEcdsa, signMlDsa } from "./scripts/manifest-crypto.mjs";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { resolve } from "path";

const buildCommit = (() => {
  try { return execSync("git rev-parse --short HEAD").toString().trim(); }
  catch { return "unknown"; }
})();
const buildTime = new Date().toISOString();

const SMART_BANNER_PLACEHOLDER = "<!-- Apple Smart App Banner injected at build time when VITE_IOS_APP_STORE_ID is set -->";

function appleSmartAppBanner(): Plugin {
  return {
    name: "sealdrop-apple-smart-app-banner",
    transformIndexHtml(html) {
      const rawId = process.env["VITE_IOS_APP_STORE_ID"]?.trim() ?? "";
      if (!/^\d{6,16}$/.test(rawId)) {
        return html;
      }
      const meta = `<meta name="apple-itunes-app" content="app-id=${rawId}" />`;
      return html.includes(SMART_BANNER_PLACEHOLDER)
        ? html.replace(SMART_BANNER_PLACEHOLDER, meta)
        : html.replace(/(<meta name="theme-color"[^>]*>)/, `$1\n    ${meta}`);
    },
  };
}

function sriAndChecksums(): Plugin {
  let outDir: string;
  return {
    name: "sealdrop-sri-checksums",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const htmlPath = resolve(outDir, "index.html");
      if (!existsSync(htmlPath)) return;

      // Inject SRI integrity attributes into index.html
      let html = readFileSync(htmlPath, "utf-8");
      const assetRe = /(src|href)="\/([^"]+\.(?:js|css))"/g;
      let m;
      while ((m = assetRe.exec(html)) !== null) {
        const [, attr, assetPath] = m;
        if (!assetPath || assetPath.includes("registerSW")) continue;
        const fullPath = resolve(outDir, assetPath);
        if (!existsSync(fullPath)) continue;
        const content = readFileSync(fullPath);
        const hash = createHash("sha384").update(content).digest("base64");
        html = html.replace(
          `${attr}="/${assetPath}"`,
          `${attr}="/${assetPath}" integrity="sha384-${hash}" crossorigin="anonymous"`,
        );
      }

      // Defer service worker registration to unblock rendering
      html = html.replace(
        /<script id="vite-plugin-pwa:register-sw" src="\/registerSW\.js"><\/script>/,
        '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>',
      );
      writeFileSync(htmlPath, html, "utf-8");
      console.log("SRI integrity attributes injected into index.html");

      // Write checksums.txt
      const assetsDir = resolve(outDir, "assets");
      const manifestAssets: Array<{ path: string; sha256: string }> = [];
      const lines = [
        "# SealDrop build verification",
        `# commit: ${buildCommit}`,
        `# built:  ${buildTime}`,
        "#",
        "# SHA-256 checksums of deployed client bundles.",
        "# Verify: sha256sum -c checksums.txt",
        "#",
      ];
      if (existsSync(assetsDir)) {
        for (const name of readdirSync(assetsDir).sort()) {
          if (!name.endsWith(".js") && !name.endsWith(".css")) continue;
          const content = readFileSync(resolve(assetsDir, name));
          const sha256 = createHash("sha256").update(content).digest("hex");
          manifestAssets.push({ path: `assets/${name}`, sha256 });
          lines.push(`${sha256}  assets/${name}`);
        }
      }
      writeFileSync(resolve(outDir, "checksums.txt"), lines.join("\n") + "\n", "utf-8");
      console.log("checksums.txt written");

      const buildManifest: Record<string, unknown> = {
        schema: "https://sealdrop.io/schemas/build-manifest-v2.json",
        commit: buildCommit,
        built: buildTime,
        assets: manifestAssets,
      };
      const signingKeyEnv = process.env["SEALDROP_BUILD_MANIFEST_PRIVATE_KEY_PEM"];
      const pqSigningKeyEnv = process.env["SEALDROP_BUILD_MANIFEST_PQ_PRIVATE_KEY"];
      if (Boolean(signingKeyEnv) !== Boolean(pqSigningKeyEnv)) {
        throw new Error(
          "Set both SEALDROP_BUILD_MANIFEST_PRIVATE_KEY_PEM and SEALDROP_BUILD_MANIFEST_PQ_PRIVATE_KEY, or neither.",
        );
      }
      if (signingKeyEnv && pqSigningKeyEnv) {
        const canonical = JSON.stringify(buildManifest);
        buildManifest["signature"] = {
          alg: "SHA256withECDSA",
          value: signEcdsa(canonical, normalizePem(signingKeyEnv, "build-manifest ECDSA private key")),
          pq: {
            alg: ML_DSA_65_ALG,
            value: signMlDsa(canonical, decodePqSeed(pqSigningKeyEnv, "build-manifest ML-DSA-65 seed")),
          },
        };
      }
      writeFileSync(resolve(outDir, "build-manifest.json"), JSON.stringify(buildManifest, null, 2) + "\n", "utf-8");
      console.log("build-manifest.json written");
    },
  };
}

const apiProxyTarget = process.env["VITE_API_URL"] || "http://localhost:3000";

export default defineConfig({
  define: {
    __BUILD_COMMIT__: JSON.stringify(buildCommit),
    __BUILD_TIME__: JSON.stringify(buildTime),
  },
  plugins: [
    react(),
    appleSmartAppBanner(),
    sriAndChecksums(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      includeAssets: ["icon.png"],
      manifest: {
        name: "SealDrop",
        short_name: "SealDrop",
        description: "Simple end-to-end encrypted file exchange with automatic expiry. No account. Gone after use.",
        theme_color: "#000000",
        background_color: "#000000",
        display: "standalone",
        start_url: "/",
        share_target: {
          action: "/send/shared",
          method: "POST",
          enctype: "multipart/form-data",
          params: {
            title: "title",
            text: "text",
            url: "url",
            files: [
              {
                name: "file",
                accept: [
                  "image/*",
                  "video/*",
                  "audio/*",
                  "text/*",
                  "application/*",
                  ".7z",
                  ".csv",
                  ".doc",
                  ".docx",
                  ".gz",
                  ".json",
                  ".pdf",
                  ".ppt",
                  ".pptx",
                  ".tar",
                  ".xls",
                  ".xlsx",
                  ".zip",
                ],
              },
            ],
          },
        },
        icons: [
          {
            src: "/icon.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any maskable",
          },
          {
            src: "/icon.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
          {
            src: "/icon.png",
            sizes: "1024x1024",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        globIgnores: ["**/_worker.js"],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
  },
});
