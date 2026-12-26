// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { AppsPage } from "./AppsPage.js";
import {
  ANDROID_FDROID_DEEP_LINK,
  ANDROID_FDROID_FINGERPRINT,
  ANDROID_FDROID_REPO_URL,
  ANDROID_OBTAINIUM_URL,
  resolveAppStoreConfig,
} from "../lib/app-store.js";

vi.mock("../lib/use-page-title.js", () => ({ usePageTitle: vi.fn() }));
vi.mock("../lib/use-pwa-install.js", () => ({
  usePWAInstall: () => ({ canInstall: false, install: vi.fn() }),
}));

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8"),
) as Record<string, unknown>;
const csPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/cs/translation.json"), "utf-8"),
) as Record<string, unknown>;

beforeEach(async () => {
  Object.defineProperty(window, "IntersectionObserver", {
    writable: true,
    value: class MockIntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: enPublic } },
    interpolation: { escapeValue: false },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderApps() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={["/apps"]}>
        <AppsPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe("resolveAppStoreConfig", () => {
  it("returns null URLs when unset or invalid and valid URLs for numeric IDs", () => {
    expect(resolveAppStoreConfig({})).toEqual({
      iosAppId: null,
      iosAppStoreUrl: null,
      macosAppStoreUrl: null,
    });
    expect(resolveAppStoreConfig({
      VITE_IOS_APP_STORE_ID: "not-an-id",
      VITE_MACOS_APP_STORE_URL: "https://evil.example/app",
    })).toEqual({
      iosAppId: null,
      iosAppStoreUrl: null,
      macosAppStoreUrl: null,
    });
    expect(resolveAppStoreConfig({ VITE_IOS_APP_STORE_ID: " 6741234567 " })).toEqual({
      iosAppId: "6741234567",
      iosAppStoreUrl: "https://apps.apple.com/app/id6741234567",
      macosAppStoreUrl: null,
    });
    expect(resolveAppStoreConfig({
      VITE_MACOS_APP_STORE_URL: "https://apps.apple.com/app/id6749999999",
    })).toEqual({
      iosAppId: null,
      iosAppStoreUrl: null,
      macosAppStoreUrl: "https://apps.apple.com/app/id6749999999",
    });
    expect(resolveAppStoreConfig({
      VITE_IOS_APP_STORE_ID: "6741234567",
      VITE_MACOS_APP_STORE_URL: "https://apps.apple.com/app/id6749999999",
    })).toEqual({
      iosAppId: "6741234567",
      iosAppStoreUrl: "https://apps.apple.com/app/id6741234567",
      macosAppStoreUrl: "https://apps.apple.com/app/id6749999999",
    });
  });
});

describe("AppsPage", () => {
  it("renders iOS/macOS features, Free vs Plus comparison table, verification section, and key links", () => {
    renderApps();

    expect(screen.getByRole("heading", { name: /Encrypted drops that feel built into Apple/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /iPhone & iPad/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /macOS Menu Bar/i })).toBeInTheDocument();
    expect(screen.getByText("2 GB")).toBeInTheDocument();
    expect(screen.getByText("25 GB")).toBeInTheDocument();
    expect(screen.getByText("10 GB / day")).toBeInTheDocument();
    expect(screen.getByText("100 GB / day")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Verified by cryptography, not logins/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explore SealDrop Pro/i })).toHaveAttribute("href", "/pro");
    expect(screen.getByRole("link", { name: "Full security model" })).toHaveAttribute("href", "/security");
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getAllByRole("link", { name: "Use in browser" })[0]).toHaveAttribute("href", "/send");
    expect(screen.getByRole("link", { name: "Add in Obtainium" })).toHaveAttribute("href", ANDROID_OBTAINIUM_URL);
    expect(screen.getByRole("link", { name: "Add to F-Droid" })).toHaveAttribute("href", ANDROID_FDROID_DEEP_LINK);
    expect(screen.getByText(ANDROID_FDROID_REPO_URL)).toBeInTheDocument();
    expect(screen.getByText(ANDROID_FDROID_FINGERPRINT.replace(/(.{4})/g, "$1 ").trim())).toBeInTheDocument();

    for (const alt of [
      "SealDrop for macOS menu bar utility showing drag-and-drop encrypted sharing, active drops, and recent sends",
      "SealDrop on iPhone showing encrypted file sending with zero accounts",
      "SealDrop on iPhone showing private post-quantum receive drop links",
      "SealDrop on iPhone showing QR scanning and handoff link unlocking",
    ]) {
      const img = screen.getByAltText(alt);
      expect(img).toBeInTheDocument();
      expect(img.getAttribute("src")).toBeTruthy();
    }
  });

  it("switches gallery screenshots and captions to Czech when cs locale is active", async () => {
    await i18n.init({
      lng: "cs",
      fallbackLng: "en",
      resources: {
        en: { translation: enPublic },
        cs: { translation: csPublic },
      },
      interpolation: { escapeValue: false },
    });

    renderApps();

    const expected = [
      {
        alt: "SealDrop pro macOS v horní liště s přetažením souborů, aktivními schránkami a nedávnými odesláními",
        caption: "macOS · Horní lišta s přetažením a vyskakovacím oknem",
        marker: "macos-home-cs",
      },
      {
        alt: "SealDrop na iPhonu při šifrovaném odesílání souborů bez účtu",
        caption: "iPhone · Šifrované odesílání a lokální trezor",
        marker: "ios-send-cs",
      },
      {
        alt: "SealDrop na iPhonu se soukromými postkvantovými schránkami",
        caption: "iPhone · Postkvantové schránky pro příjem",
        marker: "ios-receive-cs",
      },
      {
        alt: "SealDrop na iPhonu při skenování QR kódu a otevírání šifrovaného odkazu",
        caption: "iPhone · Okamžité otevření přes QR a kód",
        marker: "ios-open-cs",
      },
    ];

    for (const item of expected) {
      expect(screen.getByText(item.caption)).toBeInTheDocument();
      const img = screen.getByAltText(item.alt);
      expect(img.getAttribute("src")).toContain(item.marker);
    }
  });

  it("shows iOS App Store links while keeping macOS marked as in review when only iOS ID is configured", async () => {
    vi.stubEnv("VITE_IOS_APP_STORE_ID", "6850265179");
    vi.stubEnv("VITE_MACOS_APP_STORE_URL", "");
    vi.resetModules();

    try {
      const { AppsPage: ConfiguredAppsPage } = await import("./AppsPage.js");
      render(
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={["/apps"]}>
            <ConfiguredAppsPage />
          </MemoryRouter>
        </I18nextProvider>,
      );

      const storeLinks = screen.getAllByRole("link", { name: "Download on the App Store" });
      expect(storeLinks).toHaveLength(3);
      for (const link of storeLinks) {
        expect(link).toHaveAttribute("href", "https://apps.apple.com/app/id6850265179");
      }

      const iosCard = screen.getByRole("heading", { name: /iPhone & iPad/i }).closest("article");
      expect(iosCard).not.toBeNull();
      expect(within(iosCard!).getByRole("link", { name: "Download on the App Store" })).toHaveAttribute(
        "href",
        "https://apps.apple.com/app/id6850265179",
      );

      const macCard = screen.getByRole("heading", { name: /macOS Menu Bar/i }).closest("article");
      expect(macCard).not.toBeNull();
      expect(within(macCard!).queryByRole("link")).toBeNull();
      expect(within(macCard!).getByText("App Store review in progress")).toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("keeps Apple app showcase and quota keys complete across all 6 en/cs/mk locale files", () => {
    const collectPaths = (obj: unknown, prefix = ""): string[] => {
      if (typeof obj === "string") {
        expect(obj.trim().length, `Empty string at ${prefix}`).toBeGreaterThan(0);
        return [prefix];
      }
      if (Array.isArray(obj)) {
        return obj.flatMap((item, idx) => collectPaths(item, `${prefix}[${idx}]`));
      }
      if (obj && typeof obj === "object") {
        return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
          collectPaths(v, prefix ? `${prefix}.${k}` : k),
        );
      }
      return [];
    };

    const extractSubset = (data: Record<string, unknown>) => ({
      apps: data.apps,
      appsTeaser: (data.landing as { appsTeaser: unknown }).appsTeaser,
      navApps: (data.landing as { nav: { apps: string } }).nav.apps,
      footerApps: (data.landing as { footer: { apps: string } }).footer.apps,
      pageTitleApps: (data.common as { pageTitle: { apps: string } }).pageTitle.apps,
      getApps: (data.common as { getApps: string }).getApps,
      freeLimitNudge: (data.send as { freeLimitNudge: unknown }).freeLimitNudge,
      sendErrors: (data.send as { errors: unknown }).errors,
    });

    const expectedPaths = collectPaths(extractSubset(enPublic)).sort();
    const files = [
      "src/i18n/en.json",
      "src/i18n/cs.json",
      "src/i18n/mk.json",
      "public/locales/en/translation.json",
      "public/locales/cs/translation.json",
      "public/locales/mk/translation.json",
    ];

    for (const rel of files) {
      const parsed = JSON.parse(readFileSync(resolve(WEB_ROOT, rel), "utf-8")) as Record<string, unknown>;
      const actualPaths = collectPaths(extractSubset(parsed)).sort();
      expect(actualPaths, `Key mismatch in ${rel}`).toEqual(expectedPaths);
    }
  });
});
