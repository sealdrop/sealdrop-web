interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: "release", listener: () => void): void;
  removeEventListener?(type: "release", listener: () => void): void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request(type: "screen"): Promise<WakeLockSentinelLike>;
  };
}

export interface TransferGuardHandle {
  release: () => void;
}

/**
 * Keeps the device screen awake (via the Screen Wake Lock API when supported)
 * and warns before accidental tab close/reload while an active Direct P2P
 * session is open. Fails soft if Wake Lock is unsupported or denied.
 */
export function acquireTransferGuard(options?: {
  onWakeLockChange?: (active: boolean) => void;
}): TransferGuardHandle {
  let released = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let requestInFlight = false;

  const onSentinelRelease = () => {
    sentinel = null;
    if (!released) {
      options?.onWakeLockChange?.(false);
    }
  };

  const requestWakeLock = () => {
    if (released || requestInFlight || sentinel) return;
    if (typeof navigator === "undefined") return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const wakeLock = (navigator as NavigatorWithWakeLock).wakeLock;
    if (!wakeLock?.request) return;

    requestInFlight = true;
    void wakeLock
      .request("screen")
      .then((next) => {
        requestInFlight = false;
        if (released) {
          void next.release().catch(() => {});
          return;
        }
        sentinel = next;
        sentinel.addEventListener?.("release", onSentinelRelease);
        options?.onWakeLockChange?.(true);
      })
      .catch(() => {
        requestInFlight = false;
        if (!released) {
          options?.onWakeLockChange?.(false);
        }
      });
  };

  const onVisibilityChange = () => {
    if (!released && typeof document !== "undefined" && document.visibilityState === "visible") {
      requestWakeLock();
    }
  };

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = "";
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", onBeforeUnload);
  }
  requestWakeLock();

  return {
    release() {
      if (released) return;
      released = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("beforeunload", onBeforeUnload);
      }
      if (sentinel) {
        const held = sentinel;
        sentinel = null;
        held.removeEventListener?.("release", onSentinelRelease);
        void held.release().catch(() => {});
      }
      options?.onWakeLockChange?.(false);
    },
  };
}
