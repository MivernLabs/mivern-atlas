#!/usr/bin/env bash
# Takes the GitHub Release for $TAG out of draft once both registries have the packages.
set -euo pipefail

bash scripts/release/verify-tag.sh
# shellcheck source=scripts/release/github-release.sh
source scripts/release/github-release.sh

release=$(find_release)
if [[ -z "$release" ]]; then
  echo "No release exists for $TAG. See Manual recovery in contributing/releasing.md." >&2
  exit 1
fi

draft=$(jq -r .draft <<< "$release")
if [[ "$draft" == true ]]; then
  release_id=$(jq -er .id <<< "$release")
  gh api --method PATCH "repos/$GH_REPO/releases/$release_id" -F draft=false
fi
