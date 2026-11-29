#!/usr/bin/env bash
# Signs and notarizes one macOS release binary in CI. The certificate, the
# temporary keychain and the notary key exist only while this script runs, so
# none of them is on disk when a later step runs the signed binary.
set -euo pipefail

target=${1:?Usage: scripts/release/sign-macos.sh <darwin target>}
: "${SIGNING_DIR:?Set SIGNING_DIR to a folder that does not exist yet.}"
: "${MACOS_SIGNING_CERTIFICATE_P12_BASE64:?Set MACOS_SIGNING_CERTIFICATE_P12_BASE64.}"
: "${MACOS_SIGNING_CERTIFICATE_PASSWORD:?Set MACOS_SIGNING_CERTIFICATE_PASSWORD.}"
: "${APP_STORE_CONNECT_API_KEY_P8_BASE64:?Set APP_STORE_CONNECT_API_KEY_P8_BASE64.}"

# Apple's intermediate from https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer.
# It completes the certificate chain on runner images that lack it.
intermediate=scripts/release/developer-id-g2-ca.cer
intermediate_sha256=f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a

keychain="$SIGNING_DIR/signing.keychain-db"
certificate="$SIGNING_DIR/developer-id.p12"
export APP_STORE_CONNECT_API_KEY_PATH="$SIGNING_DIR/app-store-connect.p8"

remove_signing_files() {
  local status=$?

  # delete-keychain also removes the keychain from the search list.
  if [[ -f "$keychain" ]] && ! security delete-keychain "$keychain"; then
    status=1
  fi

  rm -rf "$SIGNING_DIR" || status=1
  exit "$status"
}

if [[ -e "$SIGNING_DIR" ]]; then
  echo "$SIGNING_DIR already exists. Remove it first." >&2
  exit 1
fi

umask 077
mkdir -p "$SIGNING_DIR"
trap remove_signing_files EXIT

password=$(openssl rand -base64 32)
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  echo "::add-mask::$password"
fi

printf '%s' "$MACOS_SIGNING_CERTIFICATE_P12_BASE64" | base64 --decode > "$certificate"
printf '%s' "$APP_STORE_CONNECT_API_KEY_P8_BASE64" | base64 --decode > "$APP_STORE_CONNECT_API_KEY_PATH"
echo "$intermediate_sha256  $intermediate" | shasum -a 256 -c -

security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$intermediate" -k "$keychain"
security import "$certificate" -k "$keychain" -f pkcs12 -P "$MACOS_SIGNING_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
rm -f "$certificate"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" > /dev/null

# Put the new keychain first in the search list and keep the others. xargs reads the quoted paths.
security list-keychains -d user | xargs security list-keychains -d user -s "$keychain"
security find-identity -v -p codesigning "$keychain"

bun scripts/release/sign-macos.ts "$target"
