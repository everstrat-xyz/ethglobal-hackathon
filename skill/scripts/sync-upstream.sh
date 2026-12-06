#!/usr/bin/env bash
# Verify vendor/ still matches the pinned upstream commit, or print the diff that drifted.
# Usage: scripts/sync-upstream.sh [--apply]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIN="$(sed -n 's/^| Commit | `\([0-9a-f]\{40\}\)` |$/\1/p' "$ROOT/vendor/uniswap-ai/UPSTREAM.md")"
[ -n "$PIN" ] || { echo "no commit pin in UPSTREAM.md" >&2; exit 2; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git clone -q --filter=blob:none --no-checkout https://github.com/Uniswap/uniswap-ai "$TMP/uai"
git -C "$TMP/uai" checkout -q "$PIN" -- \
  packages/plugins/uniswap-driver/skills/liquidity-planner \
  packages/plugins/uniswap-driver/skills/swap-planner \
  LICENSE

copy_dir() {
  if command -v rsync >/dev/null; then
    rsync -a --delete "$1/" "$2/"
  else
    rm -rf "$2" && mkdir -p "$2" && cp -a "$1/." "$2/"
  fi
}

for s in liquidity-planner swap-planner; do
  copy_dir "$TMP/uai/packages/plugins/uniswap-driver/skills/$s" "$ROOT/vendor/uniswap-ai/$s"
done
cp "$TMP/uai/LICENSE" "$ROOT/vendor/uniswap-ai/LICENSE"

if git -C "$ROOT" diff --quiet -- vendor/; then
  echo "vendor/ matches $PIN"
else
  echo "vendor/ drifted from $PIN — commit the diff, or revert it with git checkout -- vendor/" >&2
  git -C "$ROOT" diff --stat -- vendor/ >&2
  [ "${1:-}" = "--apply" ] || exit 1
fi
