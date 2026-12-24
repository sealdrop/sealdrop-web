// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { ProPage } from "./ProPage.js";

const mockJoinProWaitlist = vi.fn();

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/api.js")>("../lib/api.js");
  return {
    ...actual,
    joinProWaitlist: (...args: unknown[]) => mockJoinProWaitlist(...args),
  };
});

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8")) as Record<string, unknown>;
const csPublic = JSON.parse(readFileSync(resolve(WEB_ROOT, "public/locales/cs/translation.json"), "utf-8")) as Record<string, unknown>;

beforeEach(async () => {
  mockJoinProWaitlist.mockReset();
  mockJoinProWaitlist.mockResolvedValue({ accepted: true });
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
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
    resources: {
      en: { translation: enPublic },
      cs: { translation: csPublic },
    },
    interpolation: { escapeValue: false },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ProPage (/pricing and /pro)", () => {
  it("renders the 3-tier ladder, X-Wing portal mockup, and submits expanded legal role", async () => {
    window.history.replaceState({}, "", "/pricing");
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/pricing"]}>
          <ProPage />
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("heading", { name: "Zero-account encryption. Pick the limit you need." })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Free" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SealDrop Plus" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SealDrop Pro" })).toBeInTheDocument();
    expect(screen.getByText("€12 / month")).toBeInTheDocument();
    expect(screen.getByText("or €99 / year")).toBeInTheDocument();
    expect(screen.getByText(/X-Wing Post-Quantum E2EE/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");

    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "counsel@lawfirm.example" } });
    fireEvent.change(screen.getByLabelText("Your industry / role"), { target: { value: "legal" } });
    fireEvent.change(screen.getByLabelText("How often do clients send you files?"), { target: { value: "weekly" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Request early access" }));

    await waitFor(() => {
      expect(mockJoinProWaitlist).toHaveBeenCalledWith(expect.objectContaining({
        email: "counsel@lawfirm.example",
        role: "legal",
        frequency: "weekly",
        language: "en",
        source: "pro-page",
        contact_consent: true,
      }));
      expect(screen.getByRole("status")).toHaveTextContent(/early-access list/i);
    });
  });

  it("renders Czech localization including localized Privacy policy link", async () => {
    await i18n.changeLanguage("cs");
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/pro"]}>
          <ProPage />
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("heading", { name: "Šifrování bez účtu. Vyberte si limit, který potřebujete." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ceník" })).toHaveAttribute("href", "/pricing");
    expect(screen.getByRole("link", { name: "Zásady ochrany soukromí" })).toHaveAttribute("href", "/privacy");
  });

  it("keeps proPage, landing.nav.pricing, and common.pageTitle.pro complete across all 6 en/cs/mk locale files", () => {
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
      proPage: data.proPage,
      pricingNav: (data.landing as { nav: { pricing: unknown } }).nav.pricing,
      pageTitlePro: (data.common as { pageTitle: { pro: unknown } }).pageTitle.pro,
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
