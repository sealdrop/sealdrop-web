import { useTranslation } from "react-i18next";
import { IOS_APP_STORE_URL } from "../lib/app-store.js";

export type BrowserNavigatorLike = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;

export function isIOSBrowser(nav?: BrowserNavigatorLike): boolean {
  const target = nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  if (!target) return false;
  if (/iPhone|iPad|iPod/i.test(target.userAgent)) return true;
  // iPadOS Safari reports a desktop Macintosh UA with touch points.
  return target.platform === "MacIntel" && target.maxTouchPoints > 1;
}

/**
 * Maps a web transfer path + client-side hash fragment to `sealdrop://`
 * without sending the fragment anywhere over the network.
 */
export function buildSealDropAppUrl(pathname: string, hash: string): string | null {
  const cleanPath = pathname.replace(/^\/+/, "");
  if (
    !cleanPath.startsWith("s/") &&
    !cleanPath.startsWith("r/") &&
    !cleanPath.startsWith("to/") &&
    !cleanPath.startsWith("p/") &&
    !cleanPath.startsWith("pair/")
  ) {
    return null;
  }
  return `sealdrop://${cleanPath}${hash}`;
}

export interface OpenInAppBannerProps {
  allowAllPlatforms?: boolean;
  label?: string;
  hint?: string;
}

export function OpenInAppBanner({ allowAllPlatforms = false, label, hint }: OpenInAppBannerProps = {}) {
  const { t } = useTranslation();
  if (typeof window === "undefined" || (!allowAllPlatforms && !isIOSBrowser())) {
    return null;
  }
  const appUrl = buildSealDropAppUrl(window.location.pathname, window.location.hash);
  if (!appUrl) {
    return null;
  }

  const isIOS = isIOSBrowser();
  const appsHref = isIOS && IOS_APP_STORE_URL ? IOS_APP_STORE_URL : "/apps";
  const isExternalStore = isIOS && IOS_APP_STORE_URL !== null;

  return (
    <div className="stack-sm">
      <p className="hint" style={{ textAlign: "center" }}>
        {hint ?? t("common.openInAppHint")}
      </p>
      <a href={appUrl} className="btn btn-secondary">
        {label ?? t("common.openInApp")}
      </a>
      <p className="hint" style={{ textAlign: "center" }}>
        <a
          href={appsHref}
          {...(isExternalStore ? { target: "_blank", rel: "noreferrer" } : {})}
          style={{ textDecoration: "underline", textUnderlineOffset: "3px" }}
        >
          {t("common.getApps")}
        </a>
      </p>
    </div>
  );
}
