// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import {
  computePublicKeyFingerprint,
  encryptMetadata,
  encryptPairPayload,
  encryptStream,
  generateFileKey,
  generateIV,
  generateOwnerKeyPairV2,
  generatePairKey,
  toBase64Url,
  wrapFileKeyV2,
  wrapP2PKnock,
} from "@sealdrop/crypto";
import { InboxUploadPage } from "./InboxUploadPage.js";
import { InboxOwnerPage } from "./InboxOwnerPage.js";
import { PairDevicePage } from "./PairDevicePage.js";

vi.mock("../lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api.js")>();
  return {
    ...actual,
    getPersonalInbox: vi.fn(),
    resolveDomainInbox: vi.fn(),
    getInboxOwnerFiles: vi.fn(),
    getInboxOwnerFileBlob: vi.fn(),
    getInboxOwnerKnocks: vi.fn().mockResolvedValue({ knocks: [] }),
    deleteInboxKnock: vi.fn().mockResolvedValue(undefined),
    getPairSession: vi.fn(),
  };
});

import * as api from "../lib/api.js";
import { ApiError } from "../lib/api.js";

const WEB_ROOT = resolve(__dirname, "../..");
const enPublic = JSON.parse(readFileSync(resolve(WEB_ROOT, "public/locales/en/translation.json"), "utf-8")) as Record<string, unknown>;

async function createTestI18n() {
  const instance = i18n.createInstance();
  await instance.use(initReactI18next).init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: enPublic } },
    interpolation: { escapeValue: false },
  });
  return instance;
}

const INBOX_ID = "a".repeat(32);

describe("Personal Sealed Inbox pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getInboxOwnerKnocks).mockResolvedValue({ knocks: [] });
    vi.mocked(api.deleteInboxKnock).mockResolvedValue(undefined);
    window.location.hash = "";
    document.querySelectorAll('meta[name="robots"]').forEach((el) => el.remove());
  });

  afterEach(() => {
    cleanup();
  });

  it("blocks upload on public-key fingerprint mismatch and sets noindex", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    vi.mocked(api.getPersonalInbox).mockResolvedValue({
      inbox_id: INBOX_ID,
      display_name: "Alice",
      key_exchange: "xwing-v1",
      public_key: kp.publicKey,
      is_accepting: true,
      requires_pin: false,
      unavailable_reason: null,
      max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    });
    window.location.hash = "#fp=wrong_fingerprint_value";

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}`]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/fingerprint|does not match/i);
    });
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
  });

  it("renders unavailable states and PIN input when required", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const fp = await computePublicKeyFingerprint(kp.publicKey);
    vi.mocked(api.getPersonalInbox).mockResolvedValueOnce({
      inbox_id: INBOX_ID,
      display_name: "Bob",
      key_exchange: "xwing-v1",
      public_key: kp.publicKey,
      is_accepting: false,
      requires_pin: false,
      unavailable_reason: "paused",
      max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    });

    const { unmount } = render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}`]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/paused/i)).toBeInTheDocument();
    });
    unmount();

    vi.mocked(api.getPersonalInbox).mockResolvedValueOnce({
      inbox_id: INBOX_ID,
      display_name: "Carol",
      key_exchange: "xwing-v1",
      public_key: kp.publicKey,
      is_accepting: true,
      requires_pin: true,
      unavailable_reason: null,
      max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    });
    window.location.hash = `#fp=${fp}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}`]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/Upload PIN/i)).toBeInTheDocument();
    });
  });

  it("resolves /to/@example.com via DNS TXT and blocks on client-side key mismatch", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const fp = await computePublicKeyFingerprint(kp.publicKey);
    vi.mocked(api.resolveDomainInbox).mockResolvedValueOnce({
      domain: "example.com",
      inbox_id: INBOX_ID,
      fingerprint: fp,
      display_name: "Studio Inbox",
      key_exchange: "xwing-v1",
      public_key: kp.publicKey,
      is_accepting: true,
      requires_pin: false,
      unavailable_reason: null,
      max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    });

    const { unmount } = render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={["/to/@example.com"]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Studio Inbox/)).toBeInTheDocument();
      expect(screen.getByText(/example\.com/)).toBeInTheDocument();
    });
    expect(api.resolveDomainInbox).toHaveBeenCalledWith("example.com");
    unmount();

    vi.mocked(api.resolveDomainInbox).mockResolvedValueOnce({
      domain: "example.com",
      inbox_id: INBOX_ID,
      fingerprint: "WRONG_FINGERPRINT_0000",
      display_name: "Studio Inbox",
      key_exchange: "xwing-v1",
      public_key: kp.publicKey,
      is_accepting: true,
      requires_pin: false,
      unavailable_reason: null,
      max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    });

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={["/to/@example.com"]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/fingerprint|does not match/i);
    });
  });

  it("shows error when owner link fragments are missing", async () => {
    const testI18n = await createTestI18n();
    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}/owner`]}>
          <Routes>
            <Route path="/to/:inboxId/owner" element={<InboxOwnerPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/incomplete|fragment/i);
    });
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
  });

  it("decrypts and renders inbox file metadata on owner page", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const fileKey = await generateFileKey();
    const metaIv = generateIV();
    const fileIv = generateIV();
    const encMeta = await encryptMetadata(
      {
        filename: "contract.pdf",
        mimeType: "application/pdf",
        sizeBytes: 2048,
        senderName: "Dana",
        note: "Signed copy",
      },
      fileKey,
      metaIv,
    );
    const wrapped = await wrapFileKeyV2(fileKey, kp.publicKey, INBOX_ID);

    vi.mocked(api.getInboxOwnerFiles).mockResolvedValue({
      inbox: {
        inbox_id: INBOX_ID,
        display_name: "Voyo Inbox",
        tier: "free",
        key_exchange: "xwing-v1",
        public_key: kp.publicKey,
        is_paused: false,
        auto_paused_reason: null,
        requires_pin: false,
        file_count: 1,
        storage_used_bytes: 2048,
        max_files: 50,
        max_storage_bytes: 5 * 1024 * 1024 * 1024,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        file_ttl_days: 14,
        inactivity_days: 90,
        last_owner_seen_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      files: [
        {
          file_id: "b".repeat(32),
          key_exchange: "xwing-v1",
          encrypted_metadata: toBase64Url(encMeta),
          metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
          file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
          wrapped_file_key: wrapped.wrappedKey,
          kem_ciphertext: wrapped.kemCiphertext,
          wrapped_key_iv: wrapped.wrappedKeyIv,
          size_bytes: 2048,
          chunk_count: 1,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 86400_000).toISOString(),
        },
      ],
    });

    window.location.hash = `#sk=${kp.privateKeyFragment}&ot=${"x".repeat(43)}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}/owner`]}>
          <Routes>
            <Route path="/to/:inboxId/owner" element={<InboxOwnerPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("contract.pdf")).toBeInTheDocument();
      expect(screen.getByText(/Dana/)).toBeInTheDocument();
      expect(screen.getByText(/Signed copy/)).toBeInTheDocument();
    });
  });

  it("safely previews text/plain files inline and keeps settings collapsed by default", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const fileKey = await generateFileKey();
    const metaIv = generateIV();
    const fileIv = generateIV();
    const payload = new TextEncoder().encode("hello sealed preview");
    const encMeta = await encryptMetadata(
      {
        filename: "note.txt",
        mimeType: "text/plain",
        sizeBytes: payload.byteLength,
      },
      fileKey,
      metaIv,
    );
    const wrapped = await wrapFileKeyV2(fileKey, kp.publicKey, INBOX_ID);
    const plainStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload);
        controller.close();
      },
    });
    const encStream = encryptStream(plainStream, fileKey, fileIv);

    vi.mocked(api.getInboxOwnerFiles).mockResolvedValue({
      inbox: {
        inbox_id: INBOX_ID,
        display_name: "Voyo Inbox",
        tier: "free",
        key_exchange: "xwing-v1",
        public_key: kp.publicKey,
        is_paused: false,
        auto_paused_reason: null,
        requires_pin: false,
        file_count: 1,
        storage_used_bytes: payload.byteLength,
        max_files: 50,
        max_storage_bytes: 5 * 1024 * 1024 * 1024,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        file_ttl_days: 14,
        inactivity_days: 90,
        last_owner_seen_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      files: [
        {
          file_id: "c".repeat(32),
          key_exchange: "xwing-v1",
          encrypted_metadata: toBase64Url(encMeta),
          metadata_iv: toBase64Url(metaIv.buffer as ArrayBuffer),
          file_iv: toBase64Url(fileIv.buffer as ArrayBuffer),
          wrapped_file_key: wrapped.wrappedKey,
          kem_ciphertext: wrapped.kemCiphertext,
          wrapped_key_iv: wrapped.wrappedKeyIv,
          size_bytes: payload.byteLength,
          chunk_count: 1,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 86400_000).toISOString(),
        },
      ],
    });
    vi.mocked(api.getInboxOwnerFileBlob).mockResolvedValue(encStream);

    window.location.hash = `#sk=${kp.privateKeyFragment}&ot=${"y".repeat(43)}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}/owner`]}>
          <Routes>
            <Route path="/to/:inboxId/owner" element={<InboxOwnerPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const previewBtn = await screen.findByRole("button", { name: "Preview" });
    const settingsDetails = screen.getByText(/Inbox controls/i).closest("details");
    expect(settingsDetails).not.toBeNull();
    expect(settingsDetails).not.toHaveAttribute("open");

    fireEvent.click(previewBtn);

    await waitFor(() => {
      expect(screen.getByText("hello sealed preview")).toBeInTheDocument();
    });
  });

  it("decrypts incoming P2P knock banner, accepts to /p/:roomId#key=..., and dismisses knocks", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const roomId = "d".repeat(32);
    const masterKey = "e".repeat(43);
    const knockId = "f".repeat(32);
    const wrappedKnock = await wrapP2PKnock(
      {
        type: "p2p_knock_v1",
        roomId,
        masterKey,
        filename: "beam.zip",
        mimeType: "application/zip",
        sizeBytes: 12345,
        senderName: "Maya",
      },
      kp.publicKey,
      INBOX_ID,
    );

    vi.mocked(api.getInboxOwnerFiles).mockResolvedValue({
      inbox: {
        inbox_id: INBOX_ID,
        display_name: "Voyo Inbox",
        tier: "free",
        key_exchange: "xwing-v1",
        public_key: kp.publicKey,
        is_paused: false,
        auto_paused_reason: null,
        requires_pin: false,
        file_count: 0,
        storage_used_bytes: 0,
        max_files: 50,
        max_storage_bytes: 5 * 1024 * 1024 * 1024,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        file_ttl_days: 14,
        inactivity_days: 90,
        last_owner_seen_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      files: [],
    });
    vi.mocked(api.getInboxOwnerKnocks).mockResolvedValue({
      knocks: [
        {
          knock_id: knockId,
          key_exchange: "xwing-v1",
          kem_ciphertext: wrappedKnock.kemCiphertext,
          wrapped_key: wrappedKnock.wrappedKey,
          wrapped_key_iv: wrappedKnock.wrappedKeyIv,
          encrypted_payload: wrappedKnock.encryptedPayload,
          payload_iv: wrappedKnock.payloadIv,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 45_000).toISOString(),
        },
      ],
    });

    const ownerToken = "z".repeat(43);
    window.location.hash = `#sk=${kp.privateKeyFragment}&ot=${ownerToken}`;

    function P2PDestProbe() {
      const loc = useLocation();
      return <div data-testid="p2p-dest">{`${loc.pathname}${loc.hash}`}</div>;
    }

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}/owner`]}>
          <Routes>
            <Route path="/to/:inboxId/owner" element={<InboxOwnerPage />} />
            <Route path="/p/:roomId" element={<P2PDestProbe />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Incoming Direct P2P Beam")).toBeInTheDocument();
      expect(screen.getByText(/beam\.zip/)).toBeInTheDocument();
      expect(screen.getByText(/Maya/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Accept (P2P)" }));
    await waitFor(() => {
      expect(api.deleteInboxKnock).toHaveBeenCalledWith(INBOX_ID, knockId, ownerToken);
      expect(screen.getByTestId("p2p-dest")).toHaveTextContent(`/p/${roomId}#key=${masterKey}`);
    });
  });

  it("dismisses incoming P2P knock without navigating", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    const knockId = "0".repeat(32);
    const wrappedKnock = await wrapP2PKnock(
      {
        type: "p2p_knock_v1",
        roomId: "1".repeat(32),
        masterKey: "2".repeat(43),
        filename: "ignore.pdf",
        mimeType: "application/pdf",
        sizeBytes: 512,
      },
      kp.publicKey,
      INBOX_ID,
    );

    vi.mocked(api.getInboxOwnerFiles).mockResolvedValue({
      inbox: {
        inbox_id: INBOX_ID,
        display_name: "Voyo Inbox",
        tier: "free",
        key_exchange: "xwing-v1",
        public_key: kp.publicKey,
        is_paused: false,
        auto_paused_reason: null,
        requires_pin: false,
        file_count: 0,
        storage_used_bytes: 0,
        max_files: 50,
        max_storage_bytes: 5 * 1024 * 1024 * 1024,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        file_ttl_days: 14,
        inactivity_days: 90,
        last_owner_seen_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      files: [],
    });
    vi.mocked(api.getInboxOwnerKnocks).mockResolvedValue({
      knocks: [
        {
          knock_id: knockId,
          key_exchange: "xwing-v1",
          kem_ciphertext: wrappedKnock.kemCiphertext,
          wrapped_key: wrappedKnock.wrappedKey,
          wrapped_key_iv: wrappedKnock.wrappedKeyIv,
          encrypted_payload: wrappedKnock.encryptedPayload,
          payload_iv: wrappedKnock.payloadIv,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 45_000).toISOString(),
        },
      ],
    });

    const ownerToken = "w".repeat(43);
    window.location.hash = `#sk=${kp.privateKeyFragment}&ot=${ownerToken}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}/owner`]}>
          <Routes>
            <Route path="/to/:inboxId/owner" element={<InboxOwnerPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/ignore\.pdf/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(api.deleteInboxKnock).toHaveBeenCalledWith(INBOX_ID, knockId, ownerToken);
      expect(screen.queryByText(/ignore\.pdf/)).not.toBeInTheDocument();
    });
  });

  it("renders PairDevicePage with copy link and noindex", async () => {
    const testI18n = await createTestI18n();
    const pairId = "9".repeat(32);

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/pair/${pairId}`]}>
          <Routes>
            <Route path="/pair/:pairId" element={<PairDevicePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Pair your devices" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(/#k=/i);
    });
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
  });

  it("decrypts verified pairing offer on PairDevicePage and shows fallback link", async () => {
    const testI18n = await createTestI18n();
    const pairId = "9".repeat(32);
    const kp = await generateOwnerKeyPairV2();
    const fp = await computePublicKeyFingerprint(kp.publicKey);
    const pairKey = generatePairKey();
    const offer = await encryptPairPayload(
      {
        inboxId: INBOX_ID,
        displayName: "Voyo MacBook",
        publicKey: kp.publicKey,
        fingerprint: fp,
        origin: "https://sealdrop.io",
        requiresPin: false,
      },
      pairKey,
      "a",
    );
    vi.mocked(api.getPairSession).mockResolvedValueOnce({
      pair_id: pairId,
      encrypted_offer: offer.ciphertext,
      offer_iv: offer.iv,
      expires_at: new Date(Date.now() + 300_000).toISOString(),
    });
    window.location.hash = `#k=${pairKey}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/pair/${pairId}`]}>
          <Routes>
            <Route path="/pair/:pairId" element={<PairDevicePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Voyo MacBook")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Send a file via browser instead" })).toHaveAttribute(
        "href",
        `/to/${INBOX_ID}#fp=${fp}`,
      );
    });
  });

  it("shows expired error on PairDevicePage when session is 404", async () => {
    const testI18n = await createTestI18n();
    const pairId = "8".repeat(32);
    const pairKey = generatePairKey();
    vi.mocked(api.getPairSession).mockRejectedValueOnce(new ApiError("not_found", 404));
    window.location.hash = `#k=${pairKey}`;

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/pair/${pairId}`]}>
          <Routes>
            <Route path="/pair/:pairId" element={<PairDevicePage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/expired or was already used/i);
    });
  });

  it("shows dedicated retry error card on InboxUploadPage when initial load fails with 500", async () => {
    const testI18n = await createTestI18n();
    const kp = await generateOwnerKeyPairV2();
    vi.mocked(api.getPersonalInbox)
      .mockRejectedValueOnce(new ApiError("server_error", 500))
      .mockResolvedValueOnce({
        inbox_id: INBOX_ID,
        display_name: "Recovered Inbox",
        key_exchange: "xwing-v1",
        public_key: kp.publicKey,
        is_accepting: true,
        requires_pin: false,
        unavailable_reason: null,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
      });

    render(
      <I18nextProvider i18n={testI18n}>
        <MemoryRouter initialEntries={[`/to/${INBOX_ID}`]}>
          <Routes>
            <Route path="/to/:inboxId" element={<InboxUploadPage />} />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>,
    );

    const retryBtn = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByRole("button", { name: "Encrypt & send to inbox" })).not.toBeInTheDocument();

    fireEvent.click(retryBtn);
    await waitFor(() => {
      expect(screen.getByText(/Recovered Inbox/)).toBeInTheDocument();
    });
  });
});
