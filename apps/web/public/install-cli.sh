#!/usr/bin/env bash
# Installs the SealDrop CLI without requiring Node.js.
#
#   curl -fsSL https://sealdrop.io/install-cli.sh | bash
#
# This script is deliberately thin: it finds a release, verifies a signed
# manifest, verifies a checksum, then places one file. Nothing else — no
# package-manager calls, no interactive prompts, no sudo. Inspect it first:
#   curl -fsSL https://sealdrop.io/install-cli.sh
set -euo pipefail

REPO="sealdrop/sealdrop-cli"

# Pinned signing keys for cli-manifest.json — also published at
# https://sealdrop.io/cli-manifest-public.pem and
# https://sealdrop.io/cli-manifest-pq-public.pem for independent inspection.
CLI_MANIFEST_PUBLIC_KEY='-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEGLdz/SHEHmRa82hwuoq+VrF6jxzB
7Qa/k1tN7cnVR70MDjDTQlQyuvbrHFppVbk/TRlnGs0b6DQFv5egq8nuDA==
-----END PUBLIC KEY-----'
CLI_MANIFEST_PQ_PUBLIC_KEY='-----BEGIN PUBLIC KEY-----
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
WjmU0lse
-----END PUBLIC KEY-----'

info()  { printf '\033[34m▸\033[0m %s\n' "$*"; }
warn()  { printf '\033[33m!\033[0m %s\n' "$*" >&2; }
ok()    { printf '\033[32m✔\033[0m %s\n' "$*"; }
fail()  { printf '\033[31m✖\033[0m %s\n' "$*" >&2; exit 1; }

for cmd in curl openssl jq; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is required but not found. Install it and re-run, or use 'npx @sealdrop/cli' instead."
done

case "$(uname -s)" in
  Linux)  OS_NAME="linux" ;;
  Darwin) OS_NAME="macos" ;;
  *) fail "Unsupported OS: $(uname -s). Use 'npx @sealdrop/cli' instead (a Windows installer is available at https://sealdrop.io/install-cli.ps1)." ;;
esac

case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *) fail "Unsupported architecture: $(uname -m)." ;;
esac

if [ "$OS_NAME" = "macos" ] && [ "$ARCH" = "x64" ]; then
  fail "Standalone binaries are not available for Intel macOS. Install Node.js 22+ and run: npm install --global @sealdrop/cli (or use npx @sealdrop/cli)."
fi

VERSION="${SEALDROP_CLI_VERSION:-}"
if [ -z "$VERSION" ]; then
  info "Looking up the latest release..."
  LATEST_TAG="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | jq -r '.tag_name')"
  [ -n "$LATEST_TAG" ] && [ "$LATEST_TAG" != "null" ] || fail "Could not determine the latest release. Set SEALDROP_CLI_VERSION to pin a version (also avoids GitHub API rate limits)."
  VERSION="${LATEST_TAG#v}"
fi

ASSET_NAME="sealdrop-${VERSION}-${OS_NAME}-${ARCH}"
RELEASE_URL="https://github.com/${REPO}/releases/download/v${VERSION}"
BINARY_URL="${RELEASE_URL}/${ASSET_NAME}"
MANIFEST_URL="${RELEASE_URL}/cli-manifest.json"

TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

info "Downloading ${BINARY_URL}"
curl -fsSL "$BINARY_URL" -o "$TMPDIR/binary"
info "Downloading ${MANIFEST_URL}"
curl -fsSL "$MANIFEST_URL" -o "$TMPDIR/cli-manifest.json"

# 1) Verify the manifest's signature BEFORE trusting anything inside it.
# The signed payload is a literal string field — extracted verbatim via jq's
# raw (-r) output, never re-serialized, so there's no risk of a JSON library
# silently reformatting it (dates, key order, ...) before verification.
printf '%s\n' "$CLI_MANIFEST_PUBLIC_KEY" > "$TMPDIR/pubkey.pem"
PAYLOAD="$(jq -r '.payload // ""' "$TMPDIR/cli-manifest.json")"
[ -n "$PAYLOAD" ] || fail "cli-manifest.json has no payload — aborting."
# Write without a trailing newline — command substitution above already
# stripped jq's own trailing newline, and printf adds none of its own. The
# signature was computed over these exact bytes; one stray byte breaks it.
printf '%s' "$PAYLOAD" > "$TMPDIR/payload.json"
jq -r '.signature.value // ""' "$TMPDIR/cli-manifest.json" | base64 -d > "$TMPDIR/signature.der" 2>/dev/null \
  || fail "cli-manifest.json has no valid signature — aborting."
openssl dgst -sha256 -verify "$TMPDIR/pubkey.pem" -signature "$TMPDIR/signature.der" "$TMPDIR/payload.json" >/dev/null 2>&1 \
  || fail "Signature verification FAILED for cli-manifest.json. Refusing to install — this release may be tampered with."
ok "Classical manifest signature verified (ECDSA)"

# 1b) Verify the ML-DSA-65 post-quantum signature when the manifest carries one.
PQ_ALG="$(jq -r '.signature.pq.alg // ""' "$TMPDIR/cli-manifest.json")"
PQ_SIGNATURE="$(jq -r '.signature.pq.value // ""' "$TMPDIR/cli-manifest.json")"
if [ -n "$PQ_SIGNATURE" ]; then
  [ "$PQ_ALG" = "ML-DSA-65" ] || fail "Unsupported post-quantum signature algorithm: ${PQ_ALG}"
  printf '%s\n' "$CLI_MANIFEST_PQ_PUBLIC_KEY" > "$TMPDIR/pq-pubkey.pem"
  printf '%s' "$PQ_SIGNATURE" | base64 -d > "$TMPDIR/pq-signature.bin" 2>/dev/null \
    || fail "cli-manifest.json has a malformed post-quantum signature — aborting."
  if openssl list -signature-algorithms 2>/dev/null | grep -qi 'ML-DSA-65'; then
    openssl pkeyutl -verify -pubin -inkey "$TMPDIR/pq-pubkey.pem" -rawin \
      -in "$TMPDIR/payload.json" -sigfile "$TMPDIR/pq-signature.bin" >/dev/null 2>&1 \
      || fail "Post-quantum signature verification FAILED for cli-manifest.json. Refusing to install — this release may be tampered with."
    ok "Post-quantum manifest signature verified (ML-DSA-65)"
  elif [ "${SEALDROP_REQUIRE_PQ:-0}" = "1" ]; then
    fail "OpenSSL on this system cannot verify ML-DSA-65 signatures, and SEALDROP_REQUIRE_PQ=1 is set. Install OpenSSL 3.5+ (or use 'npx @sealdrop/cli')."
  else
    warn "OpenSSL here does not support ML-DSA-65; only the classical ECDSA signature was verified. Set SEALDROP_REQUIRE_PQ=1 to require post-quantum verification (needs OpenSSL 3.5+)."
  fi
else
  [ "${SEALDROP_REQUIRE_PQ:-0}" = "1" ] && fail "Legacy manifest has no post-quantum signature and SEALDROP_REQUIRE_PQ=1 is set."
  warn "Legacy manifest has no post-quantum signature; only the classical ECDSA signature was verified."
fi

# 2) Only now look up this platform's checksum and verify the binary against it.
EXPECTED_SHA256="$(jq -r --arg name "$ASSET_NAME" '.assets[] | select(.path == $name) | .sha256' "$TMPDIR/payload.json")"
[ -n "$EXPECTED_SHA256" ] || fail "No checksum entry for ${ASSET_NAME} in cli-manifest.json."

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL_SHA256="$(sha256sum "$TMPDIR/binary" | awk '{print $1}')"
else
  ACTUAL_SHA256="$(shasum -a 256 "$TMPDIR/binary" | awk '{print $1}')"
fi
[ "$ACTUAL_SHA256" = "$EXPECTED_SHA256" ] || fail "Checksum mismatch for ${ASSET_NAME} (expected ${EXPECTED_SHA256}, got ${ACTUAL_SHA256}). Refusing to install."
ok "Binary checksum verified"

# 3) Only after both checks pass, install — no sudo, no shell rc edits.
INSTALL_DIR="${SEALDROP_CLI_INSTALL_DIR:-$HOME/.local/bin}"
mkdir -p "$INSTALL_DIR"
chmod +x "$TMPDIR/binary"
mv "$TMPDIR/binary" "$INSTALL_DIR/sealdrop"
ok "Installed to ${INSTALL_DIR}/sealdrop"

case ":${PATH}:" in
  *":${INSTALL_DIR}:"*) ;;
  *) info "${INSTALL_DIR} is not on your PATH. Add this to your shell profile:
    export PATH=\"${INSTALL_DIR}:\$PATH\"" ;;
esac

"${INSTALL_DIR}/sealdrop" --version
