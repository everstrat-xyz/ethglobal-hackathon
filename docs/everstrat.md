# Everstrat, and where Everhomie fits

Everhomie is not a new protocol. It is the next iteration of the agent that already works for **[Everstrat](https://everstrat.xyz)**, a live protocol on Ethereum mainnet.

**Links:** [website](https://everstrat.xyz) · [app](https://app.everstrat.xyz) · [docs](https://docs.everstrat.xyz) · [governance record](https://github.com/everstrat-xyz/governance) · [contracts](https://github.com/everstrat-xyz/contracts) · [GitHub org](https://github.com/everstrat-xyz) This page says what Everstrat is, how it is governed today, which Uniswap strategies it runs, and what Everhomie changes.

Sources: the public [`everstrat-xyz/governance`](https://github.com/everstrat-xyz/governance) and [`everstrat-xyz/contracts`](https://github.com/everstrat-xyz/contracts) repositories, the [Everstrat docs](https://docs.everstrat.xyz), and the team's own statements. Where a fact can go stale (the strategy set, the Safe owners), the governance repository is the authority, not this page.

## What Everstrat is

[Everstrat](https://everstrat.xyz) is an ETH-denominated DeFi protocol on **Ethereum mainnet**, live since about mid-2026. Users deposit native ETH into the treasury through a bonding-curve AMM and receive the **EVE** token; they exit by burning EVE for ETH, with exits settled in queued batches. The treasury's ETH is deployed across a small set of **Uniswap v3 liquidity strategies**, and NAV is measured in ETH.

The protocol is deliberately **fail-closed**: a stale oracle, a reverting strategy NAV, an uncalm Uniswap pool or a pause freezes pricing or operations instead of settling at an untrusted price.

## How Everstrat is governed today

| Piece | Holder | What it can do |
|---|---|---|
| Admin timelock (48 h) | `TimelockController` | Holds `ADMIN_ROLE`: all configuration, the strategy set, upgrades, unpause. |
| DAO Safe (3-of-5) | five owners | `PROPOSER` and `CANCELLER` on the timelock. It can **only queue** a call, never call the protocol. |
| Executor | anyone | Executes once the 48 h delay has passed. |
| Security Safe | separate multisig | `SECURITY_ROLE`: instant `pause()` and emergency unwind. Cannot unpause, configure or upgrade. |
| The agent | no owner key | A registered **proposer delegate** on the DAO Safe: it can queue a proposal for the owners. It cannot confirm or execute. |

Every privileged change is published with its calldata and a way to verify it in `everstrat-xyz/governance`, and multi-step changes ship as one atomic batch. The house rule is: **the model can choose, it can never steal.** The agent picks inside limits written in contracts; humans sign every change to those limits.

## The Uniswap strategies

The ETH book is run through `StrategyManager` as a weighted set of Uniswap v3 liquidity strategies (the "UniCL" strategies). The governance repository records these pools:

| Strategy | Pool |
|---|---|
| UniCL USDC/WETH | Uniswap v3, 0.3% fee tier |
| UniCL USDC/WETH | Uniswap v3, 0.01% fee tier |
| UniCL WETH/USDT | Uniswap v3, 0.3% fee tier |
| UniCL UNI/WETH | Uniswap v3, 0.3% fee tier. A proposal to drain and remove it (021) was drafted in October; check the repository for its outcome. |

Each strategy has deposit and withdrawal weights (1–100, summing to 100 across live strategies). Running the book means choosing ranges, rebalancing, adding or retiring strategies and changing weights. Today that is manual work: the agent drafts and the humans check, simulate and sign.

## What Everhomie changes

The agent used to queue proposals into the Safe, off-chain, for owners to read as raw calldata. Everhomie keeps the same principles and moves the limits on-chain:

1. **Proposals are compiled and pre-checked.** The `dao-liquidity-planner` skill turns a plain-language request into a strict intent, compiles it to calldata and validates it against the live on-chain limits before anyone signs. Humans see a diff of numbers read from chain.
2. **The agent has a seat, not a key.** `AgentSeat` is the only address allowed to create agent proposals, bound to an ERC-8004 identity and an ENS name, and every proposal also needs an ML-DSA-44 post-quantum signature.
3. **The limits are enforced at execution.** `EnvelopeCondition` checks pool, recipient, range width, TWAP centre, a spot-manipulation guard and a budget when the proposal runs, so a bad proposal fails closed even if someone approves it.
4. **Humans keep every change to the limits.** The envelope, the keys and the name change only through the human pipeline (Multisig approval, then a timelock).
5. **Verifiable by anyone.** `everfleet verify` and `audit-permissions` recompute the whole chain of trust from the ENS name.

So Everhomie is meant to help with exactly the work above: drafting and checking LP positions across the Uniswap v3 strategies, and preparing strategy changes (add, remove) as proposals a human can review in seconds.

## How the flow maps to Everstrat's principles

| Everstrat principle (mainnet today) | Everhomie (Sepolia demo) | Status |
|---|---|---|
| Agent holds no owner key | The agent has no owner key; its only grant is creating proposals through `AgentSeat` | Same |
| DAO can only propose; a timelock executes | Human pipeline is Multisig approval, then a timelock; the agent pipeline has a veto window, then anyone executes | Same shape; demo timings are 10 min, not 48 h |
| Humans sign every change to the limits | Only the human pipeline can change the envelope, keys and name | Same |
| Instant pause by a security role that cannot unpause | Any guardian, or the agent itself, can pause instantly | **Different:** guardians can also **unpause** immediately; Everstrat requires the timelock for that |
| Every proposal is confirmed by 3 of 5 owners, then waits 48 h | Agent proposals inside the envelope execute after a short **veto window** unless a guardian vetoes; no approval is required | **Different:** optimistic, not approve-first |
| Everything verifiable on-chain | `verify`, `audit-permissions`, evidence in `docs/evidence/` | Same |
| One atomic batch per change | The skill compiles one batch per intent | Same |

The two "Different" rows are deliberate design choices for the agent's *routine* moves, not drift, but they are the places to review before this goes near mainnet. For mainnet we recommend a 24 h veto window and the 48 h timelock for the human pipeline (see `design.md` §2.5).

## What is not done

- **Mainnet is untouched.** Everhomie runs on Sepolia with a demo DAO. Moving Everstrat's governance to Aragon (`Migrate.s.sol`) is not built, and the live mainnet governance (Safe and timelock) is unchanged.
- **The Everstrat strategy contracts are not on Sepolia.** The demo mints Uniswap v3 positions directly through the position manager. The skill compiles `StrategyManager` changes (`addStrategy`, `removeStrategy`, `forceRemoveStrategy`) and validates them against the manager's state, but the envelope does not cover them, so they run on the human pipeline only.
- **Retiring a strategy is not yet safe to automate.** Everstrat's own runbook retires a strategy as one atomic batch: drain it (twice), pause it, force-remove it, then re-set the weights of the survivors. The skill compiles the single `removeStrategy` and `forceRemoveStrategy` calls and flags a weight-sum problem in the diff, but it does not compile the full drain, pause and renormalise batch. Until it does, strategy retirement should stay a human-assembled proposal.
- **Rebalances, fee collection and closes** are not compiled into proposals yet; the skill opens positions.
