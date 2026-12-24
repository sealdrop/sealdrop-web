// @vitest-environment jsdom
import { readFileSync } from "fs";
import { resolve } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18n from "i18next";
import {
  computePublicKeyFingerprint,
  encryptMetadata,
  generateFileKey,
  generateIV,
  generateOwnerKeyPairV2,
  toBase64Url,
  wrapFileKeyV2,
} from "@sealdrop/crypto";
import { InboxUploadPage } from "./InboxUploadPage.js";
import { InboxOwnerPage } from "./InboxOwnerPage.js";

vi.mock("../lib/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api.js")>();
  return {
    ...actual,
    getPersonalInbox: vi.fn(),
    resolveDomainInbox: vi.fn(),
    getInboxOwnerFiles: vi.fn(),
  };
});

import * as api from "../lib/api.js";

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
});
