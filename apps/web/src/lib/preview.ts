export const PREVIEW_MAX_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MiB
export const PREVIEW_MAX_TEXT_BYTES = 1 * 1024 * 1024; // 1 MiB

export type PreviewKind = "image" | "text" | "audio" | "video";

const BLOCKED_MIMES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/pdf",
]);

const BLOCKED_EXTENSIONS = new Set([
  ".svg",
  ".html",
  ".htm",
  ".xhtml",
  ".pdf",
]);

const IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]);
const IMAGE_EXTENSION_MIMES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

const AUDIO_MIMES = new Set([
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "audio/aac",
  "audio/flac",
]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".wav", ".ogg", ".aac", ".flac"]);
const AUDIO_EXTENSION_MIMES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
};

const VIDEO_MIMES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);
const VIDEO_EXTENSION_MIMES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const ACTIVE_CONTENT_PREFIXES = [
  "<svg",
  "<!doctype",
  "<html",
  "<script",
  "<?xml",
  "<iframe",
  "<object",
] as const;

const TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".json", ".csv", ".log", ".yaml", ".yml",
  ".toml", ".ini", ".conf", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".py",
  ".swift", ".rs", ".go", ".sh", ".sql", ".css", ".xml",
]);

function fileExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx < 0) return "";
  return filename.slice(idx).toLowerCase();
}

export function classifyPreviewKind(
  filename: string,
  mimeType: string,
  sizeBytes: number,
): PreviewKind | null {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return null;

  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = fileExtension(filename);

  if (BLOCKED_MIMES.has(mime) || BLOCKED_EXTENSIONS.has(ext)) {
    return null;
  }

  if (IMAGE_MIMES.has(mime) || IMAGE_EXTENSIONS.has(ext)) {
    return sizeBytes <= PREVIEW_MAX_MEDIA_BYTES ? "image" : null;
  }
  if (AUDIO_MIMES.has(mime) || AUDIO_EXTENSIONS.has(ext)) {
    return sizeBytes <= PREVIEW_MAX_MEDIA_BYTES ? "audio" : null;
  }
  if (VIDEO_MIMES.has(mime) || VIDEO_EXTENSIONS.has(ext)) {
    return sizeBytes <= PREVIEW_MAX_MEDIA_BYTES ? "video" : null;
  }
  if (TEXT_MIMES.has(mime) || TEXT_EXTENSIONS.has(ext)) {
    return sizeBytes <= PREVIEW_MAX_TEXT_BYTES ? "text" : null;
  }
  return null;
}

export function safePreviewMimeType(mimeType: string, kind: PreviewKind, filename?: string): string {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = filename ? fileExtension(filename) : "";
  if (kind === "image") {
    if (IMAGE_MIMES.has(mime)) return mime === "image/jpg" ? "image/jpeg" : mime;
    if (mime === "application/octet-stream" || mime === "") return IMAGE_EXTENSION_MIMES[ext] ?? "application/octet-stream";
    return "application/octet-stream";
  }
  if (kind === "audio") {
    if (AUDIO_MIMES.has(mime)) return mime;
    if (mime === "application/octet-stream" || mime === "") return AUDIO_EXTENSION_MIMES[ext] ?? "application/octet-stream";
    return "application/octet-stream";
  }
  if (kind === "video") {
    if (VIDEO_MIMES.has(mime)) return mime;
    if (mime === "application/octet-stream" || mime === "") return VIDEO_EXTENSION_MIMES[ext] ?? "application/octet-stream";
    return "application/octet-stream";
  }
  if (kind === "text") return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

export function hasUnsafeActiveContentSignature(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 512);
  let start = 0;
  // Skip UTF-8 BOM if present.
  if (sample.length >= 3 && sample[0] === 0xef && sample[1] === 0xbb && sample[2] === 0xbf) {
    start = 3;
  }
  // Skip leading ASCII whitespace.
  while (start < sample.length) {
    const b = sample[start]!;
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0c) start++;
    else break;
  }
  const head = new TextDecoder("latin1").decode(sample.subarray(start)).toLowerCase();
  return ACTIVE_CONTENT_PREFIXES.some((prefix) => head.startsWith(prefix));
}

export function isSafePreviewPayload(bytes: Uint8Array, kind: PreviewKind): boolean {
  if (kind === "text") return true;
  return !hasUnsafeActiveContentSignature(bytes);
}

export async function collectStreamBytes(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onChunk?: (chunk: Uint8Array) => Promise<void> | void,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let written = 0;

  while (written < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = maxBytes - written;
    const slice = value.byteLength > remaining ? value.slice(0, remaining) : value;
    await onChunk?.(slice);
    chunks.push(slice);
    written += slice.byteLength;
  }
  await reader.cancel().catch(() => {});

  const out = new Uint8Array(written) as Uint8Array<ArrayBuffer>;
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function saveBlobToDisk(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function parseDeleteLink(deleteLink: string): { fileId: string; token: string } | null {
  try {
    const url = new URL(deleteLink, "https://sealdrop.io");
    const match = /^\/s\/([A-Za-z0-9]+)\/delete$/.exec(url.pathname);
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    if (!match?.[1] || !token) return null;
    return { fileId: match[1], token };
  } catch {
    return null;
  }
}
