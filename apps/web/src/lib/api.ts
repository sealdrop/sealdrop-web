import {
  MAX_FILE_SIZE_BYTES,
  type SendInitResponse,
  type SendFileStatusResponse,
  type SendMetadataResponse,
  type ReceiveInitResponse,
  type ReceiveSessionResponse,
  type ReceiveFileInitResponse,
  type OwnerFilesResponse,
  type UploadStatusResponse,
  type PublicLimitsResponse,
  type KeyExchange,
  type PlusStatusResponse,
  type P2PRoomInitResponse,
  type ProWaitlistRole,
  type InboxCreateResponse,
  type InboxDomainResolveResponse,
  type InboxPublicInfoResponse,
  type InboxFileInitResponse,
  type InboxKnockCreateResponse,
  type InboxOwnerFilesResponse,
  type InboxOwnerKnocksResponse,
  type InboxOwnerSummaryResponse,
  type InboxPatchResponse,
  type DevicePairGetResponse,
} from "@sealdrop/shared";
import { FREE_TIER_MAX_FILE_BYTES, PLUS_TIER_MAX_FILE_BYTES } from "./app-store.js";
import { getStoredPlusToken } from "./plus-token.js";

const BASE = import.meta.env["VITE_API_URL"] ?? "";

function plusTokenHeaders(overrideToken?: string | null): Record<string, string> {
  const token = (overrideToken !== undefined ? overrideToken : getStoredPlusToken())?.trim();
  return token ? { "X-SealDrop-Plus-Token": token } : {};
}

function segment(value: string | number): string {
  return encodeURIComponent(String(value));
}

function parseRetryAfterSeconds(res: Response): number | undefined {
  const raw = res.headers?.get?.("retry-after")?.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) {
    const status = res.status;
    const payload = await res.json().catch(() => null) as { error?: unknown } | null;
    const serverError = typeof payload?.error === "string" ? payload.error : undefined;
    const retryAfterSeconds = parseRetryAfterSeconds(res);
    if (status === 403) throw new ApiError("forbidden", status, serverError, retryAfterSeconds);
    if (status === 404) throw new ApiError("not_found", status, serverError, retryAfterSeconds);
    if (status === 409) throw new ApiError("conflict", status, serverError, retryAfterSeconds);
    if (status === 410) throw new ApiError("gone", status, serverError, retryAfterSeconds);
    if (status === 413) throw new ApiError("too_large", status, serverError, retryAfterSeconds);
    if (status === 426) throw new ApiError("upgrade_required", status, serverError, retryAfterSeconds);
    if (status === 429) throw new ApiError("rate_limited", status, serverError, retryAfterSeconds);
    if (status === 503) throw new ApiError("capacity_reached", status, serverError, retryAfterSeconds);
    throw new ApiError("server_error", status, serverError, retryAfterSeconds);
  }
  return res.json() as Promise<T>;
}

export class ApiError extends Error {
  public readonly retryAfterSeconds?: number;
  constructor(
    public readonly code: "forbidden" | "not_found" | "conflict" | "gone" | "too_large" | "upgrade_required" | "rate_limited" | "capacity_reached" | "server_error",
    public readonly status: number,
    public readonly serverError?: string,
    retryAfterSeconds?: number,
  ) {
    super(code);
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

// ─── Send ────────────────────────────────────────────────────────────────────

export interface SendInitBody {
  size_bytes: number;
  expiry_preset: string;
  encrypted_metadata: string;
  metadata_iv: string;
  file_iv: string;
  chunk_count: number;
  want_delete_link?: boolean;
  turnstile_token?: string;
}

export async function sendInit(body: SendInitBody): Promise<SendInitResponse> {
  return req("/api/send/init", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders() },
    body: JSON.stringify(body),
  });
}

export async function uploadSendPart(fileId: string, partIndex: number, body: Blob): Promise<void> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}/part/${segment(partIndex)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body,
  });
  if (!res.ok) throw new ApiError("server_error", res.status);
}

export async function sendComplete(fileId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}/complete`, { method: "PUT" });
  if (!res.ok) throw new ApiError("server_error", res.status);
}

export async function getSendUploadStatus(fileId: string): Promise<UploadStatusResponse> {
  return req(`/api/send/${segment(fileId)}/upload-status`);
}

export async function getReceiveUploadStatus(dropId: string, receivedFileId: string): Promise<UploadStatusResponse> {
  return req(`/api/receive/${segment(dropId)}/files/${segment(receivedFileId)}/upload-status`);
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 1000,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (
        err instanceof ApiError &&
        err.status >= 400 && err.status < 500 &&
        err.status !== 408 && err.status !== 429
      ) {
        throw err;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

export async function getSendMetadata(fileId: string): Promise<SendMetadataResponse> {
  return req(`/api/send/${segment(fileId)}/metadata`);
}

export async function getSendBlob(fileId: string): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}/blob`);
  if (!res.ok) {
    if (res.status === 404 || res.status === 410) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
  if (!res.body) throw new ApiError("server_error", res.status);
  return res.body;
}

export async function openSendFile(fileId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}/open`, { method: "POST" });
  if (!res.ok) {
    if (res.status === 410) throw new ApiError("gone", res.status);
    if (res.status === 404) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
}

// ─── Receive ─────────────────────────────────────────────────────────────────

export interface ReceiveInitBody {
  key_exchange: KeyExchange;
  public_key: string;
  expiry_preset: string;
  turnstile_token?: string;
}

export async function receiveInit(body: ReceiveInitBody): Promise<ReceiveInitResponse> {
  return req("/api/receive/init", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders() },
    body: JSON.stringify(body),
  });
}

export async function getReceiveSession(dropId: string): Promise<ReceiveSessionResponse> {
  return req(`/api/receive/${segment(dropId)}`);
}

export interface ReceiveFileInitBody {
  size_bytes: number;
  chunk_count: number;
  key_exchange: KeyExchange;
  encrypted_metadata: string;
  metadata_iv: string;
  file_iv: string;
  wrapped_file_key: string;
  ephemeral_public_key?: string;
  kem_ciphertext?: string;
  wrapped_key_iv: string;
}

export async function receiveFileInit(
  dropId: string,
  body: ReceiveFileInitBody,
): Promise<ReceiveFileInitResponse> {
  return req(`/api/receive/${segment(dropId)}/files/init`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders() },
    body: JSON.stringify(body),
  });
}

export async function getSendStatus(fileId: string, deleteToken: string): Promise<SendFileStatusResponse> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}/status`, {
    method: "GET",
    headers: { "X-Delete-Token": deleteToken },
  });
  if (!res.ok) {
    if (res.status === 404) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
  return res.json() as Promise<SendFileStatusResponse>;
}

export async function deleteSendFile(fileId: string, deleteToken: string): Promise<void> {
  const res = await fetch(`${BASE}/api/send/${segment(fileId)}`, {
    method: "DELETE",
    headers: { "X-Delete-Token": deleteToken },
  });
  if (!res.ok) {
    if (res.status === 404) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
}

export async function uploadReceivePart(
  dropId: string,
  receivedFileId: string,
  partIndex: number,
  body: Blob,
): Promise<void> {
  const res = await fetch(`${BASE}/api/receive/${segment(dropId)}/files/${segment(receivedFileId)}/part/${segment(partIndex)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body,
  });
  if (!res.ok) throw new ApiError("server_error", res.status);
}

export async function receiveComplete(dropId: string, receivedFileId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/receive/${segment(dropId)}/files/${segment(receivedFileId)}/complete`, {
    method: "PUT",
  });
  if (!res.ok) throw new ApiError("server_error", res.status);
}

export async function getOwnerFiles(dropId: string): Promise<OwnerFilesResponse> {
  return req(`/api/receive/${segment(dropId)}/owner/files`);
}

export async function getOwnerFileBlob(
  dropId: string,
  receivedFileId: string,
): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${BASE}/api/receive/${segment(dropId)}/owner/files/${segment(receivedFileId)}/blob`);
  if (!res.ok) {
    if (res.status === 404 || res.status === 410) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
  if (!res.body) throw new ApiError("server_error", res.status);
  return res.body;
}

// ─── Open links (handoff) ─────────────────────────────────────────────────────

export interface CreateOpenLinkBody {
  encrypted_payload: string;
  payload_iv: string;
  kdf_salt: string;
  kdf_iterations: number;
}

export interface CreateOpenLinkResponse {
  handoff_id: string;
  expires_at: string;
}

export async function createOpenLink(body: CreateOpenLinkBody): Promise<CreateOpenLinkResponse> {
  return req("/api/open-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export interface OpenLinkPayload {
  encrypted_payload: string;
  payload_iv: string;
  kdf_salt: string;
  kdf_iterations: number;
  expires_at: string;
}

export async function getOpenLink(handoffId: string): Promise<OpenLinkPayload> {
  return req(`/api/open-links/${segment(handoffId)}`);
}

export async function consumeOpenLink(handoffId: string): Promise<void> {
  const res = await fetch(`${BASE}/api/open-links/${segment(handoffId)}/consume`, { method: "POST" });
  if (!res.ok && res.status !== 204) throw new ApiError("server_error", res.status);
}

// ─── CLI upload authorization ────────────────────────────────────────────

export interface ApproveCliUploadBody {
  request_nonce: string;
  secret_proof: string;
  size_bytes: number;
  expiry_preset: string;
  turnstile_token?: string;
}

export async function approveCliUpload(body: ApproveCliUploadBody, overridePlusToken?: string | null): Promise<void> {
  await req("/api/cli/upload-authorizations/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders(overridePlusToken) },
    body: JSON.stringify(body),
  });
}

export async function getPlusStatus(overrideToken?: string | null): Promise<PlusStatusResponse> {
  return req("/api/plus/status", {
    method: "GET",
    headers: plusTokenHeaders(overrideToken),
  });
}

// ─── Direct P2P signaling ──────────────────────────────────────────────────

export interface CreateP2PRoomBody {
  join_token_hash: string;
  turnstile_token?: string;
}

export async function createP2PRoom(body: CreateP2PRoomBody): Promise<P2PRoomInitResponse> {
  return req("/api/p2p/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders() },
    body: JSON.stringify(body),
  });
}

export function buildP2PWebSocketUrl(roomId: string): string {
  const baseUrl = new URL(BASE || window.location.origin, window.location.origin);
  baseUrl.protocol = baseUrl.protocol === "https:" ? "wss:" : "ws:";
  baseUrl.pathname = `/api/p2p/rooms/${segment(roomId)}/ws`;
  baseUrl.search = "";
  baseUrl.hash = "";
  return baseUrl.href;
}

// ─── Pro validation waitlist ───────────────────────────────────────────────

export interface ProWaitlistBody {
  email: string;
  role: ProWaitlistRole;
  frequency: "weekly" | "monthly" | "quarterly" | "rarely";
  language: "cs" | "en" | "mk";
  source: "pro-page" | "accounting-outreach";
  contact_consent: true;
  turnstile_token?: string;
}

export async function joinProWaitlist(body: ProWaitlistBody): Promise<{ accepted: true }> {
  return req("/api/pro/waitlist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ─── Public limits ──────────────────────────────────────────────────────────

const FALLBACK_PUBLIC_LIMITS: PublicLimitsResponse = {
  free_max_file_size_bytes: FREE_TIER_MAX_FILE_BYTES,
  free_daily_upload_bytes: 10 * 1024 * 1024 * 1024,
  free_hourly_upload_count: 25,
  plus_max_file_size_bytes: PLUS_TIER_MAX_FILE_BYTES,
  plus_daily_upload_bytes: 100 * 1024 * 1024 * 1024,
  plus_hourly_upload_count: 100,
  max_active_storage_bytes: null,
  hard_max_file_size_bytes: MAX_FILE_SIZE_BYTES,
};

let cachedPublicLimitsPromise: Promise<PublicLimitsResponse> | null = null;

export async function getPublicLimits(): Promise<PublicLimitsResponse> {
  return req("/api/limits");
}

export function getCachedPublicLimits(): Promise<PublicLimitsResponse> {
  if (!cachedPublicLimitsPromise) {
    cachedPublicLimitsPromise = getPublicLimits().catch(() => FALLBACK_PUBLIC_LIMITS);
  }
  return cachedPublicLimitsPromise;
}

export function resetPublicLimitsCacheForTesting(): void {
  cachedPublicLimitsPromise = null;
}

// ─── Personal Sealed Inbox ───────────────────────────────────────────────────

export interface InboxCreateBody {
  public_key: string;
  key_exchange: "xwing-v1";
  owner_token_hash: string;
  display_name: string;
  upload_pin?: string;
  turnstile_token?: string;
}

export async function createPersonalInbox(body: InboxCreateBody): Promise<InboxCreateResponse> {
  return req("/api/inbox/create", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...plusTokenHeaders() },
    body: JSON.stringify(body),
  });
}

export async function getPersonalInbox(inboxId: string): Promise<InboxPublicInfoResponse> {
  return req(`/api/inbox/${segment(inboxId)}`);
}

export async function resolveDomainInbox(domain: string): Promise<InboxDomainResolveResponse> {
  return req(`/api/inbox/resolve-domain?domain=${encodeURIComponent(domain)}`);
}

export async function getPersonalInboxSummary(inboxId: string, ownerToken: string): Promise<InboxOwnerSummaryResponse> {
  return req(`/api/inbox/${segment(inboxId)}/owner/summary`, {
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export interface InboxFileInitBody {
  size_bytes: number;
  chunk_count: number;
  key_exchange: "xwing-v1";
  encrypted_metadata: string;
  metadata_iv: string;
  file_iv: string;
  wrapped_file_key: string;
  kem_ciphertext: string;
  wrapped_key_iv: string;
  turnstile_token?: string;
}

export async function inboxFileInit(
  inboxId: string,
  body: InboxFileInitBody,
  uploadPin?: string,
): Promise<InboxFileInitResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...plusTokenHeaders() };
  if (uploadPin && uploadPin.trim().length > 0) headers["X-Inbox-Pin"] = uploadPin.trim();
  return req(`/api/inbox/${segment(inboxId)}/files/init`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

export async function getInboxUploadStatus(inboxId: string, fileId: string): Promise<UploadStatusResponse> {
  return req(`/api/inbox/${segment(inboxId)}/files/${segment(fileId)}/upload-status`);
}

export async function uploadInboxPart(
  inboxId: string,
  fileId: string,
  partIndex: number,
  body: Blob,
): Promise<void> {
  const res = await fetch(`${BASE}/api/inbox/${segment(inboxId)}/files/${segment(fileId)}/part/${segment(partIndex)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body,
  });
  if (!res.ok) throw new ApiError("server_error", res.status);
}

export async function inboxComplete(inboxId: string, fileId: string): Promise<void> {
  await req(`/api/inbox/${segment(inboxId)}/files/${segment(fileId)}/complete`, { method: "PUT" });
}

export async function getInboxOwnerFiles(inboxId: string, ownerToken: string): Promise<InboxOwnerFilesResponse> {
  return req(`/api/inbox/${segment(inboxId)}/owner/files`, {
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export async function getInboxOwnerFileBlob(
  inboxId: string,
  fileId: string,
  ownerToken: string,
): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${BASE}/api/inbox/${segment(inboxId)}/owner/files/${segment(fileId)}/blob`, {
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
  if (!res.ok) {
    if (res.status === 403) throw new ApiError("forbidden", res.status);
    if (res.status === 404 || res.status === 410) throw new ApiError("not_found", res.status);
    throw new ApiError("server_error", res.status);
  }
  if (!res.body) throw new ApiError("server_error", res.status);
  return res.body;
}

export async function deleteInboxOwnerFile(inboxId: string, fileId: string, ownerToken: string): Promise<void> {
  await req(`/api/inbox/${segment(inboxId)}/owner/files/${segment(fileId)}`, {
    method: "DELETE",
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export interface InboxPatchBody {
  display_name?: string;
  is_paused?: boolean;
  upload_pin?: string | null;
}

export async function updatePersonalInbox(
  inboxId: string,
  ownerToken: string,
  body: InboxPatchBody,
): Promise<InboxPatchResponse> {
  return req(`/api/inbox/${segment(inboxId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Inbox-Owner-Token": ownerToken },
    body: JSON.stringify(body),
  });
}

export async function burnPersonalInbox(inboxId: string, ownerToken: string): Promise<void> {
  await req(`/api/inbox/${segment(inboxId)}`, {
    method: "DELETE",
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export interface InboxKnockCreateBody {
  key_exchange: "xwing-v1";
  kem_ciphertext: string;
  wrapped_key: string;
  wrapped_key_iv: string;
  encrypted_payload: string;
  payload_iv: string;
  turnstile_token?: string;
}

export async function sendInboxKnock(
  inboxId: string,
  body: InboxKnockCreateBody,
  uploadPin?: string,
): Promise<InboxKnockCreateResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (uploadPin && uploadPin.trim().length > 0) headers["X-Inbox-Pin"] = uploadPin.trim();
  return req(`/api/inbox/${segment(inboxId)}/knock`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

export async function getInboxOwnerKnocks(
  inboxId: string,
  ownerToken: string,
): Promise<InboxOwnerKnocksResponse> {
  return req(`/api/inbox/${segment(inboxId)}/owner/knocks`, {
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export async function deleteInboxKnock(
  inboxId: string,
  knockId: string,
  ownerToken: string,
): Promise<void> {
  await req(`/api/inbox/${segment(inboxId)}/owner/knocks/${segment(knockId)}`, {
    method: "DELETE",
    headers: { "X-Inbox-Owner-Token": ownerToken },
  });
}

export async function getPairSession(pairId: string): Promise<DevicePairGetResponse> {
  return req(`/api/inbox/pair/${segment(pairId)}`);
}
