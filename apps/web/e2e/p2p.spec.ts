import { expect, test, type WebSocketRoute } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";

function sha256Base64Url(value: string): string {
  return createHash("sha256")
    .update(value, "utf8")
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Two-context real WebRTC DataChannel double-encrypted file transfer bridged by
 * an in-memory `routeWebSocket` relay emulating `P2PSignalingRoom`.
 */
test("p2p: transfers encrypted file between two real browser contexts with verified SHA-256", async ({ browser }) => {
  const roomId = "c".repeat(32);
  const hostToken = randomBytes(32)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const hostTokenHash = sha256Base64Url(hostToken);
  let joinTokenHash = "";

  const peers: { host: WebSocketRoute | null; peer: WebSocketRoute | null } = {
    host: null,
    peer: null,
  };

  const attachRelay = (ws: WebSocketRoute) => {
    let role: "host" | "peer" | null = null;
    ws.onMessage((raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        ws.close({ code: 4000, reason: "invalid_json" });
        return;
      }

      if (msg["type"] === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }

      if (msg["type"] === "auth") {
        const requestedRole = msg["role"];
        const token = msg["token"];
        if ((requestedRole !== "host" && requestedRole !== "peer") || typeof token !== "string") {
          ws.close({ code: 4003, reason: "unauthorized" });
          return;
        }
        const providedHash = sha256Base64Url(token);
        const expectedHash = requestedRole === "host" ? hostTokenHash : joinTokenHash;
        if (!expectedHash || providedHash !== expectedHash) {
          ws.close({ code: 4003, reason: "unauthorized" });
          return;
        }
        role = requestedRole;
        peers[role] = ws;
        ws.send(JSON.stringify({ type: "authed", role, ice_servers: [] }));
        if (peers.host && peers.peer) {
          peers.host.send(JSON.stringify({ type: "peer_ready" }));
          peers.peer.send(JSON.stringify({ type: "host_ready" }));
        }
        return;
      }

      if (msg["type"] === "signal" && role) {
        const other = peers[role === "host" ? "peer" : "host"];
        other?.send(JSON.stringify({
          type: "signal",
          from: role,
          seq: msg["seq"],
          iv: msg["iv"],
          ct: msg["ct"],
        }));
      }
    });

    ws.onClose((code, reason) => {
      if (role && peers[role] === ws) {
        peers[role] = null;
        const other = peers[role === "host" ? "peer" : "host"];
        if (code === 1000 && (reason === "cancel" || reason === "error")) {
          other?.send(JSON.stringify({ type: "peer_left" }));
          if (role === "host" && other) {
            other.close({ code: 4001, reason: "host_closed" });
          }
        }
      }
    });
  };

  const senderContext = await browser.newContext();
  const receiverContext = await browser.newContext();

  try {
    await senderContext.routeWebSocket(`**/api/p2p/rooms/${roomId}/ws`, attachRelay);
    await receiverContext.routeWebSocket(`**/api/p2p/rooms/${roomId}/ws`, attachRelay);

    await senderContext.route("**/api/p2p/rooms", async (route) => {
      const body = route.request().postDataJSON() as { join_token_hash: string };
      joinTokenHash = body.join_token_hash;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          room_id: roomId,
          host_token: hostToken,
          expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          ice_servers: [],
        }),
      });
    });

    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();

    await receiverPage.addInitScript(() => {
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

    const fileBytes = randomBytes(96 * 1024);
    const expectedSha256 = createHash("sha256").update(fileBytes).digest("hex");

    await senderPage.goto("/send");
    await senderPage.getByRole("radio", { name: "Direct P2P (beta)" }).click();
    await senderPage.locator('input[type="file"]').setInputFiles({
      name: "webrtc-e2e.bin",
      mimeType: "application/octet-stream",
      buffer: fileBytes,
    });
    await senderPage.getByRole("button", { name: "Start Direct P2P link" }).click();

    await expect(senderPage.locator(".link-box__url")).toBeVisible();
    const p2pLink = await senderPage.locator(".link-box__url").textContent();
    expect(p2pLink).toContain(`/p/${roomId}#key=`);

    await receiverPage.goto(p2pLink!);
    await expect(receiverPage.getByRole("heading", { name: "Direct P2P file transfer" })).toBeVisible();
    await receiverPage.getByRole("button", { name: "Connect to sender" }).click();

    await expect(receiverPage.getByRole("button", { name: "Accept & save file" })).toBeVisible({ timeout: 15_000 });
    await receiverPage.getByRole("button", { name: "Accept & save file" }).click();

    await expect(receiverPage.getByRole("heading", { name: "Transfer complete" })).toBeVisible({ timeout: 15_000 });
    await expect(receiverPage.getByText("Integrity verified — the file matches what was sent.")).toBeVisible();

    await expect(senderPage.getByText("Transfer complete")).toBeVisible({ timeout: 15_000 });
    await expect(senderPage.getByText("Integrity verified — the file matches what was sent.")).toBeVisible();

    const savedFiles = await receiverPage.evaluate(
      () => (window as unknown as { __savedFiles: Array<{ suggestedName: string; chunks: number[][] }> }).__savedFiles,
    );
    expect(savedFiles).toHaveLength(1);
    expect(savedFiles[0]!.suggestedName).toBe("webrtc-e2e.bin");
    const receivedBytes = Buffer.from(savedFiles[0]!.chunks.flat());
    expect(receivedBytes.equals(fileBytes)).toBe(true);
    expect(createHash("sha256").update(receivedBytes).digest("hex")).toBe(expectedSha256);
  } finally {
    await senderContext.close();
    await receiverContext.close();
  }
});

test("p2p: dead/missing room fails cleanly within timeout without infinite reconnect loop", async ({ page }) => {
  const deadRoomId = "d".repeat(32);
  const key = randomBytes(32)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  let wsAttempts = 0;
  await page.routeWebSocket(`**/api/p2p/rooms/${deadRoomId}/ws`, (ws) => {
    wsAttempts += 1;
    ws.close({ code: 1011, reason: "not_found" });
  });

  await page.goto(`/p/${deadRoomId}#key=${key}`);
  await expect(page.getByRole("heading", { name: "Direct P2P file transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Connect to sender" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "This Direct P2P link has expired or does not exist. Ask the sender for a new link.",
    { timeout: 10_000 },
  );
  expect(wsAttempts).toBe(3);
});
