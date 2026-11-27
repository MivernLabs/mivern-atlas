#!/usr/bin/env bash
set -euo pipefail

prepared=dist/release
saved=dist/draft
manifest=RELEASE_ASSET_SHA256SUMS

bash scripts/release/verify-tag.sh
mkdir -p "$saved"

# List releases through REST so a successful empty lookup is distinct from an API failure.
release_id=$(gh api --paginate "repos/$GH_REPO/releases?per_page=100"   --jq ".[] | select(.tag_name == \"$TAG\") | .id")
if [[ -z "$release_id" ]]; then
  gh release create "$TAG" --verify-tag --draft --target "$GITHUB_SHA"     --notes-file dist/release-notes.md
fi

assets=$(gh release view "$TAG" --json assets --jq '.assets[].name')
if [[ -n "$assets" ]]; then
  gh release download "$TAG" --pattern '*' --dir "$saved"
fi

if [[ ! -f "$saved/$manifest" ]]; then
  if [[ -n "$assets" ]]; then
    echo "The release has assets without $manifest. Inspect the draft before retrying." >&2
    exit 1
  fi

  gh release upload "$TAG" "$prepared/$manifest"
  cp "$prepared/$manifest" "$saved/$manifest"
fi

mapfile -t expected < <(awk '{print $2}' "$prepared/$manifest")
diff <(printf '%s\n' "${expected[@]}") <(awk '{print $2}' "$saved/$manifest")

for asset in "${expected[@]}"; do
  if [[ -f "$saved/$asset" ]]; then
    continue
  fi

  # Resume an incomplete upload only with the original bytes.
  (cd "$prepared" && awk -v asset="$asset" '$2 == asset' "../draft/$manifest" | sha256sum --check --strict)
  gh release upload "$TAG" "$prepared/$asset"
  cp "$prepared/$asset" "$saved/$asset"
done

(cd "$saved" && sha256sum --check --strict "$manifest" && sha256sum --check --strict SHA256SUMS)
if [[ $(cat "$saved/BUILD_COMMIT") != "$GITHUB_SHA" ]]; then
  echo "The release assets for $TAG came from a different commit." >&2
  exit 1
fi
