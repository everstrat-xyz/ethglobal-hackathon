# Uniswap developer feedback

Our experience building Everhomie on Uniswap's AI skills during ETHGlobal Agentic Markets. Everhomie extends `liquidity-planner` so an agent hands a DAO a proposal instead of a link (see [`skill/`](skill)).

Each entry was reproduced before it was written up: against `Uniswap/uniswap-ai` at [`989dbaf`](https://github.com/Uniswap/uniswap-ai/tree/989dbafd07009769826f8692fe09b2cb2f686a24), the commit we vendored in [`skill/vendor/uniswap-ai/`](skill/vendor/uniswap-ai/UPSTREAM.md), and against the live docs and APIs on 2026-12-06.

Entry format: **What we tried**, **What happened**, **What we expected**, **How to reproduce**, **Workaround**, **Suggestion**.

| # | Area | Summary | Impact for us |
|---|---|---|---|
| 1 | `liquidity-planner` output | The only output is an app deep link for a person with a wallet, then a browser open. A DAO, a contract or an agent in a headless VM cannot use it | We replaced Steps 8 and 9 |
| 2 | `liquidity-planner` data | Pool discovery and metrics use DexScreener and DefiLlama only, which return nothing for Sepolia | We read the demo pool on chain by hand |
| 3 | Skills docs | The skills page lists 11 skills; the repo has 18, including `lp-integration` | Slowed choosing which skill to extend |
| 4 | uniswap-ai README | Names a skill `uniswap-v4-hooks` that does not exist | Minor |

## What worked well

- Steps 1 to 7 of `liquidity-planner` (intent, tokens, pool, liquidity, metrics, range, fee tier) are cleanly separated from the output steps. We vendored the file verbatim and replaced only Steps 8 and 9, so our copy stays diff-checkable against upstream ([`sync-upstream.sh`](skill/scripts/sync-upstream.sh) fails on drift).
- The MIT licence and the plain-Markdown skill format made vendoring and attribution simple ([`skill/NOTICE`](skill/NOTICE)).

## 1. `liquidity-planner` can only hand a position to a person

**What we tried.** Use `liquidity-planner` inside an agent that proposes Uniswap v3 positions to an Aragon OSx DAO. The DAO executes the position, not a wallet holder, and the agent runs in a VM with no display.

**What happened.** The skill's only output is an `app.uniswap.org/positions/create` deep link ([SKILL.md L14](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L14), [Step 8, L304](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L304)). The range travels as price strings (`minPrice`, `maxPrice`) in `priceRangeState`, not as ticks. Step 9 then opens a browser with `open` or `xdg-open` ([L432 to L436](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L432-L436)), and both are in the skill's allowed tools ([L4](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L4)). A contract caller cannot use a link, a headless agent has no browser, and the link carries no recipient or deadline that a policy could check before execution.

**What we expected.** An output that a contract or a policy can check: pool, `tickLower` and `tickUpper` aligned to the tick spacing, amounts and minimums, recipient and deadline. Ideally also the `NonfungiblePositionManager.mint` calldata.

**How to reproduce.** Run the skill for any v3 position and read Steps 8 and 9 of the file linked above: the result is a URL and a browser command, with no structured position.

**Workaround.** We kept Steps 1 to 7 verbatim and replaced Step 8 with a strict `ProposalIntent v1` that compiles to `NonfungiblePositionManager.mint` calldata inside a DAO proposal, then checks it against the live on-chain condition before anything is signed ([`dao-liquidity-planner` SKILL.md, Step 8b](skill/skills/dao-liquidity-planner/SKILL.md)).

**Suggestion.** Add a structured output mode beside the deep link: a JSON position spec with ticks, amounts, recipient and deadline, or the mint calldata. Let the recipient be a contract, and skip the browser step when no display is available.

## 2. Pool discovery and metrics do not work on a testnet

**What we tried.** Plan the demo position on Sepolia, where our DAO and its on-chain limits are deployed.

**What happened.** Step 3 (pool discovery, [L121 to L140](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L121-L140)) and Step 5 (metrics, [L174 to L209](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/skills/liquidity-planner/SKILL.md#L174-L209)) query only DexScreener and DefiLlama. The skill's network list has no testnet, [`references/chains.md`](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/packages/plugins/uniswap-driver/references/chains.md) covers 12 mainnets and no testnet, and DexScreener returns an empty list for Sepolia WETH. The Uniswap API itself supports Sepolia testnets, so the skill is the narrower piece.

**What we expected.** A way to plan on Sepolia, since that is where hackathon and integration work happens first.

**How to reproduce.**

```sh
curl -s "https://api.dexscreener.com/token-pairs/v1/sepolia/0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14"   # []
curl -s "https://api.dexscreener.com/token-pairs/v1/ethereum/0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" | head -c 120   # Uniswap pools
```

**Workaround.** We read the pool on chain: `factory.getPool(USDC, WETH, 500)`, `slot0`, the observation cardinality and `observe` for the TWAP ([`docs/evidence/g2-g3.json`](docs/evidence/g2-g3.json)).

**Suggestion.** Fall back to on-chain reads when the indexers do not cover a chain. `cast` is already in the skill's allowed tools, and `getPool`, `slot0` and `observe` cover discovery, price and TWAP. Add Sepolia to `chains.md`.

## 3. The skills page lists 11 skills; the repo has 18

**What we tried.** Pick which Uniswap skill to extend for LP planning.

**What happened.** [Uniswap Skills](https://developers.uniswap.org/docs/uniswap-ai/skills) (read 2026-12-06) lists 11 skills. `Uniswap/uniswap-ai` at `989dbaf` has 18 `SKILL.md` files in 7 plugins. Missing from the page: `lp-integration`, `v4-sdk-integration`, `pay-with-app`, `v4-hook-generator`, and the three `uniswap-permissioned-pools` skills (`permissioned-pools-configurator`, `permissioned-pools-deployer`, `permissioned-pools-issuer`).

**What we expected.** The page to list what `npx skills add Uniswap/uniswap-ai` installs.

**How to reproduce.**

```sh
gh api "repos/Uniswap/uniswap-ai/git/trees/989dbafd07009769826f8692fe09b2cb2f686a24?recursive=1" --jq '.tree[].path' \
  | grep -E '^packages/plugins/[^/]+/skills/[^/]+/SKILL.md$'
```

**Suggestion.** Generate the page's table from the plugin manifests, or add the seven missing rows.

## 4. uniswap-ai README names a skill that does not exist

**What happened.** The README's skills table ([line 30](https://github.com/Uniswap/uniswap-ai/blob/989dbafd07009769826f8692fe09b2cb2f686a24/README.md#L30) at `989dbaf`) lists `uniswap-v4-hooks` under the `uniswap-hooks` plugin. That plugin's skills are `v4-hook-generator` and `v4-security-foundations`.

**Suggestion.** Rename the row, or list both skills.
