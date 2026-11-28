#!/usr/bin/env bash
set -euo pipefail

prepared=dist/release
saved=dist/draft
manifest=RELEASE_ASSET_SHA256SUMS
repo="repos/$GH_REPO"

bash scripts/release/verify-tag.sh
(cd "$prepared" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
if [[ $(cat "$prepared/BUILD_COMMIT") != "$GITHUB_SHA" ]]; then
  echo "The prepared assets for $TAG came from a different commit." >&2
  exit 1
fi

# An empty REST result means the release is absent. An API failure stops the job.
find_release() {
  gh api --paginate "$repo/releases?per_page=100" \
    --jq ".[] | select(.tag_name == \"$TAG\") | {id, draft}"
}

release=$(find_release)
if [[ -z "$release" ]]; then
  gh release create "$TAG" --verify-tag --draft --target "$GITHUB_SHA" \
    --notes-file dist/release-notes.md
  release=$(find_release)
fi

release_id=$(jq -er .id <<< "$release")
assets=$(gh api --paginate --slurp "$repo/releases/$release_id/assets?per_page=100")
mkdir -p "$saved"

asset_metadata() {
  jq -c --arg name "$1" '.[][] | select(.name == $name)' <<< "$assets"
}

matches_prepared() {
  local asset=$1 metadata=$2 expected_hash=$3 digest id
  [[ -n "$metadata" ]] || return 1
  [[ $(jq -r .state <<< "$metadata") == uploaded ]] || return 1
  [[ $(jq -r .size <<< "$metadata") -eq $(wc -c < "$prepared/$asset") ]] || return 1

  digest=$(jq -r '.digest // empty' <<< "$metadata")
  if [[ -z "$digest" ]]; then
    id=$(jq -er .id <<< "$metadata") || exit 1
    gh api -H 'Accept: application/octet-stream' "$repo/releases/assets/$id" \
      > "$saved/$asset" || exit 1
    digest="sha256:$(sha256sum "$saved/$asset" | awk '{print $1}')"
  fi

  [[ "$digest" == "sha256:$expected_hash" ]]
}

upload_asset() {
  local asset=$1 metadata=$2 id
  if [[ $(jq -r .draft <<< "$release") != true ]]; then
    echo "The published release for $TAG needs a different $asset. Inspect it before retrying." >&2
    exit 1
  fi

  if [[ -n "$metadata" ]]; then
    id=$(jq -er .id <<< "$metadata")
    gh api --method DELETE "$repo/releases/assets/$id"
  fi

  gh release upload "$TAG" "$prepared/$asset"
}

metadata=$(asset_metadata "$manifest")
manifest_hash=$(sha256sum "$prepared/$manifest" | awk '{print $1}')
if ! matches_prepared "$manifest" "$metadata" "$manifest_hash"; then
  # The uploaded manifest fixes the release bytes once other assets exist.
  if jq -e --arg name "$manifest" 'any(.[][]; .name != $name)' <<< "$assets" > /dev/null; then
    echo "The release has assets without a matching $manifest. Recover using the original prepared assets." >&2
    exit 1
  fi

  upload_asset "$manifest" "$metadata"
fi

download=(--pattern "$manifest")
while read -r hash asset; do
  metadata=$(asset_metadata "$asset")
  if ! matches_prepared "$asset" "$metadata" "$hash"; then
    upload_asset "$asset" "$metadata"
  fi

  download+=(--pattern "$asset")
done < "$prepared/$manifest"

gh release download "$TAG" "${download[@]}" --dir "$saved" --clobber
cmp "$prepared/$manifest" "$saved/$manifest"
(cd "$saved" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
