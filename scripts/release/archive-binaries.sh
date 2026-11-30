#!/usr/bin/env bash
set -euo pipefail

cd "$1"
while IFS=' ' read -r digest binary; do
  [[ -n "$digest" && "$binary" == atlas-* ]]
  tar -czf "$binary.tar.gz" -- "$binary" LICENSE THIRD-PARTY-NOTICES.txt
done < SHA256SUMS
