export interface AppStoreEnv {
  VITE_IOS_APP_STORE_ID?: string | undefined;
  VITE_MACOS_APP_STORE_URL?: string | undefined;
}

export interface AppStoreConfig {
  iosAppId: string | null;
  iosAppStoreUrl: string | null;
  macosAppStoreUrl: string | null;
}

const NUMERIC_APP_ID_PATTERN = /^\d{6,16}$/;
const APPLE_STORE_URL_PREFIX = "https://apps.apple.com/";

export function resolveAppStoreConfig(env: AppStoreEnv): AppStoreConfig {
  const rawId = env.VITE_IOS_APP_STORE_ID?.trim() ?? "";
  const iosAppId = NUMERIC_APP_ID_PATTERN.test(rawId) ? rawId : null;
  const iosAppStoreUrl = iosAppId ? `https://apps.apple.com/app/id${iosAppId}` : null;

  const rawMacUrl = env.VITE_MACOS_APP_STORE_URL?.trim() ?? "";
  const macosAppStoreUrl = rawMacUrl.startsWith(APPLE_STORE_URL_PREFIX)
    ? rawMacUrl
    : iosAppStoreUrl;

  return {
    iosAppId,
    iosAppStoreUrl,
    macosAppStoreUrl,
  };
}

export const FREE_TIER_MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const PLUS_TIER_MAX_FILE_BYTES = 25 * 1024 * 1024 * 1024;

export const APP_STORE_CONFIG = resolveAppStoreConfig({
  VITE_IOS_APP_STORE_ID: import.meta.env["VITE_IOS_APP_STORE_ID"],
  VITE_MACOS_APP_STORE_URL: import.meta.env["VITE_MACOS_APP_STORE_URL"],
});

export const IOS_APP_STORE_ID = APP_STORE_CONFIG.iosAppId;
export const IOS_APP_STORE_URL = APP_STORE_CONFIG.iosAppStoreUrl;
export const MACOS_APP_STORE_URL = APP_STORE_CONFIG.macosAppStoreUrl;

export const ANDROID_REPO_URL = "https://github.com/sealdrop/sealdrop-android";
export const ANDROID_RELEASES_URL = "https://github.com/sealdrop/sealdrop-android/releases/latest";
export const ANDROID_APK_SIGNING_FINGERPRINT =
  "DF:A5:29:F5:0C:4D:8C:EC:88:23:72:3D:2C:0C:66:62:F2:DB:52:00:FB:18:DC:92:B9:A3:D0:DE:12:37:75:82";
export const ANDROID_OBTAINIUM_URL =
  `https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/${encodeURIComponent(JSON.stringify({
    id: "io.sealdrop.app",
    url: ANDROID_REPO_URL,
    author: "sealdrop",
    name: "SealDrop",
  }))}`;
export const ANDROID_FDROID_REPO_URL = "https://sealdrop.github.io/sealdrop-android/fdroid/repo";
export const ANDROID_FDROID_FINGERPRINT =
  "D43991484236EACFC9DD4D836073CCDA6E1BF978360B55540B2D54FBB2F013B1";
export const ANDROID_FDROID_REPO_WITH_FP =
  `${ANDROID_FDROID_REPO_URL}?fingerprint=${ANDROID_FDROID_FINGERPRINT}`;
export const ANDROID_FDROID_DEEP_LINK =
  `fdroidrepos://sealdrop.github.io/sealdrop-android/fdroid/repo?fingerprint=${ANDROID_FDROID_FINGERPRINT}`;
