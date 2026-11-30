#!/usr/bin/env bash
# Manual recovery takes the expected checksums from the draft-manifest artifact
# of the tag run, never from the draft release. Anyone with write access can
# replace a draft asset together with the draft's RELEASE_ASSET_SHA256SUMS, but
# not the artifact of a finished run. The script checks every file in <folder>
# against that artifact and then writes it to dist/RELEASE_ASSET_SHA256SUMS.
# If the artifact has expired or is missing, it stops and writes nothing.
set -euo pipefail

usage='Usage: TAG=v<version> GH_REPO=<owner>/<repo> GITHUB_SHA=<commit> bash scripts/release/fetch-draft-manifest.sh <run-id> <folder>'
if [[ $# -ne 2 || -z "${TAG:-}" || -z "${GH_REPO:-}" || -z "${GITHUB_SHA:-}" ]]; then
  echo "$usage" >&2
  exit 2
fi

run=$1
folder=$2
manifest=RELEASE_ASSET_SHA256SUMS
hint='See Manual recovery in contributing/releasing.md.'

if [[ ! -d "$folder" ]]; then
  echo "$folder is not a folder. $usage" >&2
  exit 2
fi

bash scripts/release/verify-tag.sh

# Only the release.yml run that the tag push started at this commit saved the
# manifest the draft job checked. Another branch can upload an artifact with
# the same name.
run_info=$(gh api "repos/$GH_REPO/actions/runs/$run")
if ! jq -e --arg tag "$TAG" --arg sha "$GITHUB_SHA" '
  .path == ".github/workflows/release.yml" and .event == "push" and
  .head_branch == $tag and .head_sha == $sha
' <<< "$run_info" > /dev/null; then
  echo "Run $run is not the release.yml run that the $TAG push started at $GITHUB_SHA." >&2
  exit 1
fi

artifacts=$(gh api "repos/$GH_REPO/actions/runs/$run/artifacts?name=draft-manifest&per_page=100")
live=$(jq '[.artifacts[] | select(.name == "draft-manifest" and (.expired | not))] | length' <<< "$artifacts")
if [[ "$live" -eq 0 ]]; then
  expired=$(jq -r 'first(.artifacts[] | select(.name == "draft-manifest") | .expires_at) // empty' <<< "$artifacts")
  if [[ -n "$expired" ]]; then
    echo "The draft-manifest artifact of run $run expired at $expired." >&2
  else
    echo "Run $run has no draft-manifest artifact." >&2
  fi

  echo "Recovery cannot check the draft without it, and the draft's own $manifest cannot vouch for the draft. $hint" >&2
  exit 1
fi

downloaded=$(mktemp -d)
trap 'rm -rf "$downloaded"' EXIT

gh run download "$run" --name draft-manifest --dir "$downloaded"
trusted=$downloaded/$manifest

if [[ -e "$folder/$manifest" ]] && ! cmp -s "$folder/$manifest" "$trusted"; then
  echo "$folder/$manifest differs from the draft-manifest artifact of run $run, so the draft was changed. $hint" >&2
  exit 1
fi

checked=0
while IFS= read -r -d '' file; do
  name=$(basename "$file")
  [[ "$name" != "$manifest" ]] || continue

  if [[ -L "$file" || ! -f "$file" ]]; then
    echo "$file is not a regular file. $hint" >&2
    exit 1
  fi

  hash=$(awk -v name="$name" '$2 == name {print $1}' "$trusted")
  if [[ -z "$hash" ]]; then
    echo "The draft-manifest artifact of run $run lists no $name. $hint" >&2
    exit 1
  fi

  if [[ $(sha256sum "$file" | awk '{print $1}') != "$hash" ]]; then
    echo "$name in $folder differs from the draft-manifest artifact of run $run. $hint" >&2
    exit 1
  fi

  checked=$((checked + 1))
done < <(find "$folder" -mindepth 1 -maxdepth 1 -print0)

if [[ "$checked" -eq 0 ]]; then
  echo "$folder holds no files to check. $hint" >&2
  exit 1
fi

mkdir -p dist
cp "$trusted" "dist/$manifest"
echo "Checked $checked files in $folder against the draft-manifest artifact of run $run. Wrote dist/$manifest."
