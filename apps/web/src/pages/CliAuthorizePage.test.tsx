// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CliAuthorizePage } from "./CliAuthorizePage.js";

vi.mock("../lib/use-page-title.js", () => ({ usePageTitle: vi.fn() }));

describe("CliAuthorizePage", () => {
  beforeEach(() => {
    const query = new URLSearchParams({
      request_nonce: "A".repeat(43), secret_proof: "B".repeat(43),
      size_bytes: "10485760", expiry_preset: "open-once",
    });
    window.history.replaceState({}, "", `/cli/authorize?${query}`);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ approved: true }, { status: 201 })));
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
    expect(fetch).not.toHaveBeenCalled();
  });
});
