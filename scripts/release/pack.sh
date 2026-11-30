#!/usr/bin/env bash
# Packs the nine npm tarballs next to the binaries and lists every release
# asset with its SHA-256 in RELEASE_ASSET_SHA256SUMS.
set -euo pipefail

npm pack --pack-destination dist/release ./dist/npm/*
cp LICENSE THIRD-PARTY-NOTICES.txt dist/release/

(cd dist/release && sha256sum --check SHA256SUMS)
bash scripts/release/archive-binaries.sh dist/release

cd dist/release
printf '%s\n' "$GITHUB_SHA" > BUILD_COMMIT
sha256sum -- BUILD_COMMIT LICENSE THIRD-PARTY-NOTICES.txt SHA256SUMS atlas-* *.tgz > RELEASE_ASSET_SHA256SUMS
