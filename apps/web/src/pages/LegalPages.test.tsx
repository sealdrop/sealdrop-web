// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { PrivacyPage } from "./PrivacyPage.js";
import { TermsPage } from "./TermsPage.js";
import { SupportPage } from "./SupportPage.js";

vi.mock("../lib/use-page-title.js", () => ({ usePageTitle: vi.fn() }));
vi.mock("../lib/use-pwa-install.js", () => ({
  usePWAInstall: () => ({ canInstall: false, install: vi.fn() }),
}));

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8"),
) as Record<string, unknown>;

beforeEach(async () => {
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

function renderWithProviders(ui: React.ReactElement, initialEntry = "/") {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </I18nextProvider>,
  );
}

describe("Legal and support pages", () => {
  it("renders PrivacyPage with operator, Apple app, quota, App Attest, and GDPR disclosures", () => {
    renderWithProviders(<PrivacyPage />, "/privacy");
    expect(screen.getByRole("heading", { name: "SealDrop iOS, iPadOS & macOS apps" })).toBeInTheDocument();
    expect(screen.getByText(/29561655/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "support@sealdrop.io" })[0]).toHaveAttribute(
      "href",
      "mailto:support@sealdrop.io",
    );
    expect(screen.getByText(/deleted after 48 hours/i)).toBeInTheDocument();
    expect(screen.getByText(/90 days are deleted automatically/i)).toBeInTheDocument();
    expect(screen.getByText(/On-device Keychain & optional iCloud Keychain sync/i)).toBeInTheDocument();
    expect(screen.getByText(/StoreKit 2 transaction JWS/i)).toBeInTheDocument();
    expect(screen.getByText(/localStorage/i)).toBeInTheDocument();
    expect(screen.getByText(/sessionStorage/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ÚOOÚ" })).toHaveAttribute("href", "https://uoou.gov.cz");
    expect(screen.getByText(/PrivacyInfo\.xcprivacy/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Support" })).toHaveAttribute("href", "/support");
  });

  it("renders TermsPage with SealDrop Plus, EU/Czech consumer law, and Apple App Store terms", () => {
    renderWithProviders(<TermsPage />, "/terms");
    expect(screen.getByText(/29561655/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SealDrop Plus subscriptions, Lifetime, and Tip Jar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "reportaproblem.apple.com" })).toHaveAttribute(
      "href",
      "https://reportaproblem.apple.com",
    );
    expect(screen.getByText(/CSAM/)).toBeInTheDocument();
    expect(screen.getByText(/bypass upload quotas/i)).toBeInTheDocument();
    expect(screen.getByText(/mandatory EU and Czech consumer protection laws/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "iOS, iPadOS, macOS apps, CLI, and self-hosted servers" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Apple App Store terms" })).toBeInTheDocument();
    expect(screen.getByText(/iOS, iPadOS, or macOS from the Apple App Store/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ČOI" })).toHaveAttribute("href", "https://www.coi.gov.cz");
    expect(screen.getByRole("link", { name: "support page" })).toHaveAttribute("href", "/support");
    expect(screen.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  it("renders SupportPage with FAQs, contact email, and documentation links", () => {
    renderWithProviders(<SupportPage />, "/support");
    expect(screen.getByRole("heading", { name: "Help with SealDrop." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "support@sealdrop.io" })).toHaveAttribute(
      "href",
      "mailto:support@sealdrop.io",
    );
    expect(screen.getByRole("link", { name: "abuse & legal page" })).toHaveAttribute("href", "/abuse");
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Terms of service" })).toHaveAttribute("href", "/terms");
  });

  it("keeps privacy, terms, and support keys complete across all 6 en/cs/mk locale files", () => {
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
      privacy: data.privacy,
      terms: data.terms,
      support: data.support,
      pageTitleSupport: (data.common as { pageTitle: { support: string } }).pageTitle.support,
      footerSupport: (data.landing as { footer: { support: string } }).footer.support,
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
