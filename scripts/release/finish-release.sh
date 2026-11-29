#!/usr/bin/env bash
# Takes the GitHub Release for $TAG out of draft once both registries have the
# packages. It first checks every asset on the release against the manifest
# the draft job verified, which the job downloads to dist/, so a file
# replaced on the draft after that check never goes public.
set -euo pipefail

manifest=RELEASE_ASSET_SHA256SUMS
expected=dist/$manifest

bash scripts/release/verify-tag.sh
# shellcheck source=scripts/release/github-release.sh
source scripts/release/github-release.sh

release=$(find_release)
if [[ -z "$release" ]]; then
  echo "No release exists for $TAG. See Manual recovery in contributing/releasing.md." >&2
  exit 1
fi

release_id=$(jq -er .id <<< "$release")
assets=$(gh api --paginate --slurp "repos/$GH_REPO/releases/$release_id/assets?per_page=100" | jq -c '[.[][]]')

listed=$( (echo "$manifest"; awk '{print $2}' "$expected") | sort)
present=$(jq -r '.[].name' <<< "$assets" | sort)
if [[ "$listed" != "$present" ]]; then
  echo "The release for $TAG does not hold exactly the assets that $manifest lists:" >&2
  diff <(echo "$listed") <(echo "$present") >&2 || true
  exit 1
fi

checked=$(mktemp -d)
trap 'rm -rf "$checked"' EXIT

asset_hash() {
  local metadata digest id
  metadata=$(jq -c --arg name "$1" '.[] | select(.name == $name)' <<< "$assets")
  if [[ $(jq -r .state <<< "$metadata") != uploaded ]]; then
    return 0
  fi

  digest=$(jq -r '.digest // empty' <<< "$metadata")
  if [[ -n "$digest" ]]; then
    echo "${digest#sha256:}"
    return 0
  fi

  id=$(jq -er .id <<< "$metadata")
  gh api -H 'Accept: application/octet-stream' "repos/$GH_REPO/releases/assets/$id" > "$checked/asset"
  sha256sum "$checked/asset" | awk '{print $1}'
}

while read -r hash name; do
  if [[ $(asset_hash "$name") != "$hash" ]]; then
    echo "$name on the release for $TAG differs from $manifest. See Manual recovery in contributing/releasing.md." >&2
    exit 1
  fi
done < <(sha256sum "$expected" | awk -v name="$manifest" '{print $1, name}'; cat "$expected")

if [[ $(jq -r .draft <<< "$release") == true ]]; then
  gh api --method PATCH "repos/$GH_REPO/releases/$release_id" -F draft=false
fi
