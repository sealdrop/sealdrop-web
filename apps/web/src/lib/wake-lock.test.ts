// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireTransferGuard } from "./wake-lock.js";

function setVisibilityState(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });
}

afterEach(() => {
  setVisibilityState("visible");
  vi.restoreAllMocks();
});

describe("acquireTransferGuard", () => {
  it("requests wake lock, re-acquires on visibilitychange, guards beforeunload, and cleans up on release", async () => {
    const releaseSentinel = vi.fn().mockResolvedValue(undefined);
    const sentinelListeners = new Map<string, Set<() => void>>();
    const makeSentinel = () => ({
      release: releaseSentinel,
      addEventListener: (type: "release", fn: () => void) => {
        const set = sentinelListeners.get(type) ?? new Set();
        set.add(fn);
        sentinelListeners.set(type, set);
      },
      removeEventListener: (type: "release", fn: () => void) => {
        sentinelListeners.get(type)?.delete(fn);
      },
    });
    const requestMock = vi.fn().mockImplementation(async () => makeSentinel());
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request: requestMock },
    });

    const states: boolean[] = [];
    const guard = acquireTransferGuard({ onWakeLockChange: (active) => states.push(active) });
    await Promise.resolve();
    await Promise.resolve();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith("screen");
    expect(states).toContain(true);

    // beforeunload warns during active transfer
    const unloadEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);

    // Simulate OS releasing wake lock when tab backgrounds, then returning visible
    setVisibilityState("hidden");
    for (const fn of sentinelListeners.get("release") ?? []) fn();
    expect(states[states.length - 1]).toBe(false);

    setVisibilityState("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    await Promise.resolve();
    expect(requestMock).toHaveBeenCalledTimes(2);

    // release() is idempotent, removes beforeunload, and releases sentinel
    guard.release();
    guard.release();
    expect(releaseSentinel).toHaveBeenCalledTimes(1);

    const postReleaseUnload = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(postReleaseUnload);
    expect(postReleaseUnload.defaultPrevented).toBe(false);
  });

  it("no-ops cleanly when navigator.wakeLock is unavailable", () => {
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: undefined,
    });
    const guard = acquireTransferGuard();
    const unloadEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);
    guard.release();
  });
});
