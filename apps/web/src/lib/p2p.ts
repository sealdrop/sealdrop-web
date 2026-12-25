import {
  P2P_CHUNK_SIZE_BYTES,
  P2P_FRAME_TYPE_CHUNK,
  P2P_FRAME_TYPE_CONTROL,
  buildP2PLink,
  createChainedHasher,
  decryptP2PChunk,
  decryptP2PControlFrame,
  decryptP2PSignal,
  deriveP2PJoinToken,
  deriveP2PRoomKeys,
  encryptP2PChunk,
  encryptP2PControlFrame,
  encryptP2PSignal,
  fromBase64Url,
  generateIV,
  generateP2PMasterKey,
  toBase64Url,
  type P2PEncryptedSignal,
} from "@sealdrop/crypto";
import { buildP2PWebSocketUrl, createP2PRoom } from "./api.js";
import { downloadStream, type DownloadStreamOptions } from "./format.js";
import { acquireTransferGuard } from "./wake-lock.js";

const WS_OPEN = 1;
const WS_CLOSING = 2;
const WS_CLOSED = 3;
const KEEPALIVE_PING_MS = 25_000;
const PONG_TIMEOUT_MS = 3_000;
const MAX_RECONNECT_BACKOFF_MS = 10_000;
const ICE_DISCONNECTED_GRACE_MS = 2_500;
const ICE_RESTART_FALLBACK_MS = 12_000;
const RECOVERY_DEADLINE_MS = 60_000;
const MAX_RESUME_ATTEMPTS = 5;
const RECEIVER_ACK_FLUSH_MS = 250;
const INITIAL_CONNECT_MAX_ATTEMPTS = 3;
const INITIAL_CONNECT_DEADLINE_MS = 10_000;
const TERMINAL_WS_CLOSE_CODES = new Set([4003, 4008, 4009]);

export const P2P_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.cloudflare.com:3478"] },
];

const HIGH_WATER_BYTES = 1_048_576; // 1 MiB
const LOW_WATER_BYTES = 262_144; // 256 KiB
const ACK_TIMEOUT_MS = 30_000;

export interface P2PFileManifest {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkSizeBytes: number;
  chunkCount: number;
  baseIv: string;
  note?: string;
}

export type P2PSenderState =
  | "creating"
  | "waiting_peer"
  | "connecting"
  | "waiting_accept"
  | "transferring"
  | "reconnecting"
  | "done"
  | "error";

export type P2PReceiverState =
  | "connecting"
  | "ready"
  | "receiving"
  | "reconnecting"
  | "done"
  | "error";

type SignalPayload =
  | { kind: "sdp"; description: RTCSessionDescriptionInit; generation?: number }
  | { kind: "ice"; candidate: RTCIceCandidateInit; generation?: number }
  | { kind: "ice_restart_request" }
  | { kind: "pc_reset"; generation: number }
  | { kind: "pc_reset_request"; generation?: number };

type ControlPayload =
  | { type: "manifest"; manifest: P2PFileManifest }
  | { type: "accept"; resumeFromChunk?: number }
  | { type: "eof"; sha256: string }
  | { type: "ack"; ok: boolean }
  | { type: "cancel" };

interface ServerSignalMessage {
  type: string;
  from?: "host" | "peer";
  seq?: number;
  iv?: string;
  ct?: string;
  role?: "host" | "peer";
  ice_servers?: RTCIceServer[];
}

function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function randomReconnectToken(): string {
  return toBase64Url(exactArrayBuffer(crypto.getRandomValues(new Uint8Array(32) as Uint8Array<ArrayBuffer>)));
}

function isValidBaseIv(baseIv: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = new Uint8Array(fromBase64Url(baseIv)) as Uint8Array<ArrayBuffer>;
    return bytes.byteLength === 12 ? bytes : null;
  } catch {
    return null;
  }
}

function manifestsMatchImmutable(a: P2PFileManifest, b: P2PFileManifest): boolean {
  return (
    a.filename === b.filename &&
    a.mimeType === b.mimeType &&
    a.sizeBytes === b.sizeBytes &&
    a.chunkSizeBytes === b.chunkSizeBytes &&
    a.chunkCount === b.chunkCount &&
    (a.note ?? "") === (b.note ?? "")
  );
}

function detachAndCloseChannel(dc: RTCDataChannel | null): void {
  if (!dc) return;
  dc.onopen = null;
  dc.onmessage = null;
  dc.onclose = null;
  dc.onerror = null;
  try { dc.close(); } catch { /* ignore */ }
}

function detachAndClosePeerConnection(pc: RTCPeerConnection | null): void {
  if (!pc) return;
  pc.onicecandidate = null;
  pc.onconnectionstatechange = null;
  pc.oniceconnectionstatechange = null;
  pc.ondatachannel = null;
  try { pc.close(); } catch { /* ignore */ }
}

function isConnectionHealthy(pc: RTCPeerConnection | null): boolean {
  if (!pc) return false;
  if (pc.connectionState === "connected") return true;
  if (
    pc.connectionState !== "failed" &&
    pc.connectionState !== "closed" &&
    pc.connectionState !== "disconnected" &&
    (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed")
  ) {
    return true;
  }
  return false;
}

function isChannelHealthy(dc: RTCDataChannel | null, pc: RTCPeerConnection | null): boolean {
  return dc?.readyState === "open" && isConnectionHealthy(pc);
}

export function isWebRtcSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof RTCPeerConnection !== "undefined" &&
    typeof WebSocket !== "undefined"
  );
}

function waitForBufferedAmountLow(channel: RTCDataChannel): Promise<void> {
  if (channel.bufferedAmount <= HIGH_WATER_BYTES || channel.readyState !== "open") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error("p2p_channel_closed"));
    };
    const cleanup = () => {
      channel.removeEventListener("bufferedamountlow", onLow);
      channel.removeEventListener("close", onClose);
      channel.removeEventListener("error", onClose);
    };
    channel.addEventListener("bufferedamountlow", onLow);
    channel.addEventListener("close", onClose);
    channel.addEventListener("error", onClose);
  });
}

export interface P2PSenderOptions {
  file: File;
  note?: string;
  turnstileToken?: string | null;
  onState: (state: P2PSenderState) => void;
  onLinkReady: (link: string, expiresAt: string) => void;
  onProgress: (pct: number) => void;
  onComplete: (verified: boolean) => void;
  onError: (code: string) => void;
  onWakeLockChange?: (active: boolean) => void;
}

export interface P2PSessionHandle {
  cancel: () => void;
}

export function startP2PSender(options: P2PSenderOptions): P2PSessionHandle {
  let cancelled = false;
  let finished = false;
  let channelOpened = false;
  let permanentlyClosed = false;
  let ws: WebSocket | null = null;
  let pc: RTCPeerConnection | null = null;
  let channel: RTCDataChannel | null = null;
  let ackTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let iceGraceTimer: ReturnType<typeof setTimeout> | null = null;
  let iceRestartFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let recoveryDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let removeVisibilityListener: (() => void) | null = null;
  let removeOnlineListener: (() => void) | null = null;
  const transferGuard = acquireTransferGuard(
    options.onWakeLockChange ? { onWakeLockChange: options.onWakeLockChange } : undefined,
  );

  const clearTimer = (timer: ReturnType<typeof setTimeout> | null): null => {
    if (timer) clearTimeout(timer);
    return null;
  };

  const clearKeepalive = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    pongTimer = clearTimer(pongTimer);
  };

  const clearIceTimers = () => {
    iceGraceTimer = clearTimer(iceGraceTimer);
    iceRestartFallbackTimer = clearTimer(iceRestartFallbackTimer);
  };

  const clearListeners = () => {
    removeVisibilityListener?.();
    removeVisibilityListener = null;
    removeOnlineListener?.();
    removeOnlineListener = null;
  };

  const fail = (code: string) => {
    if (cancelled || finished) return;
    finished = true;
    cleanup("error");
    options.onState("error");
    options.onError(code);
  };

  const cleanup = (closeReason = "done") => {
    ackTimer = clearTimer(ackTimer);
    reconnectTimer = clearTimer(reconnectTimer);
    recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
    clearIceTimers();
    clearKeepalive();
    clearListeners();
    transferGuard.release();
    detachAndCloseChannel(channel);
    detachAndClosePeerConnection(pc);
    channel = null;
    pc = null;
    try { ws?.close(1000, closeReason); } catch { /* ignore */ }
    ws = null;
  };

  void (async () => {
    try {
      options.onState("creating");
      const masterKey = generateP2PMasterKey();
      const { joinTokenHash } = await deriveP2PJoinToken(masterKey);
      const room = await createP2PRoom({
        join_token_hash: joinTokenHash,
        ...(options.turnstileToken ? { turnstile_token: options.turnstileToken } : {}),
      });
      if (cancelled) return;

      const { signalKey, dataKey } = await deriveP2PRoomKeys(masterKey, room.room_id);
      const roomExpiresAtMs = Date.parse(room.expires_at);
      const link = buildP2PLink(room.room_id, masterKey);
      options.onLinkReady(link, room.expires_at);
      options.onState("waiting_peer");

      const wsUrl = buildP2PWebSocketUrl(room.room_id);
      const chunkCount = Math.max(1, Math.ceil(options.file.size / P2P_CHUNK_SIZE_BYTES));
      const hasher = createChainedHasher();
      let nextChunkToHash = 0;
      let lastResumeFrom = 0;
      let generation = 0;
      let resumeAttempts = 0;
      let transferStarted = false;
      let channelOpenedForEpoch = false;
      let acceptReceivedForEpoch = false;
      let eofSentForEpoch = false;
      let outSeq = 0;
      let outSignalChain: Promise<void> = Promise.resolve();
      let lastPeerSeq = -1;
      const pendingIce: RTCIceCandidateInit[] = [];
      let remoteDescSet = false;
      let signalChain = Promise.resolve();
      let reconnectAttempt = 0;
      let wsAuthed = false;
      let counterpartPresent = false;
      let iceRestartInFlight = false;
      let iceRestartAttemptedForGen = false;
      let pendingIceRestart = false;
      let pendingRebuild = false;
      let degraded = false;

      const isRoomAlive = () => Number.isNaN(roomExpiresAtMs) || Date.now() < roomExpiresAtMs;

      const canReconnectSocket = () => (
        !finished &&
        !cancelled &&
        !permanentlyClosed &&
        isRoomAlive()
      );

      const startRecoveryDeadline = () => {
        if (recoveryDeadlineTimer || finished || cancelled) return;
        recoveryDeadlineTimer = setTimeout(() => {
          recoveryDeadlineTimer = null;
          if (!finished && !cancelled) fail("p2p_connection_failed");
        }, RECOVERY_DEADLINE_MS);
      };

      const sendSignal = (payload: SignalPayload): Promise<void> => {
        const task = outSignalChain.then(async () => {
          if (cancelled || finished || !ws || ws.readyState !== WS_OPEN) return;
          const seq = outSeq++;
          const envelope = await encryptP2PSignal(payload, signalKey, room.room_id, "host", seq);
          if (!cancelled && !finished && ws && ws.readyState === WS_OPEN) {
            ws.send(JSON.stringify({ type: "signal", ...envelope }));
          }
        });
        outSignalChain = task.catch(() => {});
        return task;
      };

      const triggerIceRestart = async (force = false) => {
        if (cancelled || finished) return;
        const targetPc = pc;
        if (!targetPc || targetPc.connectionState === "closed") {
          void scheduleOrStartRebuild();
          return;
        }
        if (iceRestartInFlight && !force) return;
        if (!wsAuthed || !counterpartPresent || !ws || ws.readyState !== WS_OPEN) {
          pendingIceRestart = true;
          probeOrReconnectSocket();
          return;
        }
        iceGraceTimer = clearTimer(iceGraceTimer);
        iceRestartInFlight = true;
        iceRestartAttemptedForGen = true;
        pendingIceRestart = false;
        const gen = generation;
        try {
          const offer = await targetPc.createOffer({ iceRestart: true });
          if (cancelled || finished || targetPc !== pc || gen !== generation) return;
          await targetPc.setLocalDescription(offer);
          if (cancelled || finished || targetPc !== pc || gen !== generation) return;
          await sendSignal({
            kind: "sdp",
            description: targetPc.localDescription ?? offer,
            ...(gen > 0 ? { generation: gen } : {}),
          });
          iceRestartFallbackTimer = clearTimer(iceRestartFallbackTimer);
          iceRestartFallbackTimer = setTimeout(() => {
            iceRestartFallbackTimer = null;
            if (!cancelled && !finished && targetPc === pc && !isConnectionHealthy(targetPc)) {
              void scheduleOrStartRebuild();
            }
          }, ICE_RESTART_FALLBACK_MS);
        } catch {
          if (!cancelled && !finished && targetPc === pc && gen === generation) {
            void scheduleOrStartRebuild();
          }
        }
      };

      const scheduleOrStartRebuild = async () => {
        if (cancelled || finished) return;
        if (permanentlyClosed || resumeAttempts >= MAX_RESUME_ATTEMPTS || !isRoomAlive()) {
          fail("p2p_connection_failed");
          return;
        }
        ackTimer = clearTimer(ackTimer);
        clearIceTimers();
        degraded = true;
        startRecoveryDeadline();
        detachAndCloseChannel(channel);
        detachAndClosePeerConnection(pc);
        channel = null;
        pc = null;
        channelOpenedForEpoch = false;
        acceptReceivedForEpoch = false;
        eofSentForEpoch = false;
        remoteDescSet = false;
        pendingIce.length = 0;
        iceRestartInFlight = false;
        iceRestartAttemptedForGen = false;
        if (channelOpened) options.onState("reconnecting");

        if (!wsAuthed || !counterpartPresent || !ws || ws.readyState !== WS_OPEN) {
          pendingRebuild = true;
          probeOrReconnectSocket();
          return;
        }

        pendingRebuild = false;
        pendingIceRestart = false;
        resumeAttempts += 1;
        generation += 1;
        const nextGen = generation;
        await sendSignal({ kind: "pc_reset", generation: nextGen });
        if (cancelled || finished || nextGen !== generation) return;
        await startPeerConnection(nextGen);
      };

      const handleConnectionState = (peerConn: RTCPeerConnection, dc: RTCDataChannel, gen: number) => {
        if (cancelled || finished || peerConn !== pc || gen !== generation) return;
        const connState = peerConn.connectionState;
        const iceState = peerConn.iceConnectionState;

        if (isConnectionHealthy(peerConn)) {
          degraded = false;
          iceRestartInFlight = false;
          pendingIceRestart = false;
          clearIceTimers();
          recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
          if (acceptReceivedForEpoch) {
            options.onState("transferring");
          } else if (channelOpenedForEpoch && !transferStarted) {
            options.onState("waiting_accept");
          } else if (!transferStarted) {
            options.onState("connecting");
          }
          return;
        }

        if (connState === "disconnected" || iceState === "disconnected") {
          degraded = true;
          startRecoveryDeadline();
          if (channelOpened) options.onState("reconnecting");
          probeOrReconnectSocket();
          if (!iceGraceTimer && !iceRestartInFlight) {
            iceGraceTimer = setTimeout(() => {
              iceGraceTimer = null;
              if (!cancelled && !finished && peerConn === pc && !isConnectionHealthy(peerConn)) {
                void triggerIceRestart();
              }
            }, ICE_DISCONNECTED_GRACE_MS);
          }
          return;
        }

        if (connState === "failed" || connState === "closed" || iceState === "failed" || iceState === "closed") {
          degraded = true;
          iceGraceTimer = clearTimer(iceGraceTimer);
          startRecoveryDeadline();
          if (channelOpened) options.onState("reconnecting");
          probeOrReconnectSocket();
          if (!iceRestartAttemptedForGen && connState !== "closed" && dc.readyState === "open") {
            void triggerIceRestart();
          } else {
            void scheduleOrStartRebuild();
          }
        }
      };

      const startPeerConnection = async (gen: number) => {
        if (pc || cancelled || finished || gen !== generation) return;
        if (!channelOpened) options.onState("connecting");
        else options.onState("reconnecting");

        const iceServers = room.ice_servers?.length ? room.ice_servers : P2P_ICE_SERVERS;
        const peerConn = new RTCPeerConnection({ iceServers });
        pc = peerConn;
        remoteDescSet = false;
        pendingIce.length = 0;
        channelOpenedForEpoch = false;
        acceptReceivedForEpoch = false;
        eofSentForEpoch = false;
        iceRestartInFlight = false;
        iceRestartAttemptedForGen = false;

        const dc = peerConn.createDataChannel("sealdrop-p2p", { ordered: true });
        dc.binaryType = "arraybuffer";
        dc.bufferedAmountLowThreshold = LOW_WATER_BYTES;
        channel = dc;

        peerConn.onicecandidate = (event) => {
          if (event.candidate && peerConn === pc && gen === generation) {
            void sendSignal({
              kind: "ice",
              candidate: event.candidate.toJSON(),
              ...(gen > 0 ? { generation: gen } : {}),
            });
          }
        };
        peerConn.onconnectionstatechange = () => handleConnectionState(peerConn, dc, gen);
        peerConn.oniceconnectionstatechange = () => handleConnectionState(peerConn, dc, gen);

        const epochBaseIv = generateIV();

        dc.onopen = () => {
          if (cancelled || finished || gen !== generation || dc !== channel) return;
          channelOpened = true;
          channelOpenedForEpoch = true;
          if (!transferStarted) options.onState("waiting_accept");
          void (async () => {
            const manifest: P2PFileManifest = {
              filename: options.file.name,
              mimeType: options.file.type || "application/octet-stream",
              sizeBytes: options.file.size,
              chunkSizeBytes: P2P_CHUNK_SIZE_BYTES,
              chunkCount,
              baseIv: toBase64Url(exactArrayBuffer(epochBaseIv)),
              ...(options.note ? { note: options.note } : {}),
            };
            const frame = await encryptP2PControlFrame(
              { type: "manifest", manifest } satisfies ControlPayload,
              dataKey,
              room.room_id,
              gen * 4,
            );
            if (!cancelled && !finished && gen === generation && dc.readyState === "open") {
              dc.send(frame);
            }
          })().catch(() => {
            if (gen === generation && dc.readyState === "open") fail("p2p_send_failed");
          });
        };

        dc.onmessage = (event) => {
          if (cancelled || finished || gen !== generation || dc !== channel) return;
          const bytes = new Uint8Array(event.data as ArrayBuffer);
          if (bytes[0] !== P2P_FRAME_TYPE_CONTROL) return;
          void (async () => {
            if (cancelled || finished || gen !== generation || dc !== channel) return;
            if (!acceptReceivedForEpoch) {
              const { payload } = await decryptP2PControlFrame<ControlPayload>(
                bytes,
                dataKey,
                room.room_id,
                gen * 4 + 1,
              );
              if (cancelled || finished || gen !== generation || dc !== channel) return;
              if (payload.type === "cancel") {
                fail("p2p_cancelled");
                return;
              }
              if (payload.type !== "accept") {
                fail("p2p_protocol_error");
                return;
              }
              const startChunk = payload.resumeFromChunk ?? 0;
              if (
                !Number.isSafeInteger(startChunk) ||
                startChunk < lastResumeFrom ||
                startChunk > nextChunkToHash ||
                startChunk > chunkCount
              ) {
                fail("p2p_protocol_error");
                return;
              }

              lastResumeFrom = startChunk;
              transferStarted = true;
              acceptReceivedForEpoch = true;
              degraded = false;
              clearIceTimers();
              recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
              options.onState("transferring");
              options.onProgress(Math.min(99, Math.round((startChunk / chunkCount) * 99)));

              for (let i = startChunk; i < chunkCount; i++) {
                if (cancelled || finished || gen !== generation || dc.readyState !== "open") return;
                const start = i * P2P_CHUNK_SIZE_BYTES;
                const end = Math.min(start + P2P_CHUNK_SIZE_BYTES, options.file.size);
                const slice = new Uint8Array(await options.file.slice(start, end).arrayBuffer());
                if (cancelled || finished || gen !== generation || dc.readyState !== "open") return;
                if (i === nextChunkToHash) {
                  await hasher.update(slice);
                  nextChunkToHash = i + 1;
                }
                const chunkFrame = await encryptP2PChunk(slice, dataKey, epochBaseIv, room.room_id, i);
                try {
                  await waitForBufferedAmountLow(dc);
                } catch {
                  return;
                }
                if (cancelled || finished || gen !== generation || dc.readyState !== "open") return;
                try {
                  dc.send(chunkFrame);
                } catch {
                  return;
                }
                options.onProgress(Math.min(99, Math.round(((i + 1) / chunkCount) * 99)));
              }

              if (cancelled || finished || gen !== generation || dc.readyState !== "open") return;
              const digest = hasher.digest();
              const sha256 = digest ? toBase64Url(digest) : "";
              const eofFrame = await encryptP2PControlFrame(
                { type: "eof", sha256 } satisfies ControlPayload,
                dataKey,
                room.room_id,
                gen * 4 + 2,
              );
              if (cancelled || finished || gen !== generation || dc.readyState !== "open") return;
              try {
                dc.send(eofFrame);
              } catch {
                return;
              }
              eofSentForEpoch = true;
              ackTimer = clearTimer(ackTimer);
              ackTimer = setTimeout(() => {
                if (!cancelled && !finished && gen === generation) fail("p2p_ack_timeout");
              }, ACK_TIMEOUT_MS);
            } else if (eofSentForEpoch) {
              const { payload } = await decryptP2PControlFrame<ControlPayload>(
                bytes,
                dataKey,
                room.room_id,
                gen * 4 + 3,
              );
              if (cancelled || finished || gen !== generation || dc !== channel) return;
              if (payload.type !== "ack") {
                fail("p2p_protocol_error");
                return;
              }
              finished = true;
              ackTimer = clearTimer(ackTimer);
              options.onProgress(100);
              options.onState("done");
              options.onComplete(payload.ok);
              cleanup("done");
            }
          })().catch(() => {
            if (!cancelled && !finished && gen === generation && dc === channel && dc.readyState === "open") {
              fail("p2p_protocol_error");
            }
          });
        };

        dc.onclose = () => {
          if (finished || cancelled || gen !== generation || dc !== channel) return;
          if (permanentlyClosed) {
            fail("p2p_peer_left");
            return;
          }
          void scheduleOrStartRebuild();
        };

        try {
          const offer = await peerConn.createOffer();
          if (cancelled || finished || peerConn !== pc || gen !== generation) return;
          await peerConn.setLocalDescription(offer);
          if (cancelled || finished || peerConn !== pc || gen !== generation) return;
          await sendSignal({
            kind: "sdp",
            description: peerConn.localDescription ?? offer,
            ...(gen > 0 ? { generation: gen } : {}),
          });
        } catch {
          if (!cancelled && !finished && gen === generation) {
            fail("p2p_connection_failed");
          }
        }
      };

      const scheduleReconnect = () => {
        if (!canReconnectSocket() || reconnectTimer) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const delayMs = Math.min(MAX_RECONNECT_BACKOFF_MS, 1000 * 2 ** reconnectAttempt++);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (canReconnectSocket()) connectSocket();
        }, delayMs);
      };

      const probeOrReconnectSocket = () => {
        if (!canReconnectSocket()) return;
        reconnectTimer = clearTimer(reconnectTimer);
        if (!ws || ws.readyState === WS_CLOSED || ws.readyState === WS_CLOSING) {
          connectSocket();
          return;
        }
        if (ws.readyState === WS_OPEN) {
          const probeSock = ws;
          pongTimer = clearTimer(pongTimer);
          pongTimer = setTimeout(() => {
            pongTimer = null;
            if (probeSock === ws && canReconnectSocket()) {
              ws = null;
              wsAuthed = false;
              counterpartPresent = false;
              try { probeSock.close(4000, "stale"); } catch { /* ignore */ }
              connectSocket();
            }
          }, PONG_TIMEOUT_MS);
          try {
            probeSock.send(JSON.stringify({ type: "ping" }));
          } catch {
            pongTimer = clearTimer(pongTimer);
            ws = null;
            wsAuthed = false;
            counterpartPresent = false;
            connectSocket();
          }
        }
      };

      const connectSocket = () => {
        if (!canReconnectSocket()) return;
        clearKeepalive();
        reconnectTimer = clearTimer(reconnectTimer);
        wsAuthed = false;
        counterpartPresent = false;
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          if (cancelled || finished || socket !== ws) return;
          reconnectAttempt = 0;
          socket.send(JSON.stringify({ type: "auth", role: "host", token: room.host_token }));
          pingTimer = setInterval(() => {
            if (!cancelled && !finished && socket === ws && socket.readyState === WS_OPEN) {
              try { socket.send(JSON.stringify({ type: "ping" })); } catch { /* ignore */ }
            }
          }, KEEPALIVE_PING_MS);
        };

        socket.onmessage = (event) => {
          if (cancelled || finished || socket !== ws) return;
          let msg: ServerSignalMessage;
          try {
            msg = JSON.parse(String(event.data)) as ServerSignalMessage;
          } catch {
            fail("p2p_signal_error");
            return;
          }
          if (msg.type === "pong") {
            pongTimer = clearTimer(pongTimer);
            return;
          }
          if (msg.type === "authed") {
            wsAuthed = true;
            return;
          }
          if (msg.type === "peer_disconnected") {
            counterpartPresent = false;
            return;
          }
          if (msg.type === "peer_ready") {
            counterpartPresent = true;
            if (pendingRebuild) {
              void scheduleOrStartRebuild();
            } else if (pendingIceRestart && pc) {
              void triggerIceRestart(true);
            } else if (!pc && !transferStarted && !channelOpened) {
              void startPeerConnection(generation).catch(() => fail("p2p_connection_failed"));
            }
            return;
          }
          if (msg.type === "peer_left") {
            if (eofSentForEpoch && channel?.readyState === "open") return;
            fail("p2p_peer_left");
            return;
          }
          if (msg.type === "signal" && msg.from === "peer" && typeof msg.seq === "number" && msg.iv && msg.ct) {
            const envelope: P2PEncryptedSignal = { seq: msg.seq, iv: msg.iv, ct: msg.ct };
            signalChain = signalChain.then(async () => {
              if (cancelled || finished) return;
              if (envelope.seq <= lastPeerSeq) throw new Error("replayed signal");
              const payload = await decryptP2PSignal<SignalPayload>(envelope, signalKey, room.room_id, "peer");
              lastPeerSeq = envelope.seq;

              if (payload.kind === "pc_reset_request") {
                // Ignore stale reset requests emitted by the counterpart for an already-superseded generation.
                if (payload.generation !== undefined && payload.generation !== generation) return;
                await scheduleOrStartRebuild();
                return;
              }
              if (payload.kind === "ice_restart_request") {
                iceGraceTimer = clearTimer(iceGraceTimer);
                if (pc) {
                  await triggerIceRestart(true);
                } else {
                  await scheduleOrStartRebuild();
                }
                return;
              }
              const sigGen = payload.generation ?? 0;
              if (sigGen !== generation || !pc) return;
              if (payload.kind === "sdp") {
                await pc.setRemoteDescription(payload.description);
                remoteDescSet = true;
                for (const cand of pendingIce.splice(0)) {
                  await pc.addIceCandidate(cand).catch(() => {});
                }
              } else if (payload.kind === "ice") {
                if (remoteDescSet) await pc.addIceCandidate(payload.candidate).catch(() => {});
                else pendingIce.push(payload.candidate);
              }
            }).catch(() => fail("p2p_signal_error"));
          }
        };

        socket.onerror = () => {
          if (socket !== ws) return;
          if (!canReconnectSocket() && !isChannelHealthy(channel, pc)) fail("p2p_signal_error");
        };

        socket.onclose = (closeEvent?: CloseEvent) => {
          if (socket !== ws) return;
          clearKeepalive();
          wsAuthed = false;
          counterpartPresent = false;
          const code = closeEvent?.code;
          const reason = closeEvent?.reason;
          if (code === 4001) {
            permanentlyClosed = true;
            if (!finished && !cancelled) fail("p2p_peer_left");
            return;
          }
          if (code === 1000 && (reason === "connected" || reason === "done") && channelOpened) {
            permanentlyClosed = true;
            return;
          }
          if (typeof code === "number" && TERMINAL_WS_CLOSE_CODES.has(code)) {
            permanentlyClosed = true;
            if (!finished && !cancelled && !isChannelHealthy(channel, pc)) fail("p2p_signal_closed");
            return;
          }
          if (!finished && !cancelled) {
            if (canReconnectSocket()) {
              scheduleReconnect();
            } else if (!isChannelHealthy(channel, pc)) {
              fail("p2p_signal_closed");
            }
          }
        };
      };

      const onVisibilityChange = () => {
        if (typeof document === "undefined" || document.visibilityState !== "visible") return;
        probeOrReconnectSocket();
        if (degraded || (channelOpened && !isConnectionHealthy(pc))) {
          iceGraceTimer = clearTimer(iceGraceTimer);
          if (pc && pc.connectionState !== "closed") {
            void triggerIceRestart(true);
          } else {
            void scheduleOrStartRebuild();
          }
        }
      };

      const onOnline = () => {
        probeOrReconnectSocket();
        if (degraded || (channelOpened && !isConnectionHealthy(pc))) {
          iceGraceTimer = clearTimer(iceGraceTimer);
          if (pc && pc.connectionState !== "closed") {
            void triggerIceRestart(true);
          } else {
            void scheduleOrStartRebuild();
          }
        }
      };

      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
        removeVisibilityListener = () => document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (typeof window !== "undefined") {
        window.addEventListener("online", onOnline);
        removeOnlineListener = () => window.removeEventListener("online", onOnline);
      }

      connectSocket();
    } catch {
      fail("p2p_init_failed");
    }
  })();

  return {
    cancel() {
      if (cancelled || finished) return;
      cancelled = true;
      cleanup("cancel");
    },
  };
}

export interface P2PReceiverOptions {
  roomId: string;
  masterKey: Uint8Array<ArrayBuffer>;
  onState: (state: P2PReceiverState) => void;
  onManifest: (
    manifest: P2PFileManifest,
    accept: (preparedWritable?: DownloadStreamOptions["preparedWritable"]) => Promise<void>,
  ) => void;
  onProgress: (pct: number) => void;
  onComplete: (verified: boolean) => void;
  onError: (code: string) => void;
  onWakeLockChange?: (active: boolean) => void;
}

export function startP2PReceiver(options: P2PReceiverOptions): P2PSessionHandle {
  let cancelled = false;
  let finished = false;
  let channelOpened = false;
  let permanentlyClosed = false;
  let ws: WebSocket | null = null;
  let pc: RTCPeerConnection | null = null;
  let channel: RTCDataChannel | null = null;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let iceGraceTimer: ReturnType<typeof setTimeout> | null = null;
  let recoveryDeadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let removeVisibilityListener: (() => void) | null = null;
  let removeOnlineListener: (() => void) | null = null;
  const transferGuard = acquireTransferGuard(
    options.onWakeLockChange ? { onWakeLockChange: options.onWakeLockChange } : undefined,
  );

  const clearTimer = (timer: ReturnType<typeof setTimeout> | null): null => {
    if (timer) clearTimeout(timer);
    return null;
  };

  const clearKeepalive = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    pongTimer = clearTimer(pongTimer);
  };

  const clearListeners = () => {
    removeVisibilityListener?.();
    removeVisibilityListener = null;
    removeOnlineListener?.();
    removeOnlineListener = null;
  };

  const cleanup = (closeReason = "done") => {
    reconnectTimer = clearTimer(reconnectTimer);
    iceGraceTimer = clearTimer(iceGraceTimer);
    recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
    clearKeepalive();
    clearListeners();
    transferGuard.release();
    detachAndCloseChannel(channel);
    detachAndClosePeerConnection(pc);
    channel = null;
    pc = null;
    try { ws?.close(1000, closeReason); } catch { /* ignore */ }
    ws = null;
  };

  const fail = (code: string) => {
    if (cancelled || finished) return;
    finished = true;
    try { streamController?.error(new Error(code)); } catch { /* ignore */ }
    streamController = null;
    cleanup("error");
    options.onState("error");
    options.onError(code);
  };

  let cancelNotifyFn: ((closeReason: string) => void) | null = null;

  void (async () => {
    try {
      options.onState("connecting");
      const { joinToken } = await deriveP2PJoinToken(options.masterKey);
      const { signalKey, dataKey } = await deriveP2PRoomKeys(options.masterKey, options.roomId);
      if (cancelled) return;

      const wsUrl = buildP2PWebSocketUrl(options.roomId);
      const reconnectToken = randomReconnectToken();
      let effectiveIceServers: RTCIceServer[] = P2P_ICE_SERVERS;
      let outSeq = 0;
      let outSignalChain: Promise<void> = Promise.resolve();
      let lastHostSeq = -1;
      const pendingIce: RTCIceCandidateInit[] = [];
      let remoteDescSet = false;
      let signalChain = Promise.resolve();
      let reconnectAttempt = 0;
      let hasEverAuthed = false;
      let initialConnectAttempts = 0;
      const initialConnectStartedAt = Date.now();
      let wsAuthed = false;
      let counterpartPresent = false;
      let pendingIceRestartRequest = false;
      let pendingPcResetGeneration: number | null = null;
      let degraded = false;

      // Session-level transfer state preserved across RTCPeerConnection replacements
      let manifest: P2PFileManifest | null = null;
      let baseIv: Uint8Array<ArrayBuffer> | null = null;
      let accepting = false;
      let accepted = false;
      let expectedChunk = 0;
      let downloadPromise: Promise<void> | null = null;
      let recvChain = Promise.resolve();
      const hasher = createChainedHasher();
      let currentGeneration = 0;
      let activeEpoch = 0;
      let lastControlSeq = -1;
      let waitingForResumedManifest = false;

      cancelNotifyFn = (closeReason: string) => {
        const dcToNotify = channel;
        const pcToClose = pc;
        const wsToClose = ws;
        const epochToNotify = activeEpoch;
        reconnectTimer = clearTimer(reconnectTimer);
        iceGraceTimer = clearTimer(iceGraceTimer);
        recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
        clearKeepalive();
        clearListeners();
        transferGuard.release();
        channel = null;
        pc = null;
        ws = null;
        if (!dcToNotify || dcToNotify.readyState !== "open") {
          detachAndCloseChannel(dcToNotify);
          detachAndClosePeerConnection(pcToClose);
          try { wsToClose?.close(1000, closeReason); } catch { /* ignore */ }
          return;
        }
        const cancelSeq = Math.max(lastControlSeq + 1, epochToNotify * 4 + 1);
        void encryptP2PControlFrame(
          { type: "cancel" } satisfies ControlPayload,
          dataKey,
          options.roomId,
          cancelSeq,
        )
          .then((cancelFrame) => {
            if (dcToNotify.readyState === "open") {
              try { dcToNotify.send(cancelFrame); } catch { /* ignore */ }
            }
          })
          .catch(() => {})
          .finally(() => {
            detachAndCloseChannel(dcToNotify);
            detachAndClosePeerConnection(pcToClose);
            try { wsToClose?.close(1000, closeReason); } catch { /* ignore */ }
          });
      };

      const canReconnectSocket = () => !finished && !cancelled && !permanentlyClosed;

      const startRecoveryDeadline = () => {
        if (recoveryDeadlineTimer || finished || cancelled) return;
        recoveryDeadlineTimer = setTimeout(() => {
          recoveryDeadlineTimer = null;
          if (!finished && !cancelled) fail("p2p_connection_failed");
        }, RECOVERY_DEADLINE_MS);
      };

      const sendSignal = (payload: SignalPayload): Promise<void> => {
        const task = outSignalChain.then(async () => {
          if (cancelled || finished || !ws || ws.readyState !== WS_OPEN) return;
          const seq = outSeq++;
          const envelope = await encryptP2PSignal(payload, signalKey, options.roomId, "peer", seq);
          if (!cancelled && !finished && ws && ws.readyState === WS_OPEN) {
            ws.send(JSON.stringify({ type: "signal", ...envelope }));
          }
        });
        outSignalChain = task.catch(() => {});
        return task;
      };

      const requestIceRestart = () => {
        if (cancelled || finished) return;
        if (!wsAuthed || !counterpartPresent || !ws || ws.readyState !== WS_OPEN) {
          pendingIceRestartRequest = true;
          probeOrReconnectSocket();
          return;
        }
        pendingIceRestartRequest = false;
        void sendSignal({ kind: "ice_restart_request" });
      };

      const requestPcReset = (forGeneration: number) => {
        if (cancelled || finished) return;
        if (!wsAuthed || !counterpartPresent || !ws || ws.readyState !== WS_OPEN) {
          pendingPcResetGeneration = forGeneration;
          probeOrReconnectSocket();
          return;
        }
        pendingPcResetGeneration = null;
        void sendSignal({ kind: "pc_reset_request", generation: forGeneration });
      };

      const sendAcceptControl = async (targetDc: RTCDataChannel, epoch: number) => {
        const seq = epoch * 4 + 1;
        if (seq <= lastControlSeq) return;
        lastControlSeq = seq;
        const payload: ControlPayload = expectedChunk > 0
          ? { type: "accept", resumeFromChunk: expectedChunk }
          : { type: "accept" };
        const acceptFrame = await encryptP2PControlFrame(payload, dataKey, options.roomId, seq);
        if (!cancelled && !finished && targetDc === channel && targetDc.readyState === "open") {
          targetDc.send(acceptFrame);
        }
      };

      const handleConnectionState = (peerConn: RTCPeerConnection, myGeneration: number) => {
        if (cancelled || finished || peerConn !== pc || myGeneration !== currentGeneration) return;
        const connState = peerConn.connectionState;
        const iceState = peerConn.iceConnectionState;

        if (isConnectionHealthy(peerConn)) {
          degraded = false;
          pendingIceRestartRequest = false;
          iceGraceTimer = clearTimer(iceGraceTimer);
          if (!waitingForResumedManifest) {
            recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
            if (accepted) options.onState("receiving");
            else if (manifest) options.onState("ready");
          }
          return;
        }

        if (connState === "disconnected" || iceState === "disconnected") {
          degraded = true;
          startRecoveryDeadline();
          if (manifest) options.onState("reconnecting");
          probeOrReconnectSocket();
          if (!iceGraceTimer) {
            iceGraceTimer = setTimeout(() => {
              iceGraceTimer = null;
              if (!cancelled && !finished && peerConn === pc && !isConnectionHealthy(peerConn)) {
                requestIceRestart();
              }
            }, ICE_DISCONNECTED_GRACE_MS);
          }
          return;
        }

        if (connState === "failed" || connState === "closed" || iceState === "failed" || iceState === "closed") {
          degraded = true;
          iceGraceTimer = clearTimer(iceGraceTimer);
          startRecoveryDeadline();
          if (manifest) options.onState("reconnecting");
          probeOrReconnectSocket();
          requestIceRestart();
        }
      };

      const createPeerConnection = (iceServers: RTCIceServer[], myGeneration: number): RTCPeerConnection => {
        const peerConn = new RTCPeerConnection({ iceServers });
        pc = peerConn;

        peerConn.onicecandidate = (event) => {
          if (event.candidate && peerConn === pc && myGeneration === currentGeneration) {
            void sendSignal({
              kind: "ice",
              candidate: event.candidate.toJSON(),
              ...(myGeneration > 0 ? { generation: myGeneration } : {}),
            });
          }
        };
        peerConn.onconnectionstatechange = () => handleConnectionState(peerConn, myGeneration);
        peerConn.oniceconnectionstatechange = () => handleConnectionState(peerConn, myGeneration);

        peerConn.ondatachannel = (event) => {
          if (cancelled || finished || myGeneration !== currentGeneration) return;
          const dc = event.channel;
          dc.binaryType = "arraybuffer";
          channel = dc;

          dc.onopen = () => {
            if (cancelled || finished || myGeneration !== currentGeneration) return;
            channelOpened = true;
          };

          dc.onmessage = (msgEvent) => {
            if (cancelled || finished || myGeneration !== currentGeneration) return;
            const bytes = new Uint8Array(msgEvent.data as ArrayBuffer);
            recvChain = recvChain.then(async () => {
              if (cancelled || finished || myGeneration !== currentGeneration) return;
              const frameType = bytes[0];

              if (!manifest) {
                if (frameType !== P2P_FRAME_TYPE_CONTROL) throw new Error("expected manifest");
                const { payload } = await decryptP2PControlFrame<ControlPayload>(bytes, dataKey, options.roomId, 0);
                if (payload.type !== "manifest") throw new Error("invalid manifest");
                const m = payload.manifest;
                const parsedIv = isValidBaseIv(m.baseIv);
                if (
                  !m.filename ||
                  !Number.isSafeInteger(m.sizeBytes) ||
                  m.sizeBytes <= 0 ||
                  !Number.isSafeInteger(m.chunkCount) ||
                  m.chunkCount <= 0 ||
                  !parsedIv
                ) {
                  throw new Error("invalid manifest fields");
                }
                manifest = m;
                baseIv = parsedIv;
                activeEpoch = 0;
                lastControlSeq = 0;
                options.onState("ready");
                options.onManifest(m, async (preparedWritable) => {
                  if (accepted || accepting || cancelled || finished) return;
                  accepting = true;
                  let resolvedWritable: Awaited<DownloadStreamOptions["preparedWritable"]> | undefined;
                  if (preparedWritable) {
                    try {
                      resolvedWritable = await preparedWritable;
                    } catch (err) {
                      accepting = false;
                      if (err instanceof Error && err.name === "AbortError") {
                        return;
                      }
                      throw err;
                    }
                  }
                  if (accepted || cancelled || finished) {
                    accepting = false;
                    try { await resolvedWritable?.close(); } catch { /* ignore */ }
                    return;
                  }
                  accepted = true;
                  accepting = false;
                  options.onState("receiving");
                  options.onProgress(0);
                  const stream = new ReadableStream<Uint8Array>({
                    start(controller) {
                      streamController = controller;
                    },
                  });
                  const dlPromise = downloadStream(m.filename, stream, {
                    maxBytes: m.sizeBytes,
                    totalBytes: m.sizeBytes,
                    mimeType: m.mimeType,
                    ...(resolvedWritable ? { preparedWritable: resolvedWritable } : {}),
                    onChunk: (chunk) => hasher.update(chunk),
                  });
                  downloadPromise = dlPromise;
                  dlPromise.catch((err: unknown) => {
                    if (cancelled || finished) return;
                    const code = err instanceof Error && err.name === "DownloadTooLargeForMemoryError"
                      ? "p2p_download_too_large"
                      : "p2p_receive_failed";
                    fail(code);
                  });
                  if (channel?.readyState === "open" && !waitingForResumedManifest) {
                    await sendAcceptControl(channel, activeEpoch);
                  }
                });
                return;
              }

              if (waitingForResumedManifest) {
                if (frameType !== P2P_FRAME_TYPE_CONTROL) throw new Error("expected resumed manifest");
                const expectedManifestSeq = myGeneration * 4;
                if (expectedManifestSeq <= lastControlSeq) throw new Error("replayed manifest epoch");
                const { payload } = await decryptP2PControlFrame<ControlPayload>(
                  bytes,
                  dataKey,
                  options.roomId,
                  expectedManifestSeq,
                );
                if (payload.type !== "manifest") throw new Error("invalid resumed manifest");
                const m = payload.manifest;
                const newBaseIv = isValidBaseIv(m.baseIv);
                if (
                  !newBaseIv ||
                  m.baseIv === manifest.baseIv ||
                  !manifestsMatchImmutable(manifest, m)
                ) {
                  throw new Error("resumed manifest mismatch");
                }
                manifest = m;
                baseIv = newBaseIv;
                activeEpoch = myGeneration;
                lastControlSeq = expectedManifestSeq;
                waitingForResumedManifest = false;
                degraded = false;
                recoveryDeadlineTimer = clearTimer(recoveryDeadlineTimer);
                if (accepted) {
                  options.onState("receiving");
                  await sendAcceptControl(dc, activeEpoch);
                } else {
                  options.onState("ready");
                }
                return;
              }

              if (!accepted || !baseIv) throw new Error("unexpected data before accept");

              if (frameType === P2P_FRAME_TYPE_CHUNK) {
                const plaintext = await decryptP2PChunk(bytes, dataKey, baseIv, options.roomId, expectedChunk);
                expectedChunk++;
                streamController?.enqueue(plaintext);
                options.onProgress(Math.min(99, Math.round((expectedChunk / manifest.chunkCount) * 99)));
                return;
              }

              if (frameType === P2P_FRAME_TYPE_CONTROL) {
                const expectedEofSeq = activeEpoch * 4 + 2;
                const { payload } = await decryptP2PControlFrame<ControlPayload>(
                  bytes,
                  dataKey,
                  options.roomId,
                  expectedEofSeq,
                );
                if (payload.type !== "eof") throw new Error("unexpected control frame");
                if (expectedChunk !== manifest.chunkCount) throw new Error("incomplete transfer");
                lastControlSeq = expectedEofSeq;
                streamController?.close();
                streamController = null;
                await downloadPromise;
                const digest = hasher.digest();
                const verified = digest !== null && toBase64Url(digest) === payload.sha256;
                const ackSeq = activeEpoch * 4 + 3;
                const ackFrame = await encryptP2PControlFrame(
                  { type: "ack", ok: verified } satisfies ControlPayload,
                  dataKey,
                  options.roomId,
                  ackSeq,
                );
                finished = true;
                if (dc.readyState === "open") {
                  await new Promise<void>((resolveAck) => {
                    let done = false;
                    const finishAck = () => {
                      if (done) return;
                      done = true;
                      clearTimeout(timer);
                      dc.removeEventListener("close", finishAck);
                      resolveAck();
                    };
                    const timer = setTimeout(finishAck, RECEIVER_ACK_FLUSH_MS);
                    dc.addEventListener("close", finishAck);
                    try {
                      dc.send(ackFrame);
                    } catch {
                      finishAck();
                    }
                    if (dc.readyState === "closed") finishAck();
                  });
                }
                options.onProgress(100);
                options.onState("done");
                options.onComplete(verified);
                cleanup("done");
                return;
              }

              throw new Error("unknown frame type");
            }).catch(() => {
              if (!cancelled && !finished && myGeneration === currentGeneration) {
                fail("p2p_receive_failed");
              }
            });
          };

          dc.onclose = () => {
            if (finished || cancelled || myGeneration !== currentGeneration || dc !== channel) return;
            if (permanentlyClosed) {
              fail("p2p_peer_left");
              return;
            }
            degraded = true;
            iceGraceTimer = clearTimer(iceGraceTimer);
            startRecoveryDeadline();
            detachAndCloseChannel(channel);
            detachAndClosePeerConnection(pc);
            channel = null;
            pc = null;
            options.onState(manifest ? "reconnecting" : "connecting");
            requestPcReset(myGeneration);
          };
        };

        return peerConn;
      };

      const scheduleReconnect = () => {
        if (!canReconnectSocket() || reconnectTimer) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        const delayMs = Math.min(MAX_RECONNECT_BACKOFF_MS, 1000 * 2 ** reconnectAttempt++);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (canReconnectSocket()) connectSocket();
        }, delayMs);
      };

      const probeOrReconnectSocket = () => {
        if (!canReconnectSocket()) return;
        reconnectTimer = clearTimer(reconnectTimer);
        if (!ws || ws.readyState === WS_CLOSED || ws.readyState === WS_CLOSING) {
          connectSocket();
          return;
        }
        if (ws.readyState === WS_OPEN) {
          const probeSock = ws;
          pongTimer = clearTimer(pongTimer);
          pongTimer = setTimeout(() => {
            pongTimer = null;
            if (probeSock === ws && canReconnectSocket()) {
              ws = null;
              wsAuthed = false;
              counterpartPresent = false;
              try { probeSock.close(4000, "stale"); } catch { /* ignore */ }
              connectSocket();
            }
          }, PONG_TIMEOUT_MS);
          try {
            probeSock.send(JSON.stringify({ type: "ping" }));
          } catch {
            pongTimer = clearTimer(pongTimer);
            ws = null;
            wsAuthed = false;
            counterpartPresent = false;
            connectSocket();
          }
        }
      };

      const connectSocket = () => {
        if (!canReconnectSocket()) return;
        clearKeepalive();
        reconnectTimer = clearTimer(reconnectTimer);
        wsAuthed = false;
        counterpartPresent = false;
        if (!hasEverAuthed) initialConnectAttempts += 1;
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          if (cancelled || finished || socket !== ws) return;
          reconnectAttempt = 0;
          socket.send(JSON.stringify({
            type: "auth",
            role: "peer",
            token: joinToken,
            reconnect_token: reconnectToken,
          }));
          pingTimer = setInterval(() => {
            if (!cancelled && !finished && socket === ws && socket.readyState === WS_OPEN) {
              try { socket.send(JSON.stringify({ type: "ping" })); } catch { /* ignore */ }
            }
          }, KEEPALIVE_PING_MS);
        };

        socket.onmessage = (event) => {
          if (cancelled || finished || socket !== ws) return;
          let msg: ServerSignalMessage;
          try {
            msg = JSON.parse(String(event.data)) as ServerSignalMessage;
          } catch {
            fail("p2p_signal_error");
            return;
          }
          if (msg.type === "pong") {
            pongTimer = clearTimer(pongTimer);
            return;
          }
          if (msg.type === "authed") {
            hasEverAuthed = true;
            wsAuthed = true;
            if (msg.ice_servers?.length) effectiveIceServers = msg.ice_servers;
            if (!pc && !manifest && currentGeneration === 0 && !waitingForResumedManifest) {
              createPeerConnection(effectiveIceServers, 0);
            }
            return;
          }
          if (msg.type === "peer_disconnected") {
            counterpartPresent = false;
            return;
          }
          if (msg.type === "host_ready") {
            counterpartPresent = true;
            if (pendingPcResetGeneration !== null) {
              const targetGen = pendingPcResetGeneration;
              pendingPcResetGeneration = null;
              void sendSignal({ kind: "pc_reset_request", generation: targetGen });
            } else if (pendingIceRestartRequest) {
              pendingIceRestartRequest = false;
              void sendSignal({ kind: "ice_restart_request" });
            }
            return;
          }
          if (msg.type === "peer_left") {
            fail("p2p_peer_left");
            return;
          }
          if (msg.type === "signal" && msg.from === "host" && typeof msg.seq === "number" && msg.iv && msg.ct) {
            const envelope: P2PEncryptedSignal = { seq: msg.seq, iv: msg.iv, ct: msg.ct };
            signalChain = signalChain.then(async () => {
              if (cancelled || finished) return;
              if (envelope.seq <= lastHostSeq) throw new Error("replayed signal");
              const payload = await decryptP2PSignal<SignalPayload>(envelope, signalKey, options.roomId, "host");
              lastHostSeq = envelope.seq;

              if (payload.kind === "pc_reset") {
                if (
                  !Number.isSafeInteger(payload.generation) ||
                  payload.generation <= currentGeneration ||
                  payload.generation > MAX_RESUME_ATTEMPTS
                ) {
                  throw new Error("invalid pc_reset generation");
                }
                iceGraceTimer = clearTimer(iceGraceTimer);
                startRecoveryDeadline();
                detachAndCloseChannel(channel);
                detachAndClosePeerConnection(pc);
                channel = null;
                pc = null;
                currentGeneration = payload.generation;
                remoteDescSet = false;
                pendingIce.length = 0;
                waitingForResumedManifest = manifest !== null;
                pendingIceRestartRequest = false;
                pendingPcResetGeneration = null;
                options.onState(manifest ? "reconnecting" : "connecting");
                createPeerConnection(effectiveIceServers, currentGeneration);
                return;
              }

              if (payload.kind !== "sdp" && payload.kind !== "ice") return;
              const sigGen = payload.generation ?? 0;
              if (sigGen !== currentGeneration) return;
              const peerConn = pc ?? createPeerConnection(effectiveIceServers, currentGeneration);
              if (payload.kind === "sdp") {
                await peerConn.setRemoteDescription(payload.description);
                remoteDescSet = true;
                for (const cand of pendingIce.splice(0)) {
                  await peerConn.addIceCandidate(cand).catch(() => {});
                }
                const answer = await peerConn.createAnswer();
                await peerConn.setLocalDescription(answer);
                await sendSignal({
                  kind: "sdp",
                  description: peerConn.localDescription ?? answer,
                  ...(currentGeneration > 0 ? { generation: currentGeneration } : {}),
                });
              } else if (payload.kind === "ice") {
                if (remoteDescSet) await peerConn.addIceCandidate(payload.candidate).catch(() => {});
                else pendingIce.push(payload.candidate);
              }
            }).catch(() => fail("p2p_signal_error"));
          }
        };

        socket.onerror = () => {
          if (socket !== ws) return;
          if (!canReconnectSocket() && !isChannelHealthy(channel, pc)) fail("p2p_signal_error");
        };

        socket.onclose = (closeEvent?: CloseEvent) => {
          if (socket !== ws) return;
          clearKeepalive();
          wsAuthed = false;
          counterpartPresent = false;
          const code = closeEvent?.code;
          const reason = closeEvent?.reason;
          if (code === 4001) {
            permanentlyClosed = true;
            if (!finished && !cancelled) fail("p2p_peer_left");
            return;
          }
          if (code === 1000 && (reason === "connected" || reason === "done") && channelOpened) {
            permanentlyClosed = true;
            return;
          }
          if (typeof code === "number" && TERMINAL_WS_CLOSE_CODES.has(code)) {
            permanentlyClosed = true;
            if (!finished && !cancelled && !isChannelHealthy(channel, pc)) fail("p2p_signal_closed");
            return;
          }
          if (!finished && !cancelled) {
            if (!hasEverAuthed) {
              const deadlineExceeded = Date.now() - initialConnectStartedAt >= INITIAL_CONNECT_DEADLINE_MS;
              if (initialConnectAttempts >= INITIAL_CONNECT_MAX_ATTEMPTS || deadlineExceeded) {
                permanentlyClosed = true;
                fail("p2p_room_not_found");
                return;
              }
            }
            if (canReconnectSocket()) {
              scheduleReconnect();
            } else if (!isChannelHealthy(channel, pc)) {
              fail("p2p_signal_closed");
            }
          }
        };
      };

      const onVisibilityChange = () => {
        if (typeof document === "undefined" || document.visibilityState !== "visible") return;
        probeOrReconnectSocket();
        if (degraded || (channelOpened && !isConnectionHealthy(pc))) {
          iceGraceTimer = clearTimer(iceGraceTimer);
          requestIceRestart();
        }
      };

      const onOnline = () => {
        probeOrReconnectSocket();
        if (degraded || (channelOpened && !isConnectionHealthy(pc))) {
          iceGraceTimer = clearTimer(iceGraceTimer);
          requestIceRestart();
        }
      };

      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
        removeVisibilityListener = () => document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (typeof window !== "undefined") {
        window.addEventListener("online", onOnline);
        removeOnlineListener = () => window.removeEventListener("online", onOnline);
      }

      connectSocket();
    } catch {
      fail("p2p_init_failed");
    }
  })();

  return {
    cancel() {
      if (cancelled || finished) return;
      cancelled = true;
      try { streamController?.error(new Error("cancelled")); } catch { /* ignore */ }
      streamController = null;
      if (cancelNotifyFn) {
        cancelNotifyFn("cancel");
      } else {
        cleanup("cancel");
      }
    },
  };
}
