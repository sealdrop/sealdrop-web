// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CliAuthorizePage } from "./CliAuthorizePage.js";
import { resetPublicLimitsCacheForTesting } from "../lib/api.js";

vi.mock("../lib/use-page-title.js", () => ({ usePageTitle: vi.fn() }));

describe("CliAuthorizePage", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    resetPublicLimitsCacheForTesting();
    const query = new URLSearchParams({
      request_nonce: "A".repeat(43), secret_proof: "B".repeat(43),
      size_bytes: "10485760", expiry_preset: "open-once",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}`);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/limits")) {
        return Response.json({
          free_max_file_size_bytes: 2 * 1024 * 1024 * 1024,
          free_daily_upload_bytes: 10 * 1024 * 1024 * 1024,
          free_hourly_upload_count: 25,
          plus_max_file_size_bytes: 25 * 1024 * 1024 * 1024,
          plus_daily_upload_bytes: 100 * 1024 * 1024 * 1024,
          plus_hourly_upload_count: 100,
          max_active_storage_bytes: null,
          hard_max_file_size_bytes: 200 * 1024 * 1024 * 1024,
        });
      }
      return Response.json({ approved: true }, { status: 201 });
    }));
  });

  it("shows the bounded request and completes approval", async () => {
    render(<CliAuthorizePage />);
    expect(screen.getByText("10.0 MB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Authorize upload" }));
    await waitFor(() => expect(screen.getByText("Return to your terminal")).toBeInTheDocument());
    expect(fetch).toHaveBeenCalledWith("/api/cli/upload-authorizations/approve", expect.objectContaining({ method: "POST" }));
  });

  it("rejects malformed authorization URLs without calling the API", () => {
    window.history.replaceState({}, "", "/cli/authorize?request_nonce=bad");
    render(<CliAuthorizePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid CLI request");
    expect(fetch).not.toHaveBeenCalledWith("/api/cli/upload-authorizations/approve", expect.anything());
  });

  it("blocks requests exceeding the free limit with a link to SealDrop Plus", () => {
    const query = new URLSearchParams({
      request_nonce: "A".repeat(43), secret_proof: "B".repeat(43),
      size_bytes: String(3 * 1024 * 1024 * 1024), expiry_preset: "open-once",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}`);
    render(<CliAuthorizePage />);
    expect(screen.getByRole("alert")).toHaveTextContent("Over 2 GB free limit.");
    expect(screen.getByRole("link", { name: "Get SealDrop Plus" })).toHaveAttribute("href", "/apps");
    expect(screen.getByRole("button", { name: "Authorize upload" })).toBeDisabled();
  });

  it("shows the free-limit message if the approve endpoint returns 413", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/limits")) {
        return Response.json({
          free_max_file_size_bytes: 2 * 1024 * 1024 * 1024,
          free_daily_upload_bytes: null,
          free_hourly_upload_count: null,
          plus_max_file_size_bytes: null,
          plus_daily_upload_bytes: null,
          plus_hourly_upload_count: null,
          max_active_storage_bytes: null,
          hard_max_file_size_bytes: 200 * 1024 * 1024 * 1024,
        });
      }
      return Response.json({ error: "file_too_large_free_tier" }, { status: 413 });
    }));
    render(<CliAuthorizePage />);
    fireEvent.click(screen.getByRole("button", { name: "Authorize upload" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Over 2 GB free limit."));
    expect(screen.getByRole("link", { name: "Get SealDrop Plus" })).toHaveAttribute("href", "/apps");
  });

  it("reads #plus=<token> from the URL fragment, unlocks Plus limit, and forwards header", async () => {
    const plusToken = "sdp_v1.eyJ2IjoxfQ.abcdef123456";
    const query = new URLSearchParams({
      request_nonce: "A".repeat(43), secret_proof: "B".repeat(43),
      size_bytes: String(3 * 1024 * 1024 * 1024), expiry_preset: "open-once",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}#plus=${plusToken}`);
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/api/limits")) {
        return Response.json({
          free_max_file_size_bytes: 2 * 1024 * 1024 * 1024,
          free_daily_upload_bytes: null,
          free_hourly_upload_count: null,
          plus_max_file_size_bytes: 25 * 1024 * 1024 * 1024,
          plus_daily_upload_bytes: null,
          plus_hourly_upload_count: null,
          max_active_storage_bytes: null,
          hard_max_file_size_bytes: 200 * 1024 * 1024 * 1024,
        });
      }
      if (url.endsWith("/api/plus/status")) {
        return Response.json({
          active: true,
          source: "token",
          plan: "plus_monthly",
          expires_at: "2027-01-23T00:00:00.000Z",
          limits: { max_file_size_bytes: 25 * 1024 * 1024 * 1024, daily_upload_bytes: null, hourly_upload_count: null },
        });
      }
      return Response.json({ approved: true }, { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CliAuthorizePage />);
    expect(window.location.hash).toBe("");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Authorize upload" })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Authorize upload" }));
    await waitFor(() => expect(screen.getByText("Return to your terminal")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/cli/upload-authorizations/approve",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-SealDrop-Plus-Token": plusToken }),
      }),
    );
  });

  it("approves Direct P2P CLI authorization requests with size_bytes=1", async () => {
    const query = new URLSearchParams({
      request_nonce: "C".repeat(43), secret_proof: "D".repeat(43),
      size_bytes: "1", expiry_preset: "p2p",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}`);
    render(<CliAuthorizePage />);
    expect(screen.getByRole("heading", { name: "Authorize one Direct P2P session" })).toBeInTheDocument();
    expect(screen.getByText("Direct P2P (no cloud storage)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Authorize Direct P2P" }));
    await waitFor(() => expect(screen.getByText("Return to your terminal")).toBeInTheDocument());
    expect(fetch).toHaveBeenCalledWith(
      "/api/cli/upload-authorizations/approve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          request_nonce: "C".repeat(43),
          secret_proof: "D".repeat(43),
          size_bytes: 1,
          expiry_preset: "p2p",
        }),
      }),
    );
  });

  it("approves Receive Drop authorization requests with size_bytes=1", async () => {
    const query = new URLSearchParams({
      request_nonce: "E".repeat(43), secret_proof: "F".repeat(43),
      size_bytes: "1", expiry_preset: "receive",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}`);
    render(<CliAuthorizePage />);
    expect(screen.getByRole("heading", { name: "Authorize one Receive Drop" })).toBeInTheDocument();
    expect(screen.getByText("Receive Drop (post-quantum encrypted inbox)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Authorize Receive Drop" }));
    await waitFor(() => expect(screen.getByText("Return to your terminal")).toBeInTheDocument());
    expect(fetch).toHaveBeenCalledWith(
      "/api/cli/upload-authorizations/approve",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          request_nonce: "E".repeat(43),
          secret_proof: "F".repeat(43),
          size_bytes: 1,
          expiry_preset: "receive",
        }),
      }),
    );
  });
});
