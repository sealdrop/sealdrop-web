// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { SecurityPage } from "./SecurityPage.js";
import { ComparePage } from "./ComparePage.js";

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

function renderPage(ui: React.ReactElement, initialEntry: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </I18nextProvider>,
  );
}

describe("SecurityPage and ComparePage", () => {
  it("renders SecurityPage wire specification, verification snippet, and /compare link", () => {
    renderPage(<SecurityPage />, "/security");

    expect(screen.getByRole("heading", { name: "Exact parameters used in production." })).toBeInTheDocument();
    expect(screen.getByText(/10 MiB \(10,485,760 B\) chunks/)).toBeInTheDocument();
    expect(screen.getAllByText(/REQUIRE_XWING_RECEIVE=true/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/600,000 iterations/)).toBeInTheDocument();
    expect(screen.getByText(/dual-signed with ECDSA \+ post-quantum ML-DSA-65/)).toBeInTheDocument();
    expect(screen.getByText(/verify-build-manifest\.mjs https:\/\/sealdrop\.io/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Compare alternatives" })).toHaveAttribute("href", "/compare");
  });

  it("renders ComparePage matrix, honest trade-offs, and key links", () => {
    renderPage(<ComparePage />, "/compare");

    expect(screen.getByRole("heading", { name: "How SealDrop stacks up against alternatives." })).toBeInTheDocument();
    for (const competitor of ["SealDrop", "Wormhole", "SwissTransfer", "WeTransfer", "Tresorit Send", "Bitwarden Send", "Proton Drive"]) {
      expect(screen.getByRole("columnheader", { name: competitor })).toBeInTheDocument();
    }
    expect(screen.getByRole("heading", { name: "Choose SealDrop when…" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Choose another tool when…" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Send a file" })[0]).toHaveAttribute("href", "/send");
    expect(screen.getByRole("link", { name: "Explore Apple apps" })).toHaveAttribute("href", "/apps");
    expect(screen.getByRole("link", { name: "Inspect security spec" })).toHaveAttribute("href", "/security");
  });

  it("keeps securityPage and compare keys complete across all 6 en/cs/mk locale files", () => {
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
      securityPage: data.securityPage,
      compare: data.compare,
      pageTitleCompare: (data.common as { pageTitle: { compare: string } }).pageTitle.compare,
      footerCompare: (data.landing as { footer: { compare: string } }).footer.compare,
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
