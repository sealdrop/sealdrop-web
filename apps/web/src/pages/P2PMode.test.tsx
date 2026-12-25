// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import { generateP2PMasterKey, toBase64Url } from "@sealdrop/crypto";
import { SendPage } from "./SendPage.js";
import { P2PReceivePage } from "./P2PReceivePage.js";
import { resetPublicLimitsCacheForTesting } from "../lib/api.js";
import { startP2PSender } from "../lib/p2p.js";

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8"),
) as Record<string, unknown>;

const mockWs = vi.fn();
const mockRtc = vi.fn();

beforeEach(async () => {
  resetPublicLimitsCacheForTesting();
  mockWs.mockReset();
  mockRtc.mockReset();
  vi.stubGlobal("WebSocket", mockWs);
  vi.stubGlobal("RTCPeerConnection", mockRtc);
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
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    free_max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    free_daily_upload_bytes: 10 * 1024 * 1024 * 1024,
    free_hourly_upload_count: 25,
    plus_max_file_size_bytes: 25 * 1024 * 1024 * 1024,
    plus_daily_upload_bytes: 100 * 1024 * 1024 * 1024,
    plus_hourly_upload_count: 100,
    max_active_storage_bytes: null,
    hard_max_file_size_bytes: 200 * 1024 * 1024 * 1024,
  })));
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: enPublic } },
    interpolation: { escapeValue: false },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 4 Direct P2P mode", () => {
  it("toggles between Encrypted Relay and Direct P2P on SendPage and shows IP privacy disclosure", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/send"]}>
          <SendPage />
        </MemoryRouter>
      </I18nextProvider>,
    );

    const p2pRadio = screen.getByRole("radio", { name: "Direct P2P (beta)" });
    fireEvent.click(p2pRadio);
    expect(p2pRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/reveal peer IP addresses/i)).toBeInTheDocument();
    expect(screen.getByText(/no server size limit/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Direct P2P link" })).toBeDisabled();
  });

  it("switches a selected >2 GB file from Relay nudge directly into Direct P2P mode", () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/send"]}>
          <SendPage />
        </MemoryRouter>
      </I18nextProvider>,
    );

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const bigFile = new File(["x"], "archive.tar.zst", { type: "application/octet-stream" });
    Object.defineProperty(bigFile, "size", { value: 3 * 1024 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [bigFile] } });

    const switchBtn = screen.getByRole("button", { name: "Switch to Direct P2P (no size limit)" });
    fireEvent.click(switchBtn);

    expect(screen.getByRole("radio", { name: "Direct P2P (beta)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("archive.tar.zst")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Direct P2P link" })).not.toBeDisabled();
  });

  it("shows missing-key error on P2PReceivePage without opening WebSocket or WebRTC", () => {
    const roomId = "a".repeat(32);
    window.history.replaceState({}, "", `/p/${roomId}`);
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/p/${roomId}`]}>
          <Routes><Route path="/p/:roomId" element={<P2PReceivePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/incomplete/i);
    expect(mockWs).not.toHaveBeenCalled();
    expect(mockRtc).not.toHaveBeenCalled();
  });

  it("enforces explicit IP-visibility consent gate before opening WebSocket or WebRTC", () => {
    const roomId = "b".repeat(32);
    const key = generateP2PMasterKey();
    const keyB64 = toBase64Url(key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer);
    window.history.replaceState({}, "", `/p/${roomId}#key=${keyB64}`);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/p/${roomId}#key=${keyB64}`]}>
          <Routes><Route path="/p/:roomId" element={<P2PReceivePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    expect(screen.getByRole("heading", { name: "Direct P2P file transfer" })).toBeInTheDocument();
    expect(screen.getByText(/reveal peer IP addresses/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect to sender" })).toBeInTheDocument();
    expect(mockWs).not.toHaveBeenCalled();
    expect(mockRtc).not.toHaveBeenCalled();
  });

  it("keeps Phase 4 P2P and sendFile.error.downloadTooLarge keys complete across all 6 en/cs/mk locale files", () => {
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
      p2p: data.p2p,
      sendMode: (data.send as { mode: unknown }).mode,
      filePickerHintUnlimited: (data.filePicker as { hintUnlimited: unknown }).hintUnlimited,
      pageTitleP2p: (data.common as { pageTitle: { p2p: unknown } }).pageTitle.p2p,
      downloadTooLarge: (data.sendFile as { error: { downloadTooLarge: unknown } }).error.downloadTooLarge,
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

  it("reconnects sender WebSocket on visibilitychange after abnormal close during waiting_peer and cancels cleanly with 1000", async () => {
    const sockets: Array<{
      readyState: number;
      send: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
      onopen: ((ev: Event) => void) | null;
      onmessage: ((ev: MessageEvent) => void) | null;
      onerror: ((ev: Event) => void) | null;
      onclose: ((ev: CloseEvent) => void) | null;
    }> = [];

    class FakeWebSocket {
      readyState = 0;
      send = vi.fn();
      close = vi.fn((code?: number, _reason?: string) => {
        this.readyState = 3;
        this.onclose?.({ code: code ?? 1000 } as CloseEvent);
      });
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor(_url: string) {
        sockets.push(this);
      }
    }

    vi.stubGlobal("WebSocket", FakeWebSocket);
    const wakeRelease = vi.fn().mockResolvedValue(undefined);
    const wakeRequest = vi.fn().mockResolvedValue({ release: wakeRelease, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: wakeRequest } });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });

    const roomId = "c".repeat(32);
    const hostToken = "h".repeat(43);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      room_id: roomId,
      host_token: hostToken,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      ice_servers: [],
    }, { status: 201 })));

    const states: string[] = [];
    const onError = vi.fn();
    const file = new File(["hello"], "mobile.txt", { type: "text/plain" });
    const handle = startP2PSender({
      file,
      onState: (s) => states.push(s),
      onLinkReady: vi.fn(),
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError,
    });

    await vi.waitFor(() => expect(sockets.length).toBe(1));
    const sock1 = sockets[0]!;
    sock1.readyState = 1;
    sock1.onopen?.(new Event("open"));
    expect(sock1.send).toHaveBeenCalledWith(JSON.stringify({ type: "auth", role: "host", token: hostToken }));
    expect(wakeRequest).toHaveBeenCalledWith("screen");

    // Simulate iOS suspending tab and dropping WebSocket abnormally (code 1006)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    sock1.readyState = 3;
    sock1.onclose?.({ code: 1006 } as CloseEvent);
    expect(onError).not.toHaveBeenCalled();
    expect(states).not.toContain("error");

    // User returns from messaging app -> immediate reconnect and re-auth with same host_token
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(sockets.length).toBe(2));
    const sock2 = sockets[1]!;
    sock2.readyState = 1;
    sock2.onopen?.(new Event("open"));
    expect(sock2.send).toHaveBeenCalledWith(JSON.stringify({ type: "auth", role: "host", token: hostToken }));

    // Explicit cancel sends clean close (1000, "cancel"), releases wake lock, and does not reconnect
    handle.cancel();
    expect(sock2.close).toHaveBeenCalledWith(1000, "cancel");
    expect(wakeRelease).toHaveBeenCalledTimes(1);
    expect(sockets.length).toBe(2);
    expect(onError).not.toHaveBeenCalled();
  });

  it("transitions P2PReceivePage to terminal cancelled state on cancel", () => {
    const roomId = "e".repeat(32);
    const key = generateP2PMasterKey();
    const keyB64 = toBase64Url(key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer);
    window.history.replaceState({}, "", `/p/${roomId}#key=${keyB64}`);

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/p/${roomId}#key=${keyB64}`]}>
          <Routes><Route path="/p/:roomId" element={<P2PReceivePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect to sender" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel transfer" }));

    expect(screen.getByRole("heading", { name: "Transfer cancelled" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect to sender" })).not.toBeInTheDocument();
  });
});
