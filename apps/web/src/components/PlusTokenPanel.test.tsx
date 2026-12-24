// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { PlusTokenPanel } from "./PlusTokenPanel.js";
import { PLUS_TOKEN_STORAGE_KEY } from "../lib/plus-token.js";

const mockGetPlusStatus = vi.fn();

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/api.js")>("../lib/api.js");
  return {
    ...actual,
    getPlusStatus: (...args: unknown[]) => mockGetPlusStatus(...args),
  };
});

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8"),
) as Record<string, unknown>;

beforeEach(async () => {
  window.localStorage.clear();
  mockGetPlusStatus.mockReset();
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: enPublic } },
    interpolation: { escapeValue: false },
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("PlusTokenPanel", () => {
  it("activates and stores a valid token, then allows removal", async () => {
    const token = "sdp_v1.eyJ2IjoxfQ.abcdef123456";
    const onStatusChange = vi.fn();
    mockGetPlusStatus.mockResolvedValueOnce({
      active: true,
      source: "token",
      plan: "plus_lifetime",
      expires_at: null,
      limits: { max_file_size_bytes: 25 * 1024 * 1024 * 1024, daily_upload_bytes: null, hourly_upload_count: null },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <PlusTokenPanel onStatusChange={onStatusChange} />
      </I18nextProvider>,
    );

    fireEvent.change(screen.getByLabelText("SealDrop Plus token"), { target: { value: token } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));

    await waitFor(() => {
      expect(screen.getByText(/SealDrop Plus active · Up to 25 GB \/ file/)).toBeInTheDocument();
    });
    expect(window.localStorage.getItem(PLUS_TOKEN_STORAGE_KEY)).toBe(token);
    expect(onStatusChange).toHaveBeenCalledWith(expect.objectContaining({ active: true }));

    fireEvent.click(screen.getByRole("button", { name: "Remove token" }));
    expect(window.localStorage.getItem(PLUS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(onStatusChange).toHaveBeenLastCalledWith(null);
  });

  it("rejects inactive or malformed tokens without storing them", async () => {
    mockGetPlusStatus.mockResolvedValueOnce({
      active: false,
      reason: "token_expired",
      limits: { max_file_size_bytes: 2 * 1024 * 1024 * 1024, daily_upload_bytes: null, hourly_upload_count: null },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <PlusTokenPanel />
      </I18nextProvider>,
    );

    fireEvent.change(screen.getByLabelText("SealDrop Plus token"), { target: { value: "bad-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/sdp_v1\./);
    expect(mockGetPlusStatus).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("SealDrop Plus token"), { target: { value: "sdp_v1.eyJ2IjoxfQ.expiredsig" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/expired, revoked/);
    });
    expect(window.localStorage.getItem(PLUS_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it("keeps plusToken keys complete across all 6 en/cs/mk locale files", () => {
    const collectPaths = (obj: unknown, prefix = ""): string[] => {
      if (typeof obj === "string") {
        expect(obj.trim().length, `Empty string at ${prefix}`).toBeGreaterThan(0);
        return [prefix];
      }
      if (obj && typeof obj === "object") {
        return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
          collectPaths(v, prefix ? `${prefix}.${k}` : k),
        );
      }
      return [];
    };

    const expectedPaths = collectPaths(enPublic.plusToken).sort();
    for (const rel of [
      "src/i18n/en.json",
      "src/i18n/cs.json",
      "src/i18n/mk.json",
      "public/locales/en/translation.json",
      "public/locales/cs/translation.json",
      "public/locales/mk/translation.json",
    ]) {
      const parsed = JSON.parse(readFileSync(resolve(WEB_ROOT, rel), "utf-8")) as Record<string, unknown>;
      expect(collectPaths(parsed.plusToken).sort(), `Key mismatch in ${rel}`).toEqual(expectedPaths);
    }
  });
});
