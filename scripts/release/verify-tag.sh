#!/usr/bin/env bash
set -euo pipefail

object=$(gh api "repos/$GH_REPO/git/ref/tags/$TAG" --jq .object)
while [[ $(jq -r .type <<< "$object") == tag ]]; do
  sha=$(jq -er .sha <<< "$object")
  object=$(gh api "repos/$GH_REPO/git/tags/$sha" --jq .object)
done

commit=$(jq -er '. | select(.type == "commit") | .sha' <<< "$object")
if [[ "$commit" != "$GITHUB_SHA" ]]; then
  echo "$TAG points to $commit. This run built $GITHUB_SHA." >&2
  exit 1
fi
