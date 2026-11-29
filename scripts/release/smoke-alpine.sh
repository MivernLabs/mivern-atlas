#!/usr/bin/env bash
# Smoke-tests a musl binary and its npm install in an Alpine container without
# network access. The arguments are the binary name, the version and the target.
set -euo pipefail

binary=${1:?Usage: scripts/release/smoke-alpine.sh <binary> <version> <target>}
version=${2:?Pass the version.}
target=${3:?Pass the target.}

docker run --rm --network none \
  -v "$PWD/dist:/dist:ro" \
  -v "$PWD/scripts/release:/scripts:ro" \
  node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a \
  sh -ec 'node /scripts/smoke.mjs "/dist/release/$1" "$2"; node /scripts/install-check.mjs /dist/npm "$3" "$2"' \
  atlas-smoke "$binary" "$version" "$target"
