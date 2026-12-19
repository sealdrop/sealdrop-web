import type {
  SendInitResponse,
  SendMetadataResponse,
  ReceiveInitResponse,
  ReceiveSessionResponse,
  ReceiveFileInitResponse,
  OwnerFilesResponse,
  UploadStatusResponse,
  KeyExchange,
} from "@sealdrop/shared";

const BASE = import.meta.env["VITE_API_URL"] ?? "";

function segment(value: string | number): string {
  return encodeURIComponent(String(value));
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) {
    const status = res.status;
    if (status === 404) throw new ApiError("not_found", status);
    if (status === 410) throw new ApiError("gone", status);
    if (status === 413) throw new ApiError("too_large", status);
    if (status === 426) throw new ApiError("upgrade_required", status);
    throw new ApiError("server_error", status);
  }
  return res.json() as Promise<T>;
}

export class ApiError extends Error {
  constructor(
    public readonly code: "not_found" | "gone" | "too_large" | "upgrade_required" | "server_error",
    public readonly status: number,
  ) {
    super(code);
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
    headers: { "Content-Type": "application/json" },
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
    headers: { "Content-Type": "application/json" },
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
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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

export async function approveCliUpload(body: ApproveCliUploadBody): Promise<void> {
  await req("/api/cli/upload-authorizations/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ─── Pro validation waitlist ───────────────────────────────────────────────

export interface ProWaitlistBody {
  email: string;
  role: "accountant" | "tax-advisor" | "bookkeeper" | "other";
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
