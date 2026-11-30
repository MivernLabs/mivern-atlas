#!/usr/bin/env bash
# Manual recovery takes the expected checksums from the draft-manifest artifact
# of the tag run, never from the draft release. Anyone with write access can
# replace a draft asset together with the draft's RELEASE_ASSET_SHA256SUMS, but
# not the artifact of a finished run. With --draft, the folder must hold every
# draft asset that the artifact lists plus the draft's manifest. With
# --tarballs, it must hold exactly the listed npm tarballs. The script checks
# each file against the artifact and then writes the artifact's manifest to
# dist/RELEASE_ASSET_SHA256SUMS. If the artifact has expired or is missing, it
# stops and writes nothing.
set -euo pipefail

usage='Usage: TAG=v<version> GH_REPO=<owner>/<repo> GITHUB_SHA=<commit> bash scripts/release/fetch-draft-manifest.sh <run-id> (--draft | --tarballs) <folder>'
if [[ $# -ne 3 || -z "${TAG:-}" || -z "${GH_REPO:-}" || -z "${GITHUB_SHA:-}" ]]; then
  echo "$usage" >&2
  exit 2
fi

run=$1
mode=$2
folder=$3
manifest=RELEASE_ASSET_SHA256SUMS
hint='See Manual recovery in contributing/releasing.md.'

if [[ "$mode" != --draft && "$mode" != --tarballs ]]; then
  echo "$usage" >&2
  exit 2
fi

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
    echo "Run $run has no draft-manifest artifact. GitHub removes an artifact some time after it expires, so it may have expired." >&2
  fi

  echo "Recovery cannot check the draft without it, and the draft's own $manifest cannot vouch for the draft. $hint" >&2
  exit 1
fi

downloaded=$(mktemp -d)
trap 'rm -rf "$downloaded"' EXIT

gh run download "$run" --name draft-manifest --dir "$downloaded"
trusted=$downloaded/$manifest

if [[ "$mode" == --draft ]]; then
  expected=$( (echo "$manifest"; awk '{print $2}' "$trusted") | sort)
else
  expected=$(awk '$2 ~ /[.]tgz$/ {print $2}' "$trusted" | sort)
fi

present=$(find "$folder" -mindepth 1 -maxdepth 1 -exec basename {} \; | sort)
if [[ "$present" != "$expected" ]]; then
  echo "$folder does not hold exactly the files that the draft-manifest artifact of run $run lists for $mode. $hint" >&2
  diff <(echo "$expected") <(echo "$present") >&2 || true
  exit 1
fi

if [[ "$mode" == --draft ]] && ! cmp -s "$folder/$manifest" "$trusted"; then
  echo "$folder/$manifest differs from the draft-manifest artifact of run $run, so the draft was changed. $hint" >&2
  exit 1
fi

checked=0
while read -r hash name; do
  [[ "$mode" == --draft || "$name" == *.tgz ]] || continue

  file=$folder/$name
  if [[ -L "$file" || ! -f "$file" ]]; then
    echo "$file is not a regular file. $hint" >&2
    exit 1
  fi

  actual=$(sha256sum "$file" | awk '{print $1}')
  if [[ "$actual" != "$hash" ]]; then
    echo "$name in $folder differs from the draft-manifest artifact of run $run. $hint" >&2
    exit 1
  fi

  checked=$((checked + 1))
done < "$trusted"

mkdir -p dist
cp "$trusted" "dist/$manifest"
echo "Checked $checked files in $folder against the draft-manifest artifact of run $run. Wrote dist/$manifest."
