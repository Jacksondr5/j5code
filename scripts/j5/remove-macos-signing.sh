#!/usr/bin/env bash
# Undoes prepare-macos-signing.sh: deletes every keychain the job added to the
# user's search list (electron-builder's and the CLI job's), restores the list,
# and removes the signing files. Written for macOS's bash 3.2.
set -euo pipefail

dir="${J5_SIGNING_DIR:-}"
if [[ -z "$dir" || ! -d "$dir" ]]; then
  exit 0
fi
trap 'rm -rf -- "$dir"' EXIT

if [[ ! -f "$dir/search-list" ]]; then
  exit 0
fi

unquote() { sed -e 's/^[[:space:]]*"//' -e 's/"$//'; }

before=()
while IFS= read -r keychain; do
  if [[ -n "$keychain" ]]; then before+=("$keychain"); fi
done <"$dir/search-list"

current="$(security list-keychains -d user | unquote)"
while IFS= read -r keychain; do
  added=true
  for kept in ${before[@]+"${before[@]}"}; do
    if [[ "$kept" == "$keychain" ]]; then added=false; fi
  done
  if [[ -n "$keychain" && "$added" == true ]]; then
    security delete-keychain "$keychain" 2>/dev/null || true
  fi
done <<<"$current"

security list-keychains -d user -s ${before[@]+"${before[@]}"}
