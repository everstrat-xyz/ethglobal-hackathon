# dao-liquidity-skill

Uniswap's liquidity-planning skill, rewired so an AI agent hands a DAO a **proposal** instead of a
deep link — and extended to the protocol's own `StrategyManager`, so adding or removing a strategy
is a compiled, pre-flighted proposal too.

Built for the AgentSeat seat: the agent fills a strict intent, the intent compiles to
`NonfungiblePositionManager` calldata inside an `ExecMeter` batch, and the DAO's on-chain
`EnvelopeCondition` decides at execution whether it may run. The human sees a diff of numbers read
from chain, never a calldata blob.

## Why not just use the upstream skill

Upstream's Step 8 produces `app.uniswap.org/positions/create?…`. That is correct for a person with a
wallet and wrong for an agent: the link is not signed, not bounded, and cannot be vetoed. Steps 1–7
already do the hard work (pool, TWAP context, liquidity, metrics, range, fee) and are kept verbatim.

## Layout

```
vendor/uniswap-ai/          upstream, verbatim, pinned (see vendor/uniswap-ai/UPSTREAM.md)
skills/dao-liquidity-planner/
  SKILL.md                  the skill: Steps 1–7 kept, 8–9 replaced
  references/…schema.json   ProposalIntent v1
  scripts/compile.mjs       intent → actions + execute calldata (byte-identical to solc)
  scripts/validate.mjs      V1–V6, E_* codes, eth_call against the real condition
  test/                     21 tests
scripts/sync-upstream.sh    re-fetch the pin, fail on drift
dao.example.json            the config the skill reads
```

## Use

```
cp examples/dao.sepolia.json dao.json     # or copy dao.example.json and fill from your deployment
node skills/dao-liquidity-planner/scripts/compile.mjs intent.json dao.json out.json
node skills/dao-liquidity-planner/scripts/validate.mjs intent.json dao.json --rpc $RPC
```

`examples/` carries the live Sepolia pair: `intent-valid.json` passes every gate against the
deployed `EnvelopeCondition`, `intent-evil-recipient.json` stops at `E_RECIPIENT`.

```
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-valid.json examples/dao.sepolia.json --rpc $RPC            # exit 0
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-evil-recipient.json examples/dao.sepolia.json --rpc $RPC   # exit 1, E_RECIPIENT
```

`validate.mjs` exits non-zero on any `E_*`. V3 asks `EnvelopeCondition.isGranted` directly, so a
green run means the chain agrees right now — not that it will at execution.

## Tests

```
node --test skills/dao-liquidity-planner/test/
```

## Boundaries

- The envelope is the authority, not this repo. `E_*` codes are pre-filters.
- `mint` compiles under the agent envelope; `addStrategy`, `removeStrategy` and `forceRemoveStrategy`
  compile for the human pipeline (the envelope does not allowlist StrategyManager yet).
- `increaseLiquidity`, `decreaseLiquidity`, `collect` and `burn` are separate intents in later
  versions.
- v3 only. The envelope rejects v4 today.
- Unaudited: this is a submission, not a shipped dependency.

MIT, except `vendor/uniswap-ai/` which is Uniswap's MIT code — see `NOTICE`.
