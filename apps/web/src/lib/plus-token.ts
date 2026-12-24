export const PLUS_TOKEN_STORAGE_KEY = "sealdrop_plus_token";
const PLUS_TOKEN_PATTERN = /^sdp_v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function isPlausiblePlusToken(value: string): boolean {
  return PLUS_TOKEN_PATTERN.test(value.trim());
}

export function getStoredPlusToken(): string | null {
  try {
    const value = window.localStorage.getItem(PLUS_TOKEN_STORAGE_KEY)?.trim() ?? "";
    return isPlausiblePlusToken(value) ? value : null;
  } catch {
    return null;
  }
}

export function setStoredPlusToken(token: string): void {
  const trimmed = token.trim();
  if (!isPlausiblePlusToken(trimmed)) {
    throw new Error("invalid_plus_token_format");
  }
  try {
    window.localStorage.setItem(PLUS_TOKEN_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function clearStoredPlusToken(): void {
  try {
    window.localStorage.removeItem(PLUS_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function extractPlusTokenFromHash(hash: string): string | null {
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!trimmed) return null;
  const candidate = new URLSearchParams(trimmed).get("plus")?.trim() ?? "";
  return isPlausiblePlusToken(candidate) ? candidate : null;
}
