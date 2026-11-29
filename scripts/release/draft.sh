#!/usr/bin/env bash
set -euo pipefail

prepared=dist/release
saved=dist/draft

# The release workflow downloads the assets an earlier attempt of this run
# saved on its draft. Signing timestamps the macOS binaries, so Re-run all jobs
# prepares new bytes, and the draft keeps the bytes it was made from.
if [[ -d dist/saved-draft ]]; then
  prepared=dist/saved-draft
fi
manifest=RELEASE_ASSET_SHA256SUMS
repo="repos/$GH_REPO"

source scripts/release/github-release.sh

bash scripts/release/verify-tag.sh
(cd "$prepared" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
if [[ $(cat "$prepared/BUILD_COMMIT") != "$GITHUB_SHA" ]]; then
  echo "The prepared assets for $TAG came from a different commit." >&2
  exit 1
fi

release=$(find_release)
if [[ -z "$release" ]]; then
  gh release create "$TAG" --verify-tag --draft --target "$GITHUB_SHA" \
    --notes-file dist/release-notes.md
  release=$(find_release)

  for ((attempt = 0; attempt < 4; attempt++)); do
    [[ -z "$release" ]] || break
    sleep 1
    release=$(find_release)
  done

  if [[ -z "$release" ]]; then
    echo "GitHub still does not list the release for $TAG after creation. Re-run failed jobs." >&2
    exit 1
  fi
fi

release_id=$(jq -er .id <<< "$release")
assets_endpoint="$repo/releases/$release_id/assets?per_page=100"
assets=$(gh api --paginate --slurp "$assets_endpoint")
mkdir -p "$saved"

listed=$(awk '{print $2}' "$prepared/$manifest" | jq -Rn --arg manifest "$manifest" '[$manifest, inputs]')

check_unlisted_assets() {
  local unlisted
  unlisted=$(jq -r --argjson listed "$listed" '
    first(.[][] | .name as $name | select($listed | index($name) | not) | .name)
  ' <<< "$assets")

  if [[ -n "$unlisted" ]]; then
    echo "The release for $TAG contains unlisted asset $unlisted. See Manual recovery in contributing/releasing.md." >&2
    exit 1
  fi
}

asset_metadata() {
  jq -c --arg name "$1" '.[][] | select(.name == $name)' <<< "$assets"
}

download_asset() {
  local asset=$1 id=$2
  gh api -H 'Accept: application/octet-stream' "$repo/releases/assets/$id" > "$saved/$asset"
}

matches_prepared() {
  local asset=$1 metadata=$2 expected_hash=$3 digest id
  [[ -n "$metadata" ]] || return 1
  [[ $(jq -r .state <<< "$metadata") == uploaded ]] || return 1
  [[ $(jq -r .size <<< "$metadata") -eq $(wc -c < "$prepared/$asset") ]] || return 1

  digest=$(jq -r '.digest // empty' <<< "$metadata")
  if [[ -z "$digest" ]]; then
    id=$(jq -er .id <<< "$metadata") || exit 1
    download_asset "$asset" "$id" || exit 1
    digest="sha256:$(sha256sum "$saved/$asset" | awk '{print $1}')"
  fi

  [[ "$digest" == "sha256:$expected_hash" ]]
}

upload_asset() {
  local asset=$1 metadata=$2 id upload_url encoded_name
  if [[ $(jq -r .draft <<< "$release") != true ]]; then
    echo "The published release for $TAG needs a different $asset. Inspect it before retrying." >&2
    exit 1
  fi

  if [[ -n "$metadata" ]]; then
    id=$(jq -er .id <<< "$metadata")
    gh api --method DELETE "$repo/releases/assets/$id"
  fi

  upload_url=$(jq -er '.upload_url | split("{")[0]' <<< "$release")
  encoded_name=$(jq -rn --arg name "$asset" '$name | @uri')
  gh api --method POST "$upload_url?name=$encoded_name" \
    -H 'Content-Type: application/octet-stream' --input "$prepared/$asset" --silent
}

check_unlisted_assets

metadata=$(asset_metadata "$manifest")
manifest_hash=$(sha256sum "$prepared/$manifest" | awk '{print $1}')
if ! matches_prepared "$manifest" "$metadata" "$manifest_hash"; then
  # The uploaded manifest fixes the release bytes once other assets exist.
  if jq -e --arg name "$manifest" 'any(.[][]; .name != $name)' <<< "$assets" > /dev/null; then
    echo "The release for $TAG has other assets and its $manifest does not match. See Manual recovery in contributing/releasing.md." >&2
    exit 1
  fi

  upload_asset "$manifest" "$metadata"
fi

download=("$manifest")
while read -r hash asset; do
  metadata=$(asset_metadata "$asset")
  if ! matches_prepared "$asset" "$metadata" "$hash"; then
    upload_asset "$asset" "$metadata"
  fi

  download+=("$asset")
done < "$prepared/$manifest"

assets=$(gh api --paginate --slurp "$assets_endpoint")
check_unlisted_assets

for asset in "${download[@]}"; do
  metadata=$(asset_metadata "$asset")
  if [[ -z "$metadata" || $(jq -r .state <<< "$metadata") != uploaded ]]; then
    echo "The release for $TAG is missing uploaded asset $asset. Re-run failed jobs." >&2
    exit 1
  fi

  id=$(jq -er .id <<< "$metadata")
  download_asset "$asset" "$id"
done

cmp "$prepared/$manifest" "$saved/$manifest"
(cd "$saved" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
