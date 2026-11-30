#!/usr/bin/env bash
# Takes the GitHub Release for $TAG out of draft once both registries have the
# packages. It checks every asset on the release against dist/, where the
# release job downloads the manifest from the draft-manifest artifact. The
# draft's own manifest never vouches for the draft.
#
# GitHub cannot make the publish request conditional on the asset list, so a
# short window remains between the last listing and the publish. The script
# lists the assets again right before the request, stops if anything changed,
# and checks the published release once more. With release immutability on,
# that last check is final. See "Manual recovery" in contributing/releasing.md.
set -euo pipefail

manifest=RELEASE_ASSET_SHA256SUMS
expected=dist/$manifest
hint='See Manual recovery in contributing/releasing.md.'

bash scripts/release/verify-tag.sh
# shellcheck source=scripts/release/github-release.sh
source scripts/release/github-release.sh

release=$(find_release)
if [[ -z "$release" ]]; then
  echo "No release exists for $TAG. $hint" >&2
  exit 1
fi

release_id=$(jq -er .id <<< "$release")
assets_endpoint="repos/$GH_REPO/releases/$release_id/assets?per_page=100"

checked=$(mktemp -d)
trap 'rm -rf "$checked"' EXIT

list_assets() {
  gh api --paginate --slurp "$assets_endpoint" | jq -c '[.[][]]'
}

# The fields that change when someone replaces an asset. A download changes
# download_count, so the comparison leaves it out.
asset_identity() {
  jq -cS '[.[] | {id, name, state, size, digest, updated_at}] | sort_by(.name)'
}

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

check_assets() {
  local listed present
  listed=$( (echo "$manifest"; awk '{print $2}' "$expected") | sort)
  present=$(jq -r '.[].name' <<< "$assets" | sort)
  if [[ "$listed" != "$present" ]]; then
    echo "The release for $TAG does not hold exactly the assets that $manifest lists. $hint" >&2
    diff <(echo "$listed") <(echo "$present") >&2 || true
    exit 1
  fi

  while read -r hash name; do
    if [[ $(asset_hash "$name") != "$hash" ]]; then
      echo "$name on the release for $TAG differs from $manifest. $hint" >&2
      exit 1
    fi
  done < <(sha256sum "$expected" | awk -v name="$manifest" '{print $1, name}'; cat "$expected")
}

assets=$(list_assets)
check_assets

if [[ $(jq -r .draft <<< "$release") == true ]]; then
  verified=$(asset_identity <<< "$assets")
  current=$(list_assets | asset_identity)
  if [[ "$current" != "$verified" ]]; then
    echo "The assets on the release for $TAG changed while this job checked them. $hint" >&2
    exit 1
  fi

  gh api --method PATCH "repos/$GH_REPO/releases/$release_id" -F draft=false --silent

  release=$(find_release)
  assets=$(list_assets)
  hint="The release for $TAG is public now. Follow \"An asset changed during publishing\" under Manual recovery in contributing/releasing.md."
  check_assets
fi

if [[ $(jq -r '.immutable // false' <<< "$release") != true ]]; then
  echo "::warning::The release for $TAG is not immutable, so anyone with write access can still replace its assets. Turn on release immutability in the repository settings."
fi
