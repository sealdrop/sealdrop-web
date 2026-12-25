import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";

const INBOX_ID = "a".repeat(32);
const FILE_ID = "b".repeat(32);

interface StoredInboxFile {
  file_id: string;
  key_exchange: string;
  encrypted_metadata: string;
  metadata_iv: string;
  file_iv: string;
  wrapped_file_key: string;
  kem_ciphertext: string;
  wrapped_key_iv: string;
  size_bytes: number;
  chunk_count: number;
  created_at: string;
  expires_at: string;
  blobBytes: Buffer;
}

/**
 * Full Personal Sealed Inbox round trip using real in-browser X-Wing / AES-GCM crypto:
 * blank-PIN validation -> create inbox -> upload with sender name, note & PIN ->
 * owner list + inline preview + download with verified SHA-256 -> pause/resume ->
 * rename -> burn inbox.
 */
test("personal inbox: PIN validation, create, upload, preview, verified download, settings, and burn", async ({ page }) => {
  await page.addInitScript(() => {
    const saved: Array<{ suggestedName: string; chunks: number[][] }> = [];
    (window as unknown as { __savedFiles: typeof saved }).__savedFiles = saved;
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async (opts?: { suggestedName?: string }) => {
      const entry = { suggestedName: opts?.suggestedName ?? "", chunks: [] as number[][] };
      saved.push(entry);
      return {
        async createWritable() {
          return {
            async write(chunk: Uint8Array) {
              entry.chunks.push(Array.from(chunk));
            },
            async close() {},
          };
        },
      };
    };
  });

  let displayName = "Voyo's Drop Box";
  let publicKey = "";
  let keyExchange = "xwing-v1";
  let requiresPin = false;
  let isPaused = false;
  let burned = false;
  let createdPin: string | undefined;
  let capturedInitPinHeader: string | undefined;
  const files: StoredInboxFile[] = [];
  const createdAt = new Date().toISOString();

  const buildOwnerStatus = () => ({
    inbox_id: INBOX_ID,
    display_name: displayName,
    tier: "free" as const,
    key_exchange: keyExchange,
    public_key: publicKey,
    is_paused: isPaused,
    auto_paused_reason: null,
    requires_pin: requiresPin,
    file_count: files.length,
    storage_used_bytes: files.reduce((sum, f) => sum + f.size_bytes, 0),
    max_files: 50,
    max_storage_bytes: 5 * 1024 * 1024 * 1024,
    max_file_size_bytes: 2 * 1024 * 1024 * 1024,
    file_ttl_days: 14,
    inactivity_days: 90,
    last_owner_seen_at: createdAt,
    created_at: createdAt,
  });

  await page.route("**/api/inbox/create", async (route) => {
    const body = route.request().postDataJSON() as {
      public_key: string;
      key_exchange: string;
      display_name: string;
      upload_pin?: string;
    };
    publicKey = body.public_key;
    keyExchange = body.key_exchange;
    displayName = body.display_name;
    createdPin = body.upload_pin;
    requiresPin = Boolean(body.upload_pin);

    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        inbox_id: INBOX_ID,
        tier: "free",
        max_files: 50,
        max_storage_bytes: 5 * 1024 * 1024 * 1024,
        max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        file_ttl_days: 14,
        inactivity_days: 90,
        created_at: createdAt,
      }),
    });
  });

  await page.route(`**/api/inbox/${INBOX_ID}`, async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      if (burned) {
        await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          inbox_id: INBOX_ID,
          display_name: displayName,
          key_exchange: keyExchange,
          public_key: publicKey,
          is_accepting: !isPaused,
          requires_pin: requiresPin,
          unavailable_reason: isPaused ? "paused" : null,
          max_file_size_bytes: 2 * 1024 * 1024 * 1024,
        }),
      });
      return;
    }

    if (method === "PATCH") {
      const body = route.request().postDataJSON() as { display_name?: string; is_paused?: boolean };
      if (body.display_name !== undefined) displayName = body.display_name;
      if (body.is_paused !== undefined) isPaused = body.is_paused;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ inbox: buildOwnerStatus() }),
      });
      return;
    }

    if (method === "DELETE") {
      burned = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }

    await route.abort();
  });

  await page.route(`**/api/inbox/${INBOX_ID}/files/init`, async (route) => {
    capturedInitPinHeader = route.request().headers()["x-inbox-pin"];
    const body = route.request().postDataJSON() as Omit<StoredInboxFile, "file_id" | "created_at" | "expires_at" | "blobBytes">;
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    files.push({
      file_id: FILE_ID,
      ...body,
      created_at: new Date().toISOString(),
      expires_at: expiresAt,
      blobBytes: Buffer.alloc(0),
    });
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ file_id: FILE_ID, expires_at: expiresAt }),
    });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/files/${FILE_ID}/upload-status`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ part_count: 1, uploaded_parts: [] }),
    });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/files/${FILE_ID}/part/0`, async (route) => {
    const f = files.find((item) => item.file_id === FILE_ID);
    if (f) f.blobBytes = route.request().postDataBuffer() ?? Buffer.alloc(0);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/files/${FILE_ID}/complete`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/owner/files`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        inbox: buildOwnerStatus(),
        files: files.map(({ blobBytes: _unused, ...record }) => record),
      }),
    });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/owner/files/${FILE_ID}/blob`, async (route) => {
    const f = files.find((item) => item.file_id === FILE_ID);
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: f?.blobBytes ?? Buffer.alloc(0),
    });
  });

  await page.route(`**/api/inbox/${INBOX_ID}/owner/knocks`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ knocks: [] }),
    });
  });

  // 1. Validate blank PIN when "Require an upload PIN" is checked
  await page.goto("/receive");
  await page.getByRole("tab", { name: "Personal Sealed Inbox" }).click();
  await page.getByLabel("Inbox display name").fill("Voyo's Drop Box");
  await page.getByLabel("Require an upload PIN").check();

  const createBtn = page.getByRole("button", { name: "Create Personal Inbox" });
  await expect(createBtn).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("4–32");

  // Fill valid PIN and create inbox
  await page.getByLabel(/Optional upload PIN/i).fill("4821");
  await expect(createBtn).toBeEnabled();
  await createBtn.click();

  await expect(page.getByRole("heading", { name: "Your Personal Sealed Inbox is ready" })).toBeVisible();
  expect(createdPin).toBe("4821");
  expect(keyExchange).toBe("xwing-v1");
  expect(publicKey.length).toBeGreaterThan(1000);

  const links = await page.locator(".link-box__url").allTextContents();
  expect(links.length).toBe(2);
  const publicUrl = new URL(links[0]!);
  const ownerUrl = new URL(links[1]!);
  expect(publicUrl.pathname).toBe(`/to/${INBOX_ID}`);
  expect(publicUrl.hash).toMatch(/^#fp=/);
  expect(ownerUrl.pathname).toBe(`/to/${INBOX_ID}/owner`);
  expect(ownerUrl.hash).toMatch(/^#sk=xwing-v1\..+&ot=/);

  // 2. Upload a file via InboxUploadPage (with sender name, note, & PIN)
  const payloadText = "Personal Sealed Inbox E2E payload\n".repeat(40);
  const payloadBuffer = Buffer.from(payloadText, "utf8");
  const expectedSha256 = createHash("sha256").update(payloadBuffer).digest("hex");

  await page.goto(publicUrl.pathname + publicUrl.hash);
  await expect(page.getByRole("heading", { name: /Voyo's Drop Box/ })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "sealed-note.txt",
    mimeType: "text/plain",
    buffer: payloadBuffer,
  });
  await page.getByLabel("Your name (optional, encrypted)").fill("Dana");
  await page.getByLabel("Note (optional, encrypted)").fill("Hello from E2E");
  await page.getByLabel("Upload PIN").fill("4821");
  await page.getByRole("button", { name: "Encrypt & send to inbox" }).click();

  await expect(page.getByRole("heading", { name: "Sealed & delivered" })).toBeVisible();
  expect(capturedInitPinHeader).toBe("4821");
  expect(files).toHaveLength(1);
  expect(files[0]!.blobBytes.byteLength).toBeGreaterThan(0);

  // 3. Open InboxOwnerPage: decrypted list + inline preview + SHA-256 verified download
  await page.goto(ownerUrl.pathname + ownerUrl.hash);
  await expect(page.getByRole("heading", { name: "Voyo's Drop Box" })).toBeVisible();
  await expect(page.getByText("sealed-note.txt")).toBeVisible();
  await expect(page.getByText(/Dana/)).toBeVisible();
  await expect(page.getByText(/Hello from E2E/)).toBeVisible();

  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.locator("pre.preview-text")).toContainText("Personal Sealed Inbox E2E payload");

  await page.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

  const savedFiles = await page.evaluate(
    () => (window as unknown as { __savedFiles: Array<{ suggestedName: string; chunks: number[][] }> }).__savedFiles,
  );
  expect(savedFiles).toHaveLength(1);
  expect(savedFiles[0]!.suggestedName).toBe("sealed-note.txt");
  const downloadedBytes = Buffer.from(savedFiles[0]!.chunks.flat());
  expect(downloadedBytes.equals(payloadBuffer)).toBe(true);
  expect(createHash("sha256").update(downloadedBytes).digest("hex")).toBe(expectedSha256);

  // 4. Pause / Resume, Rename, and Burn inbox
  await page.getByText("Inbox controls").click();
  await page.getByRole("button", { name: "Pause inbox" }).click();
  await expect(page.getByRole("button", { name: "Resume inbox" })).toBeVisible();
  await page.getByRole("button", { name: "Resume inbox" }).click();
  await expect(page.getByRole("button", { name: "Pause inbox" })).toBeVisible();

  await page.getByLabel("Display name").fill("Renamed Inbox");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Renamed Inbox" })).toBeVisible();

  await page.getByRole("button", { name: "Burn inbox permanently" }).click();
  await page.getByRole("button", { name: "Yes, burn inbox" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(burned).toBe(true);
});
