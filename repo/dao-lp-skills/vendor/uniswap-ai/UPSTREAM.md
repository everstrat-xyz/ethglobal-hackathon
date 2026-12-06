# Vendored upstream

`vendor/uniswap-ai/` is Uniswap's own skill code, copied verbatim. Licence: MIT
(`LICENSE` here is the upstream file, unchanged).

| Field | Value |
|---|---|
| Repo | https://github.com/Uniswap/uniswap-ai |
| Commit | `989dbafd07009769826f8692fe09b2cb2f686a24` |
| Paths | `packages/plugins/uniswap-driver/skills/{liquidity-planner,swap-planner}` |
| Fetched | 2026-12-05 |

Rules:

- Never edit files under `vendor/`. Our changes live in `skills/`.
- `scripts/sync-upstream.sh` re-fetches the pinned commit and fails if `vendor/` drifted.
- Bumping the pin is its own commit: update this file, re-copy, re-run the script, and say
  in the message which upstream commits the bump brings in.
