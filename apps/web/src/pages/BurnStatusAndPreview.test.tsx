// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import {
  createChainedHasher,
  encryptChunk,
  encryptMetadata,
  generateFileKey,
  generateIV,
  keyToFragment,
  toBase64Url,
} from "@sealdrop/crypto";
import { SendDoneView } from "../components/SendDoneView.js";
import { SendFileDeletePage } from "./SendFileDeletePage.js";
import { SendFilePage } from "./SendFilePage.js";

const mockGetSendStatus = vi.fn();
const mockGetSendMetadata = vi.fn();
const mockGetSendBlob = vi.fn();

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/api.js")>("../lib/api.js");
  return {
    ...actual,
    getSendStatus: (...args: unknown[]) => mockGetSendStatus(...args),
    getSendMetadata: (...args: unknown[]) => mockGetSendMetadata(...args),
    getSendBlob: (...args: unknown[]) => mockGetSendBlob(...args),
  };
});

void initReactI18next;

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(
  readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8"),
) as Record<string, unknown>;

beforeEach(async () => {
  mockGetSendStatus.mockReset();
  mockGetSendMetadata.mockReset();
  mockGetSendBlob.mockReset();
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

describe("Burn confirmation UI and locale parity", () => {
  it("checks status on SendDoneView and renders burn confirmation badge", async () => {
    mockGetSendStatus.mockResolvedValueOnce({
      status: "downloaded",
      remaining_downloads: 0,
      storage_cleaned: true,
      expires_at: "2026-12-30T00:00:00.000Z",
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <SendDoneView
            shareLink="https://sealdrop.io/s/file1#key=abc"
            deleteLink="https://sealdrop.io/s/file1/delete#token=tok1"
            shareExpiry="Open once"
            shareSize={1024}
            generatedCode=""
            passphrase=""
            handoffStep="idle"
            handoffCode=""
            handoffExpiry=""
            onCreateOpenCode={vi.fn()}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    await waitFor(() => {
      expect(mockGetSendStatus).toHaveBeenCalledWith("file1", "tok1");
      expect(screen.getByText(/Downloaded & purged/)).toBeInTheDocument();
    });
  });

  it("shows burn confirmation on SendFileDeletePage when already downloaded", async () => {
    window.history.replaceState({}, "", "/s/file2/delete#token=tok2");
    mockGetSendStatus.mockResolvedValueOnce({
      status: "downloaded",
      remaining_downloads: 0,
      storage_cleaned: true,
      expires_at: "2026-12-30T00:00:00.000Z",
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/s/file2/delete#token=tok2"]}>
          <Routes>
            <Route path="/s/:fileId/delete" element={<SendFileDeletePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Already downloaded" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Delete file" })).not.toBeInTheDocument();
    });
  });

  it("keeps delete UI visible on SendFileDeletePage when file is still active", async () => {
    window.history.replaceState({}, "", "/s/file3/delete#token=tok3");
    mockGetSendStatus.mockResolvedValueOnce({
      status: "active",
      remaining_downloads: 1,
      storage_cleaned: false,
      expires_at: "2026-12-30T00:00:00.000Z",
    });

    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/s/file3/delete#token=tok3"]}>
          <Routes>
            <Route path="/s/:fileId/delete" element={<SendFileDeletePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Delete file" })).toBeInTheDocument();
      expect(screen.getByText(/Active · waiting for download/)).toBeInTheDocument();
    });
  });

  it("keeps send.done, deleteFile, and sendFile keys complete across all 6 en/cs/mk locale files", () => {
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
      sendDoneStatus: (data.send as { done: { status: unknown } }).done.status,
      deleteFileStatus: (data.deleteFile as { status: unknown }).status,
      sendFilePreview: (data.sendFile as { preview: unknown }).preview,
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

  it("refuses to render preview when SHA-256 fails, active HTML/SVG signature is detected, or stream is truncated", async () => {
    const createObjectUrlSpy = vi.fn(() => "blob:should-not-render");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createObjectUrlSpy, revokeObjectURL: vi.fn() }));

    async function setupFile(payload: Uint8Array, filename: string, mimeType: string, opts?: { wrongHash?: boolean; truncateTo?: number }) {
      const key = await generateFileKey();
      const metaIv = generateIV();
      const fileIv = generateIV();
      const hasher = createChainedHasher();
      await hasher.update(payload);
      const realHash = toBase64Url(hasher.digest()!);
      const encMeta = await encryptMetadata({
        filename,
        mimeType,
        sizeBytes: payload.byteLength,
        chunkCount: 1,
        sha256: opts?.wrongHash ? "wronghash0000000000000000000000000000000000" : realHash,
      }, key, metaIv);
      const encChunk = new Uint8Array(await encryptChunk(
        payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer,
        key,
        fileIv,
        0,
      ));
      const served = opts?.truncateTo !== undefined ? encChunk.subarray(0, opts.truncateTo) : encChunk;
      const fragment = await keyToFragment(key);
      window.history.replaceState({}, "", `/s/prev1#key=${fragment}`);
      const apiMeta = {
        encrypted_metadata: toBase64Url(encMeta),
        metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
        file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
        size_bytes: payload.byteLength,
        chunk_count: 1,
        expires_at: "2026-12-30T00:00:00.000Z",
        remaining_downloads: 5,
      };
      mockGetSendMetadata.mockResolvedValue(apiMeta);
      mockGetSendBlob.mockResolvedValue(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(served);
          controller.close();
        },
      }));
    }

    // 1. SHA-256 mismatch fails closed before rendering
    await setupFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]), "bad.png", "image/png", { wrongHash: true });
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/s/prev1"]}>
          <Routes><Route path="/s/:fileId" element={<SendFilePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Decrypt & preview" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/incomplete or corrupted/i);
    });
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    cleanup();

    // 2. Polyglot SVG masquerading as .png fails closed
    await setupFile(new TextEncoder().encode("<svg onload=alert(1)></svg>"), "fake.png", "image/png");
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/s/prev1"]}>
          <Routes><Route path="/s/:fileId" element={<SendFilePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Decrypt & preview" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Failed to open the file/i);
    });
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    cleanup();

    // 3. Truncated ciphertext stream fails closed
    await setupFile(new TextEncoder().encode("hello world"), "note.txt", "text/plain", { truncateTo: 8 });
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/s/prev1"]}>
          <Routes><Route path="/s/:fileId" element={<SendFilePage />} /></Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Decrypt & preview" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Failed to open the file/i);
    });
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
  });
});
