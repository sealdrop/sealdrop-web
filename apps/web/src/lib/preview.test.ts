// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  PREVIEW_MAX_MEDIA_BYTES,
  PREVIEW_MAX_TEXT_BYTES,
  classifyPreviewKind,
  collectStreamBytes,
  hasUnsafeActiveContentSignature,
  isSafePreviewPayload,
  parseDeleteLink,
  safePreviewMimeType,
} from "./preview.js";

describe("preview helpers", () => {
  it("classifies safe raster, audio, video, and text files and blocks active/oversized formats", () => {
    expect(classifyPreviewKind("photo.png", "image/png", 1024)).toBe("image");
    expect(classifyPreviewKind("photo.webp", "application/octet-stream", 2048)).toBe("image");
    expect(classifyPreviewKind("clip.mp4", "video/mp4", PREVIEW_MAX_MEDIA_BYTES)).toBe("video");
    expect(classifyPreviewKind("clip.mp4", "video/mp4", PREVIEW_MAX_MEDIA_BYTES + 1)).toBeNull();
    expect(classifyPreviewKind("voice.mp3", "audio/mpeg", 50_000)).toBe("audio");
    expect(classifyPreviewKind("notes.md", "text/markdown", 1024)).toBe("text");
    expect(classifyPreviewKind("notes.txt", "text/plain", PREVIEW_MAX_TEXT_BYTES + 1)).toBeNull();
    expect(classifyPreviewKind("zero.txt", "text/plain", 0)).toBeNull();

    // Explicitly block SVG, HTML, XHTML, and PDF to prevent active-content / iframe execution.
    expect(classifyPreviewKind("icon.svg", "image/svg+xml", 512)).toBeNull();
    expect(classifyPreviewKind("page.html", "text/html", 512)).toBeNull();
    expect(classifyPreviewKind("page.xhtml", "application/xhtml+xml", 512)).toBeNull();
    expect(classifyPreviewKind("doc.pdf", "application/pdf", 512)).toBeNull();
    expect(classifyPreviewKind("sneaky.svg", "text/plain", 512)).toBeNull();

    expect(safePreviewMimeType("text/markdown", "text")).toBe("text/plain; charset=utf-8");
    expect(safePreviewMimeType("image/svg+xml", "image")).toBe("application/octet-stream");
    expect(safePreviewMimeType("image/jpg", "image")).toBe("image/jpeg");
    expect(safePreviewMimeType("application/octet-stream", "image", "photo.webp")).toBe("image/webp");
    expect(safePreviewMimeType("application/octet-stream", "audio", "clip.mp3")).toBe("audio/mpeg");
    expect(safePreviewMimeType("application/octet-stream", "video", "clip.mov")).toBe("video/quicktime");
  });

  it("rejects active-content signatures masquerading as media files", () => {
    const enc = new TextEncoder();
    expect(hasUnsafeActiveContentSignature(enc.encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBe(true);
    expect(hasUnsafeActiveContentSignature(enc.encode("\uFEFF  \n<!DOCTYPE html><html>"))).toBe(true);
    expect(hasUnsafeActiveContentSignature(enc.encode("<?xml version='1.0'?><svg>"))).toBe(true);
    expect(isSafePreviewPayload(enc.encode("<script>alert(1)</script>"), "image")).toBe(false);
    expect(isSafePreviewPayload(enc.encode("<script>alert(1)</script>"), "text")).toBe(true);
    expect(isSafePreviewPayload(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image")).toBe(true);
  });

  it("collects stream bytes up to maxBytes and feeds integrity chunks", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5, 6, 7]));
        controller.close();
      },
    });
    const seen: number[] = [];
    const bytes = await collectStreamBytes(stream, 5, (chunk) => {
      seen.push(...chunk);
    });
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5]);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it("parses valid delete links and rejects incomplete ones", () => {
    expect(parseDeleteLink("https://sealdrop.io/s/abc123/delete#token=tokXYZ")).toEqual({
      fileId: "abc123",
      token: "tokXYZ",
    });
    expect(parseDeleteLink("/s/file9/delete#token=secret")).toEqual({
      fileId: "file9",
      token: "secret",
    });
    expect(parseDeleteLink("https://sealdrop.io/s/abc123#key=nope")).toBeNull();
    expect(parseDeleteLink("https://sealdrop.io/s/abc123/delete")).toBeNull();
  });
});
