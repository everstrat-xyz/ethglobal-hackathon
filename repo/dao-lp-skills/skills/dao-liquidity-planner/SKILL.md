---
name: dao-liquidity-planner
description: Use when a DAO wants an AI agent to prepare a Uniswap v3 liquidity position as an Aragon proposal instead of a deep link. Keeps Steps 1-7 of Uniswap's liquidity-planner, replaces Step 8 with validated calldata and a human diff, and refuses anything outside the DAO's on-chain envelope.
license: MIT
metadata:
  author: everstrat
  version: '0.1.0'
  upstream: uniswap-ai/liquidity-planner@989dbafd07009769826f8692fe09b2cb2f686a24
---

# DAO liquidity planner

Fork of Uniswap's `liquidity-planner` for a DAO that executes through an Aragon SPP and gates
execution with an on-chain envelope condition.

Steps 1–7 (pool choice, TWAP context, liquidity, metrics, range, fee tier) are unchanged: read
`vendor/uniswap-ai/liquidity-planner/SKILL.md` and follow it, but skip its deep-link output stage.
A position is not minted by whoever clicked; it is proposed, vetoable, and executed later by
anyone, against limits the model cannot change.

## Preconditions

1. `dao.json` exists next to the workspace: `chainId`, `dao`, `spp`, `envelope`, `meter`, `npm`,
   `weth`, `factory`. All addresses come from this file or from chain reads, never from the model.
2. The envelope's allowed pool and width rule are readable: `EnvelopeCondition.rules(pool)`.
   If the proposed pool has no rule, stop and say so — the execute would fail.

## Step 0: read the envelope before choosing anything

```
node scripts/validate.mjs <draft> dao.json --rpc $RPC   # after compiling, see Step 8
```

Report the live limits first (allowed pool, `minWidth`/`maxWidth`, `maxCenterDev`, `maxAmountWeth`,
meter budget and cooldown). Then pick a range that fits them. A proposal that violates them is not
"risky", it is dead: `EnvelopeCondition` re-checks at execution and returns false.

## Step 1–7: unchanged

Follow the vendored skill. Differences that matter here:

- The WETH leg is fixed by the envelope, not by user preference.
- `deadline` is the proposal's execution window; use `now + agentSPP.maxAdvance`, capped by the
  intent rule `deadline ≥ now + vetoWindow + 600s`.
- `notionalWeth` is the WETH-side amount and must equal it exactly. The meter budgets it.

## Step 8a: strategy changes (add / remove) — human pipeline

The same skill also compiles `StrategyManager` changes. These are **not** envelope-gated: the
agent envelope allowlists NPM selectors only, so a strategy intent runs on the human pipeline
(Multisig 2-of-3 → timelock), with no `ExecMeter` action.

| kind | call | preconditions the validator reads |
|---|---|---|
| `strategy-add` | `addStrategy(address,uint8,uint8)` | not already registered; manager not paused (`addStrategy` is `whenNotPaused`) |
| `strategy-remove` | `removeStrategy(address)` | registered **and** `navInETH() <= 10 wei` — the strategy must be drained |
| `strategy-force-remove` | `forceRemoveStrategy(address)` | registered; no residue check, for the pause-and-drain path |

Weights are `depositWeight` / `withdrawalWeight` 1..100; the set should sum to 100 across live
strategies, which the validator cannot see without per-strategy getters — state the resulting sum
in the diff. A plain `removeStrategy` on a funded strategy reverts, which is why `E_NAV_RESIDUE`
says "drain first, or use `forceRemoveStrategy`" rather than just failing.

## Step 8b: compile to a proposal, not a URL

Fill `ProposalIntent v1` (`references/proposal-intent-v1.schema.json`) and compile:

```
node scripts/compile.mjs intent.json dao.json out.json
```

Output: an ordered action list — `ExecMeter.consume` first (mandatory action[0]), an optional WETH
`approve`, then `NonfungiblePositionManager.mint` — plus the exact `execute` calldata the envelope
decodes. No free-form addresses, no multicall wrapper.

## Step 9: validate, then show the human a diff

```
node scripts/validate.mjs intent.json dao.json --rpc $RPC
```

Codes: `E_SCHEMA`, `E_KIND`, `E_CHAIN`, `E_RECIPIENT`, `E_POOL`, `E_TICKS`, `E_EXPIRED`,
`E_NOTIONAL`, `E_ENVELOPE` for mints; `E_WEIGHTS`, `E_STRATEGY`, `E_PAUSED`, `E_NAV_RESIDUE`,
`E_MANAGER`, `E_RPC` for strategy changes. For a mint, V3 is the real question: it `eth_call`s
`EnvelopeCondition.isGranted(dao, spp, EXECUTE, calldata)`. Strategy checks read the manager
directly and need `--rpc`. Everything else is a pre-filter — the chain decides.

Then render `diff.md` from `out.json` plus chain reads: pool, fee, range against the current tick
and TWAP, both amounts, the declared notional, the deadline in UTC, and the estimated fee APY at
current volume. Every number comes from a read, none are typed by the model.

Hand off: write `intent.json`, `out.json`, `diff.md` and the one-line summary. Do not sign, do not
post, do not open a browser. The seat's `propose` takes the actions; the guardian window follows.

## What is false to claim

- "The agent can mint anything." It can only propose; the envelope bounds what executes.
- "Validated" means "simulated": V3 is one `eth_call` against current state, not a guarantee. TWAP
  and spot move between validation and execution.
- Strategy intents are human-pipeline only; nothing bounds them but the DAO vote. Saying an agent may add a strategy "inside the envelope" is wrong today.
- Step 8 does not produce a Uniswap deep link. If a human wants to inspect it in the app, build the
  link from the vendored skill's Step 8 as a read-only convenience, and say it is not the proposal.

## Files

- `references/proposal-intent-v1.schema.json` — the intent shape.
- `scripts/compile.mjs` — intent → actions + `execute` calldata (ABI encoding golden-tested).
- `scripts/validate.mjs` — V1–V6, `E_*` codes, exit 1 on any failure.
- `test/` — 20 unit tests, `node --test test/`.
