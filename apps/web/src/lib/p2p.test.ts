// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  P2P_CHUNK_SIZE_BYTES,
  P2P_FRAME_TYPE_CHUNK,
  P2P_FRAME_TYPE_CONTROL,
  decryptP2PControlFrame,
  deriveP2PRoomKeys,
  parseP2PFragment,
} from "@sealdrop/crypto";

const downloadMock = vi.hoisted(() => ({
  chunks: [] as Uint8Array[],
  streamCount: 0,
  failWith: null as Error | null,
}));

vi.mock("./format.js", () => ({
  downloadStream: async (
    _filename: string,
    stream: ReadableStream<Uint8Array>,
    options: { maxBytes?: number; onChunk?: (chunk: Uint8Array) => Promise<void> | void } = {},
  ) => {
    downloadMock.streamCount += 1;
    if (downloadMock.failWith) {
      throw downloadMock.failWith;
    }
    const reader = stream.getReader();
    let written = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = options.maxBytes === undefined ? value.byteLength : options.maxBytes - written;
      if (remaining <= 0) break;
      const chunk = value.byteLength > remaining ? value.slice(0, remaining) : value;
      written += chunk.byteLength;
      await options.onChunk?.(chunk);
      downloadMock.chunks.push(chunk.slice());
    }
  },
}));

import { startP2PReceiver, startP2PSender } from "./p2p.js";

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function makeTestFileBytes(chunkCount: number, tailBytes = 1024): Uint8Array<ArrayBuffer> {
  const total = (chunkCount - 1) * P2P_CHUNK_SIZE_BYTES + tailBytes;
  const buf = new Uint8Array(total) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < buf.byteLength; i++) {
    buf[i] = (i * 31 + 17) & 0xff;
  }
  return buf;
}

interface HubHarness {
  hostSockets: FakeWebSocket[];
  peerSockets: FakeWebSocket[];
  hostPcs: FakeRTCPeerConnection[];
  peerPcs: FakeRTCPeerConnection[];
  manifests: Array<{ seq: number; baseIv: string }>;
  accepts: Array<{ seq: number; resumeFromChunk?: number }>;
  eofs: Array<{ seq: number }>;
  acks: Array<{ seq: number; ok: boolean }>;
  cancels: Array<{ seq: number }>;
  closeReasons: Array<{ role: "host" | "peer" | null; code: number; reason: string }>;
  controlFramesSent: number[];
  roomId: string;
  hostToken: string;
  setMasterKey: (key: Uint8Array<ArrayBuffer>) => void;
  setDataChannelFilter: (fn: (from: "host" | "peer", data: Uint8Array, dc: FakeRTCDataChannel) => boolean) => void;
}

class FakeWebSocket {
  readyState = 0;
  role: "host" | "peer" | null = null;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  private readonly hub: InternalHub;

  constructor(_url: string, hub: InternalHub) {
    this.hub = hub;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }

  send(raw: string): void {
    this.hub.handleWsSend(this, raw);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    const role = this.role;
    this.hub.closeReasons.push({ role, code, reason });
    this.role = null;
    if (role && this.hub[role] === this) {
      this.hub[role] = null;
      const other = this.hub[role === "host" ? "peer" : "host"];
      if (code === 1000 && reason !== "connected" && reason !== "done") {
        other?.deliver({ type: "peer_left" });
        if (role === "host" && other) other.close(4001, "host_closed");
      } else if (code !== 1000) {
        other?.deliver({ type: "peer_disconnected" });
      }
    }
    queueMicrotask(() => this.onclose?.({ code, reason } as CloseEvent));
  }

  deliver(payload: Record<string, unknown>): void {
    if (this.readyState !== 1) return;
    queueMicrotask(() => {
      if (this.readyState === 1) {
        this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
      }
    });
  }
}

class FakeRTCDataChannel {
  label: string;
  binaryType = "arraybuffer";
  readyState: RTCDataChannelState = "connecting";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  peer: FakeRTCDataChannel | null = null;
  readonly side: "host" | "peer";
  private readonly hub: InternalHub;
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(label: string, side: "host" | "peer", hub: InternalHub) {
    this.label = label;
    this.side = side;
    this.hub = hub;
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  private emitEvent(type: string): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }

  open(): void {
    if (this.readyState === "open") return;
    this.readyState = "open";
    this.onopen?.();
    this.emitEvent("open");
  }

  send(data: Uint8Array | ArrayBuffer): void {
    if (this.readyState !== "open") throw new Error("DataChannel not open");
    const copy = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
    void this.hub.observeFrame(this.side, copy);
    if (!this.hub.shouldDeliver(this.side, copy, this)) return;
    const target = this.peer;
    if (!target || target.readyState !== "open") return;
    queueMicrotask(() => {
      if (target.readyState === "open") {
        target.onmessage?.({ data: copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) } as MessageEvent);
      }
    });
  }

  close(): void {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.onclose?.();
    this.emitEvent("close");
    if (this.peer && this.peer.readyState !== "closed") {
      const other = this.peer;
      queueMicrotask(() => other.close());
    }
  }
}

class FakeRTCPeerConnection {
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  offerOptions: RTCOfferOptions[] = [];
  side: "host" | "peer" | null = null;
  channel: FakeRTCDataChannel | null = null;
  private readonly hub: InternalHub;

  constructor(_config: RTCConfiguration, hub: InternalHub) {
    this.hub = hub;
  }

  createDataChannel(label: string): FakeRTCDataChannel {
    this.side = "host";
    const dc = new FakeRTCDataChannel(label, "host", this.hub);
    this.channel = dc;
    this.hub.hostPcs.push(this);
    return dc;
  }

  async createOffer(options: RTCOfferOptions = {}): Promise<RTCSessionDescriptionInit> {
    this.offerOptions.push(options);
    return {
      type: "offer",
      sdp: options.iceRestart ? `offer-ice-restart-${this.offerOptions.length}` : `offer-initial-${this.offerOptions.length}`,
    };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: `answer-for-${this.remoteDescription?.sdp ?? "none"}` };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    if (desc.type === "offer") {
      this.side = "peer";
      if (!this.hub.peerPcs.includes(this)) this.hub.peerPcs.push(this);
      const isRestart = typeof desc.sdp === "string" && desc.sdp.includes("ice-restart");
      if (!isRestart && !this.channel) {
        const hostPc = this.hub.hostPcs[this.hub.hostPcs.length - 1];
        if (hostPc?.channel) {
          const peerDc = new FakeRTCDataChannel(hostPc.channel.label, "peer", this.hub);
          this.channel = peerDc;
          hostPc.channel.peer = peerDc;
          peerDc.peer = hostPc.channel;
          queueMicrotask(() => {
            this.ondatachannel?.({ channel: peerDc } as unknown as RTCDataChannelEvent);
            this.setConnectionState("connected", "connected");
            hostPc.setConnectionState("connected", "connected");
            hostPc.channel?.open();
            peerDc.open();
          });
        }
      } else if (isRestart) {
        const hostPc = this.hub.hostPcs[this.hub.hostPcs.length - 1];
        queueMicrotask(() => {
          this.setConnectionState("connected", "connected");
          hostPc?.setConnectionState("connected", "connected");
        });
      }
    }
  }

  async addIceCandidate(_cand: RTCIceCandidateInit): Promise<void> {}

  setConnectionState(conn: RTCPeerConnectionState, ice: RTCIceConnectionState = "connected"): void {
    this.connectionState = conn;
    this.iceConnectionState = ice;
    this.onconnectionstatechange?.();
    this.oniceconnectionstatechange?.();
  }

  close(): void {
    this.connectionState = "closed";
    this.iceConnectionState = "closed";
    this.signalingState = "closed";
    this.channel?.close();
  }
}

interface InternalHub extends HubHarness {
  host: FakeWebSocket | null;
  peer: FakeWebSocket | null;
  handleWsSend: (sock: FakeWebSocket, raw: string) => void;
  observeFrame: (from: "host" | "peer", data: Uint8Array) => Promise<void>;
  shouldDeliver: (from: "host" | "peer", data: Uint8Array, dc: FakeRTCDataChannel) => boolean;
}

function createHub(): HubHarness {
  let dataKey: CryptoKey | null = null;
  let deliverFilter: (from: "host" | "peer", data: Uint8Array, dc: FakeRTCDataChannel) => boolean = () => true;
  const hub: InternalHub = {
    roomId: "d".repeat(32),
    hostToken: "h".repeat(43),
    host: null,
    peer: null,
    hostSockets: [],
    peerSockets: [],
    hostPcs: [],
    peerPcs: [],
    manifests: [],
    accepts: [],
    eofs: [],
    acks: [],
    cancels: [],
    closeReasons: [],
    controlFramesSent: [],
    setMasterKey(key) {
      void deriveP2PRoomKeys(key, hub.roomId).then((keys) => {
        dataKey = keys.dataKey;
      });
    },
    setDataChannelFilter(fn) {
      deliverFilter = fn;
    },
    shouldDeliver(from, data, dc) {
      return deliverFilter(from, data, dc);
    },
    async observeFrame(_from, data) {
      if (data[0] !== P2P_FRAME_TYPE_CONTROL || !dataKey) return;
      const decoded = await decryptP2PControlFrame<Record<string, unknown>>(data, dataKey, hub.roomId);
      hub.controlFramesSent.push(decoded.seq);
      if (decoded.payload.type === "manifest") {
        const m = decoded.payload.manifest as { baseIv: string };
        hub.manifests.push({ seq: decoded.seq, baseIv: m.baseIv });
      } else if (decoded.payload.type === "accept") {
        hub.accepts.push({
          seq: decoded.seq,
          ...(typeof decoded.payload.resumeFromChunk === "number"
            ? { resumeFromChunk: decoded.payload.resumeFromChunk }
            : {}),
        });
      } else if (decoded.payload.type === "eof") {
        hub.eofs.push({ seq: decoded.seq });
      } else if (decoded.payload.type === "ack") {
        hub.acks.push({ seq: decoded.seq, ok: Boolean(decoded.payload.ok) });
      } else if (decoded.payload.type === "cancel") {
        hub.cancels.push({ seq: decoded.seq });
      }
    },
    handleWsSend(sock, raw) {
      const msg = JSON.parse(raw) as Record<string, unknown>;
      if (msg.type === "auth") {
        const role = msg.role as "host" | "peer";
        sock.role = role;
        hub[role] = sock;
        if (role === "host") hub.hostSockets.push(sock);
        else hub.peerSockets.push(sock);
        sock.deliver({ type: "authed", role, ice_servers: [] });
        if (hub.host && hub.peer) {
          hub.host.deliver({ type: "peer_ready" });
          hub.peer.deliver({ type: "host_ready" });
        }
        return;
      }
      if (msg.type === "ping") {
        sock.deliver({ type: "pong" });
        return;
      }
      if (msg.type === "signal" && sock.role) {
        const other = hub[sock.role === "host" ? "peer" : "host"];
        other?.deliver({
          type: "signal",
          from: sock.role,
          seq: msg.seq,
          iv: msg.iv,
          ct: msg.ct,
        });
      }
    },
  };

  vi.stubGlobal("WebSocket", class extends FakeWebSocket {
    constructor(url: string) {
      super(url, hub);
    }
  });
  vi.stubGlobal("RTCPeerConnection", class extends FakeRTCPeerConnection {
    constructor(config: RTCConfiguration) {
      super(config, hub);
    }
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    room_id: hub.roomId,
    host_token: hub.hostToken,
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    ice_servers: [],
  }, { status: 201 })));

  return hub;
}

beforeEach(() => {
  downloadMock.chunks = [];
  downloadMock.streamCount = 0;
  downloadMock.failWith = null;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Web Direct P2P network-switch resilience", () => {
  it("survives transient disconnected state via ICE restart and receiver ice_restart_request", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(4, 2048);
    const file = new File([fileBytes], "restart.bin", { type: "application/octet-stream" });

    let chunkSent = 0;
    let triggeredSenderDrop = false;
    let triggeredPeerRequest = false;
    const senderStates: string[] = [];
    const receiverStates: string[] = [];
    let senderVerified: boolean | null = null;
    let receiverVerified: boolean | null = null;
    const senderErrors: string[] = [];
    const receiverErrors: string[] = [];

    hub.setDataChannelFilter((from, data) => {
      if (from === "host" && data[0] === P2P_FRAME_TYPE_CHUNK) {
        chunkSent += 1;
        if (chunkSent === 1 && !triggeredSenderDrop) {
          triggeredSenderDrop = true;
          queueMicrotask(() => {
            hub.hostPcs[0]?.setConnectionState("disconnected", "disconnected");
            window.dispatchEvent(new Event("online"));
          });
        } else if (chunkSent === 2 && !triggeredPeerRequest) {
          triggeredPeerRequest = true;
          queueMicrotask(() => {
            hub.peerPcs[0]?.setConnectionState("failed", "failed");
          });
        }
      }
      return true;
    });

    let link = "";
    const sender = startP2PSender({
      file,
      onState: (s) => senderStates.push(s),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: (v) => { senderVerified = v; },
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    const receiver = startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: (s) => receiverStates.push(s),
      onManifest: (_m, accept) => { void accept(); },
      onProgress: vi.fn(),
      onComplete: (v) => { receiverVerified = v; },
      onError: (e) => receiverErrors.push(e),
    });

    await vi.waitFor(() => expect(senderVerified).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(receiverVerified).toBe(true), { timeout: 5000 });

    expect(senderErrors).toEqual([]);
    expect(receiverErrors).toEqual([]);
    expect(senderStates).toContain("reconnecting");
    expect(receiverStates).toContain("reconnecting");
    expect(hub.hostPcs[0]!.offerOptions.some((o) => o.iceRestart === true)).toBe(true);
    expect(hub.hostPcs[0]!.offerOptions.filter((o) => o.iceRestart === true).length).toBeGreaterThanOrEqual(2);
    expect(hub.hostPcs.length).toBe(1); // stayed on same RTCPeerConnection
    expect(downloadMock.streamCount).toBe(1);
    expect(concatBytes(downloadMock.chunks)).toEqual(fileBytes);

    sender.cancel();
    receiver.cancel();
  });

  it("resumes mid-transfer via chunk-level resumeFromChunk without double-hashing into the same ReadableStream", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(4, 1500);
    const file = new File([fileBytes], "resume.bin", { type: "application/octet-stream" });

    let dropped = false;
    let hostChunkCount = 0;
    const senderErrors: string[] = [];
    const receiverErrors: string[] = [];
    let senderVerified: boolean | null = null;
    let receiverVerified: boolean | null = null;

    hub.setDataChannelFilter((from, data, dc) => {
      if (from === "host" && data[0] === P2P_FRAME_TYPE_CHUNK && !dropped) {
        hostChunkCount += 1;
        // Deliver chunks 0 and 1, then drop chunks 2 and 3 in-flight and kill DC #0!
        if (hostChunkCount === 3) {
          return false;
        }
        if (hostChunkCount === 4) {
          dropped = true;
          queueMicrotask(() => dc.close());
          return false;
        }
      }
      return true;
    });

    let link = "";
    startP2PSender({
      file,
      onState: vi.fn(),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: (v) => { senderVerified = v; },
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: vi.fn(),
      onManifest: (_m, accept) => { void accept(); },
      onProgress: vi.fn(),
      onComplete: (v) => { receiverVerified = v; },
      onError: (e) => receiverErrors.push(e),
    });

    await vi.waitFor(() => expect(senderVerified).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(receiverVerified).toBe(true), { timeout: 5000 });

    expect(senderErrors).toEqual([]);
    expect(receiverErrors).toEqual([]);
    expect(hub.hostPcs.length).toBe(2);
    expect(hub.manifests.length).toBe(2);
    expect(hub.manifests[0]!.seq).toBe(0);
    expect(hub.manifests[1]!.seq).toBe(4);
    expect(hub.manifests[1]!.baseIv).not.toBe(hub.manifests[0]!.baseIv);
    expect(hub.accepts.map((a) => [a.seq, a.resumeFromChunk])).toEqual([
      [1, undefined],
      [5, 2],
    ]);
    expect(hub.eofs.map((e) => e.seq)).toEqual([6]);
    expect(hub.acks.map((a) => [a.seq, a.ok])).toEqual([[7, true]]);
    expect(downloadMock.streamCount).toBe(1);
    expect(concatBytes(downloadMock.chunks)).toEqual(fileBytes);
  });

  it("handles EOF drop after all chunks arrived by resuming at resumeFromChunk === chunkCount", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(2, 512);
    const file = new File([fileBytes], "eof-drop.bin", { type: "application/octet-stream" });

    let droppedEof = false;
    let senderVerified: boolean | null = null;
    let receiverVerified: boolean | null = null;
    const senderErrors: string[] = [];
    const receiverErrors: string[] = [];

    hub.setDataChannelFilter((from, data, dc) => {
      if (from === "host" && data[0] === P2P_FRAME_TYPE_CONTROL && !droppedEof && hub.accepts.length === 1) {
        droppedEof = true;
        queueMicrotask(() => dc.close());
        return false;
      }
      return true;
    });

    let link = "";
    startP2PSender({
      file,
      onState: vi.fn(),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: (v) => { senderVerified = v; },
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: vi.fn(),
      onManifest: (_m, accept) => { void accept(); },
      onProgress: vi.fn(),
      onComplete: (v) => { receiverVerified = v; },
      onError: (e) => receiverErrors.push(e),
    });

    await vi.waitFor(() => expect(senderVerified).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(receiverVerified).toBe(true), { timeout: 5000 });

    expect(senderErrors).toEqual([]);
    expect(receiverErrors).toEqual([]);
    expect(hub.accepts[1]).toEqual({ seq: 5, resumeFromChunk: 2 });
    // observeFrame records EOF seq 2 before shouldDeliver drops it, followed by resumed EOF seq 6
    expect(hub.eofs.map((e) => e.seq)).toEqual([2, 6]);
    expect(downloadMock.streamCount).toBe(1);
    expect(concatBytes(downloadMock.chunks)).toEqual(fileBytes);
  });

  it("does not abort a healthy DataChannel when signaling room expires with close code 4008", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(2, 256);
    const file = new File([fileBytes], "healthy.bin", { type: "application/octet-stream" });

    let expiredSent = false;
    let senderVerified: boolean | null = null;
    let receiverVerified: boolean | null = null;
    const senderErrors: string[] = [];
    const receiverErrors: string[] = [];

    hub.setDataChannelFilter((from, data) => {
      if (from === "host" && data[0] === P2P_FRAME_TYPE_CHUNK && !expiredSent) {
        expiredSent = true;
        hub.hostSockets[0]?.close(4008, "expired");
        hub.peerSockets[0]?.close(4008, "expired");
      }
      return true;
    });

    let link = "";
    startP2PSender({
      file,
      onState: vi.fn(),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: (v) => { senderVerified = v; },
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: vi.fn(),
      onManifest: (_m, accept) => { void accept(); },
      onProgress: vi.fn(),
      onComplete: (v) => { receiverVerified = v; },
      onError: (e) => receiverErrors.push(e),
    });

    await vi.waitFor(() => expect(senderVerified).toBe(true), { timeout: 5000 });
    await vi.waitFor(() => expect(receiverVerified).toBe(true), { timeout: 5000 });

    expect(expiredSent).toBe(true);
    expect(senderErrors).toEqual([]);
    expect(receiverErrors).toEqual([]);
    expect(concatBytes(downloadMock.chunks)).toEqual(fileBytes);
  });

  it("bounds receiver initial-connect retries on 1006 and fails with p2p_room_not_found", async () => {
    const attempts: FakeCloseWs[] = [];
    class FakeCloseWs {
      readyState = 0;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      send = vi.fn();
      close = vi.fn(() => { this.readyState = 3; });
      constructor(_url: string) {
        attempts.push(this);
        queueMicrotask(() => {
          this.readyState = 3;
          this.onerror?.(new Event("error"));
          this.onclose?.({ code: 1006, reason: "" } as CloseEvent);
        });
      }
    }
    vi.stubGlobal("WebSocket", FakeCloseWs);

    const states: string[] = [];
    const errors: string[] = [];
    const receiver = startP2PReceiver({
      roomId: "e".repeat(32),
      masterKey: new Uint8Array(32).fill(5) as Uint8Array<ArrayBuffer>,
      onState: (s) => states.push(s),
      onManifest: vi.fn(),
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError: (e) => errors.push(e),
    });

    try {
      await vi.waitFor(() => expect(errors).toEqual(["p2p_room_not_found"]), { timeout: 6000 });
    } finally {
      receiver.cancel();
    }

    expect(attempts.length).toBe(3);
    expect(states).toContain("error");
  }, 8000);

  it("awaits preparedWritable before accepting, handles AbortError cleanly, and cancels over DataChannel", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(1, 256);
    const file = new File([fileBytes], "picker.bin", { type: "application/octet-stream" });

    const senderErrors: string[] = [];
    const receiverStates: string[] = [];
    let link = "";
    startP2PSender({
      file,
      onState: vi.fn(),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    let capturedAccept: ((pw?: Promise<{ write(d: Uint8Array): Promise<void>; close(): Promise<void> }>) => Promise<void>) | null = null;
    const receiver = startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: (s) => receiverStates.push(s),
      onManifest: (_m, accept) => { capturedAccept = accept; },
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError: vi.fn(),
    });

    await vi.waitFor(() => expect(capturedAccept).not.toBeNull());

    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    await capturedAccept!(Promise.reject(abortErr));
    expect(receiverStates).not.toContain("receiving");
    expect(hub.accepts).toEqual([]);

    receiver.cancel();
    await vi.waitFor(() => expect(hub.cancels.length).toBe(1));
    await vi.waitFor(() => expect(senderErrors).toHaveLength(1));
    expect(["p2p_cancelled", "p2p_peer_left"]).toContain(senderErrors[0]);
    expect(hub.closeReasons.some((c) => c.role === "peer" && c.reason === "cancel")).toBe(true);
    expect(hub.closeReasons.some((c) => c.role === "host" && c.reason === "error")).toBe(true);
  });

  it("handles DownloadTooLargeForMemoryError in downloadPromise and closes WS with error", async () => {
    const hub = createHub();
    const fileBytes = makeTestFileBytes(1, 256);
    const file = new File([fileBytes], "huge.bin", { type: "application/octet-stream" });

    const tooLargeErr = Object.assign(new Error("too large"), { name: "DownloadTooLargeForMemoryError" });
    downloadMock.failWith = tooLargeErr;

    const receiverErrors: string[] = [];
    const senderErrors: string[] = [];
    let link = "";
    startP2PSender({
      file,
      onState: vi.fn(),
      onLinkReady: (l) => { link = l; },
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError: (e) => senderErrors.push(e),
    });

    await vi.waitFor(() => expect(link).toContain(`/p/${hub.roomId}#key=`));
    const masterKey = parseP2PFragment(new URL(link).hash)!;
    hub.setMasterKey(masterKey);

    startP2PReceiver({
      roomId: hub.roomId,
      masterKey,
      onState: vi.fn(),
      onManifest: (_m, accept) => { void accept(); },
      onProgress: vi.fn(),
      onComplete: vi.fn(),
      onError: (e) => receiverErrors.push(e),
    });

    await vi.waitFor(() => expect(receiverErrors).toEqual(["p2p_download_too_large"]), { timeout: 5000 });
    expect(hub.closeReasons.some((c) => c.role === "peer" && c.reason === "error")).toBe(true);
    await vi.waitFor(() => expect(senderErrors).toEqual(["p2p_peer_left"]), { timeout: 5000 });
  });
});
