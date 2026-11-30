#!/usr/bin/env bash

# An empty result means the release is absent. An API failure stops the job.
find_release() {
  local releases
  releases=$(gh api --paginate --slurp "repos/$GH_REPO/releases?per_page=100" |
    jq -c --arg tag "$TAG" '[.[][] | select(.tag_name == $tag) | {id, draft, immutable, upload_url}]') || return 1

  if [[ $(jq length <<< "$releases") -gt 1 ]]; then
    echo "Multiple releases exist for $TAG. See Manual recovery in contributing/releasing.md." >&2
    return 1
  fi

  jq -c '.[]' <<< "$releases"
}
