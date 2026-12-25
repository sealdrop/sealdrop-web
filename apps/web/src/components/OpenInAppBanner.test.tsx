// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { OpenInAppBanner, isIOSBrowser, buildSealDropAppUrl } from "./OpenInAppBanner.js";

void initReactI18next;

beforeEach(async () => {
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: {
      en: {
        translation: {
          common: {
            openInApp: "Open in SealDrop app",
            openInAppHint: "Have the iOS app installed?",
            getApps: "Don't have it yet? Get SealDrop for iOS & Mac",
          },
        },
      },
    },
    interpolation: { escapeValue: false },
  });
});

const originalMaxTouchPoints = Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (originalMaxTouchPoints) {
    Object.defineProperty(navigator, "maxTouchPoints", originalMaxTouchPoints);
  } else {
    delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
  }
  window.history.replaceState({}, "", "/");
});

describe("OpenInAppBanner helpers", () => {
  it("detects iPhone, iPad, and iPadOS desktop-mode browsers only", () => {
    expect(isIOSBrowser({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", platform: "iPhone", maxTouchPoints: 5 })).toBe(true);
    expect(isIOSBrowser({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 5 })).toBe(true);
    expect(isIOSBrowser({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 })).toBe(false);
    expect(isIOSBrowser({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)", platform: "Linux armv8l", maxTouchPoints: 5 })).toBe(false);
  });

  it("maps /s/, /r/, and /to/ paths to sealdrop:// while keeping fragments client-side", () => {
    expect(buildSealDropAppUrl("/s/abc123", "#key=SECRET")).toBe("sealdrop://s/abc123#key=SECRET");
    expect(buildSealDropAppUrl("/r/drop99", "")).toBe("sealdrop://r/drop99");
    expect(buildSealDropAppUrl("/r/drop99/owner", "#privateKey=PK123")).toBe("sealdrop://r/drop99/owner#privateKey=PK123");
    expect(buildSealDropAppUrl("/to/0123456789abcdef0123456789abcdef", "#fp=ABC123")).toBe("sealdrop://to/0123456789abcdef0123456789abcdef#fp=ABC123");
    expect(buildSealDropAppUrl("/to/0123456789abcdef0123456789abcdef/owner", "#sk=xwing-v1.SEED&ot=TOK")).toBe("sealdrop://to/0123456789abcdef0123456789abcdef/owner#sk=xwing-v1.SEED&ot=TOK");
    expect(buildSealDropAppUrl("/pair/0123456789abcdef0123456789abcdef", "#k=PAIRKEY")).toBe("sealdrop://pair/0123456789abcdef0123456789abcdef#k=PAIRKEY");
    expect(buildSealDropAppUrl("/p/0123456789abcdef0123456789abcdef", "#key=P2PKEY")).toBe("sealdrop://p/0123456789abcdef0123456789abcdef#key=P2PKEY");
    expect(buildSealDropAppUrl("/privacy", "")).toBeNull();
    expect(buildSealDropAppUrl("/", "")).toBeNull();
  });
});

describe("OpenInAppBanner component", () => {
  it("renders a sealdrop:// handoff link on iOS Safari", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    vi.spyOn(navigator, "platform", "get").mockReturnValue("iPhone");
    Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
    window.history.replaceState({}, "", "/s/file42#key=MYKEY");

    render(
      <I18nextProvider i18n={i18n}>
        <OpenInAppBanner />
      </I18nextProvider>,
    );

    const link = screen.getByRole("link", { name: /Open in SealDrop app/i });
    expect(link).toHaveAttribute("href", "sealdrop://s/file42#key=MYKEY");
    const appsLink = screen.getByRole("link", { name: /Get SealDrop for iOS & Mac/i });
    expect(appsLink).toHaveAttribute("href", "/apps");
  });

  it("renders nothing on non-iOS browsers", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0, configurable: true });
    window.history.replaceState({}, "", "/s/file42#key=MYKEY");

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <OpenInAppBanner />
      </I18nextProvider>,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders a sealdrop:// pair link on non-iOS browsers when allowAllPlatforms is true", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0, configurable: true });
    window.history.replaceState({}, "", "/pair/0123456789abcdef0123456789abcdef#k=PAIRKEY");

    render(
      <I18nextProvider i18n={i18n}>
        <OpenInAppBanner allowAllPlatforms label="Open in SealDrop" />
      </I18nextProvider>,
    );

    const link = screen.getByRole("link", { name: "Open in SealDrop" });
    expect(link).toHaveAttribute("href", "sealdrop://pair/0123456789abcdef0123456789abcdef#k=PAIRKEY");
    const appsLink = screen.getByRole("link", { name: /Get SealDrop for iOS & Mac/i });
    expect(appsLink).toHaveAttribute("href", "/apps");
  });
});
