#!/usr/bin/env bash
# Decides which bytes the draft comes from. The first attempt of a run saves
# the prepared assets as the draft-assets artifact before draft.sh can create
# or change the draft, and no step ever replaces that backup. Signing
# timestamps the macOS binaries, so Re-run all jobs prepares new bytes, and
# every later attempt reuses the backup instead. Writes backup=saved or
# backup=new to $GITHUB_OUTPUT.
set -euo pipefail

prepared=dist/release
manifest=RELEASE_ASSET_SHA256SUMS

# A failed lookup stops the job, so it never falls back to newly prepared bytes.
if ! artifacts=$(gh api "repos/$GH_REPO/actions/runs/$GITHUB_RUN_ID/artifacts?name=draft-assets&per_page=100"); then
  echo "Could not check for the draft-assets backup of this run. Re-run failed jobs." >&2
  exit 1
fi

saved=$(jq '[.artifacts[] | select(.name == "draft-assets" and (.expired | not))] | length' <<< "$artifacts")
if [[ "$saved" -gt 0 ]]; then
  echo "backup=saved" >> "$GITHUB_OUTPUT"
  exit 0
fi

(cd "$prepared" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
if [[ $(cat "$prepared/BUILD_COMMIT") != "$GITHUB_SHA" ]]; then
  echo "The prepared assets for $TAG came from a different commit." >&2
  exit 1
fi

echo "backup=new" >> "$GITHUB_OUTPUT"
