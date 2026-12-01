#!/usr/bin/env bash
# Fails unless a macOS build is for Apple Silicon. The release jobs cross-build on
# Intel runners (#1246), where a host-arch default would quietly ship x64.
#
#   scripts/j5/check-macos-arm64.sh <dir> <main-executable>
#
# The main executable must be arm64 only; every other Mach-O file under <dir>
# must include arm64.
set -euo pipefail

dir="$1"
main="$2"

main_archs="$(lipo -archs "$main")"
echo "$main: $main_archs"
if [[ "$main_archs" != "arm64" ]]; then
  echo "::error::$main is '$main_archs', not arm64." >&2
  exit 1
fi

checked=0
missing=()
while IFS= read -r -d '' file; do
  [[ "$(file -b "$file")" == Mach-O* ]] || continue
  archs="$(lipo -archs "$file")"
  checked=$((checked + 1))
  [[ " $archs " == *" arm64 "* ]] || missing+=("$file: $archs")
done < <(find "$dir" -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' -o -name '*.so' \) -print0)

echo "Checked $checked Mach-O files under $dir."
if [[ "${#missing[@]}" -gt 0 ]]; then
  printf '::error::Mach-O file without arm64: %s\n' "${missing[@]}" >&2
  exit 1
fi
