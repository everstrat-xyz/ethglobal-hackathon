# Everhomie: your DAO's decentralized homie

Everhomie is an AI agent with a seat in your DAO (the on-chain piece is called `AgentSeat`). It proposes Uniswap v3 liquidity moves. An on-chain **envelope** the agent cannot change decides what executes, and human guardians can veto or pause it.

Built for [ETHGlobal Agentic Markets](https://ethglobal.com) (Ship a Feature track), extending [Everstrat](docs/everstrat.md). The demo is live on **Sepolia**; Everstrat itself is live on **Ethereum mainnet**.

> **Where it stands (6 Dec 2026).** The DAO, the contracts, the ERC-8004 identity and the ENS name are live. The agent cannot propose yet: two governance proposals (P1, then H1) still have to execute. [Details](#status).

## What Everhomie is

Everhomie lets a DAO hand liquidity management to an AI agent without trusting it. The agent drafts **on-chain proposals** (today: opening Uniswap v3 positions, and adding or removing strategies). The DAO's own rules decide whether each one executes.

It ships as four parts that work together:

| Part | Kind | What it does |
|---|---|---|
| [`skill/`](skill) | **Skills library** | An agent skill (`dao-liquidity-planner`, built on Uniswap's `liquidity-planner`) that turns "put 0.05 WETH into a WETH/USDC range around the current price" into a strict, schema-checked intent, compiles it to DAO proposal calldata, and validates it against the live on-chain limits before anything is signed. The agent shows humans a diff of numbers read from chain, never a raw calldata blob. |
| [`cli/`](cli) | **CLI tool** (`everfleet`) | Stands an agent up (`up`: funded wallet, VM, keys, identity, DAO proposal, first attestation), and lets anyone check it (`verify`, `audit-permissions`) or stop it (`pause`). |
| [`contracts/`](contracts) | **On-chain rules** | The agent's DAO seat, the execution envelope, the guardian veto and pause, and the post-quantum signature check. |
| [`frontend/`](frontend) | **Web app** | Live Sepolia proposals and wallet actions. |

**What a DAO gets:** an agent that can propose liquidity moves around the clock, and a hard limit on the damage it can do. The limits (allowed pools, recipient, range width, price sanity, spend budget) are enforced on-chain at execution, and only the DAO's human pipeline can change them.

The planner supports opening positions and managing strategy entries. It does not compile rebalances, fee collection or position closes yet. The live agent starts after the governance proposals below execute.

## Built on Everstrat

[Everstrat](docs/everstrat.md) is a live, ETH-denominated protocol on **Ethereum mainnet**: users deposit ETH for the EVE token, and the treasury is deployed across a set of **Uniswap v3 liquidity strategies** (USDC/WETH 0.3% and 0.01%, WETH/USDT 0.3%, and others over time). It is governed by a 3-of-5 DAO Safe that can only *queue* actions on a 48-hour timelock, with a separate Security Safe that can pause instantly. Everstrat's agent already works within that model: it has no owner key and can only propose, and humans confirm.

Everhomie is the next iteration of that agent. It keeps Everstrat's rule, **the model can choose, it can never steal**, and moves the limits from convention into contracts, so a DAO can let the agent do more of the work of running those Uniswap strategies (drafting and pre-checking LP positions and strategy changes) while humans keep control of the limits.

It also adds a **post-quantum (PQ)** layer that the Safe-and-delegate setup doesn't have. Every agent proposal needs two signatures, the Ethereum key (ECDSA) *and* an ML-DSA-44 (FIPS 204) signature, verified on-chain by formally verified bytecode, and the agent's PQ public key is published in its ENS records. The link from the operator to the agent's VM is designed to use a hybrid ML-KEM-768 + X25519 SSH key exchange. This is **hybrid, not quantum-proof**: breaking ECDSA alone no longer lets an attacker propose, but guardian keys, accounts and ENS ownership stay classical. Details and limits are in [Security model and limits](#security-model-and-limits). [How the flow maps to Everstrat's governance, and where it deliberately differs.](docs/everstrat.md)

## Try it in 60 seconds

No install, no keys, no wallet. Needs Node ≥ 20.

```bash
git clone https://github.com/everstrat-xyz/ethglobal-hackathon && cd ethglobal-hackathon/cli
node src/index.mjs verify homie.everstrat-agents.eth
```

`verify` starts from the agent's ENS name and re-derives every link from chain state: ENS → ENSIP-25 → ERC-8004 → `AgentSeat` → ML-DSA key → events. Each line is PASS or FAIL, and the exit code is 1 on any FAIL. Today the live result is **10/17**; the other 7 wait on the proposals above.

Then check that the envelope refuses what it should:

```bash
cd ../skill
RPC=https://ethereum-sepolia-rpc.publicnode.com
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-valid.json examples/dao.sepolia.json --rpc $RPC           # exit 0: asks the live EnvelopeCondition
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-evil-recipient.json examples/dao.sepolia.json --rpc $RPC  # exit 1: E_RECIPIENT
```

## How it works

```
 Hermes agent + dao-liquidity-planner skill          (runs in a VM; keys never leave it)
        │  intent → compiled actions
        ▼
 AgentSeat.attestPQ(digest, ML-DSA sig)   ← verified on-chain by formally verified bytecode
 AgentSeat.propose(actions)               ← also needs the ECDSA tx; reverts without a fresh PQ approval
        ▼
 agent pipeline (Aragon StagedProposalProcessor): 5-min guardian veto window
        ▼
 anyone calls execute → EnvelopeCondition checks the batch against live pool state
        ▼
 DAO executes: Uniswap v3 position minted to the DAO
```

| Mechanism | What it enforces |
|---|---|
| `EnvelopeCondition` | Allowlisted pool, recipient = DAO, tick width, centre vs the pool's TWAP, a spot-manipulation guard, a 24 h budget (`ExecMeter`). Evaluated at execution; the agent holds no key that can change it. |
| `AgentSeat` | Agent identity (ERC-8004) and **two** signatures per proposal: secp256k1 and ML-DSA-44 (FIPS 204). |
| `GuardianRelay` | Guardians veto, pause and unpause; the agent can pause itself. |
| Human pipeline | Multisig 2-of-3 approval, then a timelock. The only path that can change limits, keys or the name. |
| ENS (ENSv2) | `homie.everstrat-agents.eth`, DAO-owned, publishes the ML-DSA key and the seat and envelope addresses. |

The full design is in [`docs/design.md`](docs/design.md).

## Status

**Live on Sepolia**

| Contract | Address |
|---|---|
| DAO (Aragon OSx 1.4) | `0x5DD098e1437cDd543E2BD4E4Ef37cc005E4378FE` |
| Human pipeline SPP (Multisig 2-of-4 → 10-min timelock) | `0xf5a31878a2E274AB992B2d4982fA96B305E6b360` |
| Multisig plugin (4 guardians, 2 approvals) | `0xd48bd3533CEDb63502Bd744D04186B43F7804B40` |
| Agent pipeline SPP (5-min guardian veto) | `0x0EbC9AE3eB48A43Ad38F9B3f0ef416C5c6759eB7` |
| `AgentSeat` | `0xcf887314FD66CE3ceFF6EAF6A536f435Efc33026` |
| `EnvelopeCondition` on `(DAO, agentSPP, EXECUTE)` | `0x1aaFc05c14Ee1B5dbA35252901ae57ee89168B93` |
| `ExecMeter` | `0x49C8D2dC76f1Dd37c7a95812f9563ae04C07aD54` |
| `GuardianRelay` | `0x88CA49a5831ecD4eb7B1068eD9076796C7b78607` |
| ML-DSA-44 verifier ([eth-act/ml-dsa-fv](https://github.com/eth-act/ml-dsa-fv), 5,289 bytes) | `0xbd8CC7A87448B897525CAF0B67Ba38bb13E2571F` |

The [Sepolia deployment manifest](deployments/sepolia.json) records the four guardians and transaction hashes. ERC-8004 identity `11998` and `homie.everstrat-agents.eth` belong to the [original DAO](deployments/sepolia-original.json). The new seat needs an ERC-8004 identity and ML-DSA-44 key configuration before it can propose.

The permission audit found that the Plugin Setup Processor retains `ROOT` and `APPLY_UNINSTALLATION` after the temporary Admin plugin is removed. Revoking those grants requires a DAO governance action.

**Original demo status**

| Piece | State |
|---|---|
| Contracts, deploy script, permission audit | Done. 87 Foundry tests pass (1 skipped). |
| Skill, compiler, validator (V1–V6) | Done. 21 tests pass; V3 queries the live envelope. |
| P1: repairs the human pipeline (Multisig-direct) | Created, **1 of 2** approvals. Waiting on a second guardian. |
| H1: agent wallet, keys, seat swap (human pipeline) | Not created. Needs P1 first. Until both execute, the agent cannot propose. |
| `everfleet up`: funded wallet → VM → PQ-SSH → keys → Venice → identity → proposal → attestation | **Full DAO flow rehearsed on a Sepolia fork (17/17).** Live provisioning and hybrid SSH verified. |
| Live negative transactions (envelope bypass, veto, pause) | Not sent; they need H1. |
| Mainnet migration, strategy adapter, Safe-batch adapter | Not built. |

**`everfleet up`: what has and has not been verified**

Rehearsal ([`docs/evidence/up-fork-rehearsal.md`](docs/evidence/up-fork-rehearsal.md)): a Sepolia fork, with a local `sshd` standing in for the VM. It ran the real code through keygen in the VM, a DAO proposal created and executed, and a first `attestPQ` accepted by the verifier. `verify` then showed 17/17.

Hermes answered through Venice locally and validated an intent against the live Sepolia envelope. The live Aleph VM bootstrapped over ML-KEM SSH and Hermes responded through Venice. Live DAO setup is pending. The VM is labelled `tee: none`.

## Repository layout

| Path | What it is |
|---|---|
| [`contracts/`](contracts) | Solidity (Foundry): `AgentSeat`, `EnvelopeCondition`, `ExecMeter`, `GuardianRelay`, the Aragon plugin setup, deploy script, tests. [README](contracts/README.md) |
| [`cli/`](cli) | `everfleet`: `verify`, `audit-permissions`, `status`, `up`, `pause`. Plus `keyd` (in-VM keys), the Homie chat gateway (`vm/homie-chat`) and the governance and ENS runbooks. [README](cli/README.md) |
| [`skill/`](skill) | The `dao-liquidity-planner` agent skill: intent schema, compiler, validator. Vendors Uniswap's skills at a pinned commit. [README](skill/README.md) |
| [`frontend/`](frontend) | Live Sepolia governance, wallet approvals, veto and execution, and the Chat with Homie tab. [README](frontend/README.md) |
| [`deployments/`](deployments) | Deployed addresses, read by the CLI. |
| [`docs/`](docs) | Design, submission pack, evidence, reference material. [Index](docs/README.md) |

## Run an agent

`everfleet up` asks for the DAO address and the agent's `.eth` name. It checks availability, creates a dedicated identity wallet, and shows the amount of Ethereum Mainnet ETH to send in one transfer. Confirm the quoted budget and enter your Venice API key. The CLI swaps ETH for USDC on Uniswap, registers ENS, buys Aleph credits, and launches the VM once Aleph sees the credits.

```bash
npm install --global --install-links .    # once, from the Git checkout
everfleet up
```

Run `everfleet up --dry-run` to preview the steps. See the [Everfleet guide](cli/README.md) for system dependencies and funding instructions.

## Chat with Homie

The site's **Chat with Homie** tab lets anyone ask Homie for a proposal. A server route in [`frontend/`](frontend) forwards each message to a small gateway on the agent VM ([`cli/vm/homie-chat`](cli/vm/homie-chat)). The gateway runs Hermes with the `dao-liquidity-planner` skill and no terminal, file or code tools, so the model can only name a WETH amount and a range width. The gateway builds the intent from `dao.json` and chain reads, runs the skill's validator against the live envelope, then has `keyd` sign the digest and sends `attestPQ` and `propose` from the agent wallet.

Limits: 600 characters per message, per-visitor and global message limits, one model run and one proposal at a time, at most 0.01 WETH per proposal, and 2 proposals per hour and 6 per day by default, on top of the seat's own daily limit and the guardians' veto. Until the DAO binds the seat to the agent (H1), Homie answers and validates drafts but submits nothing. Set `HOMIE_CHAT_URL` and `HOMIE_CHAT_TOKEN` on Vercel. For a privately issued TLS certificate, also set `HOMIE_CHAT_CA` ([details](frontend/README.md#chat-with-homie)); [`install.sh`](cli/vm/homie-chat/install.sh) installs the gateway on the VM as a service.

## Develop

```bash
# contracts (Foundry)
cd contracts && forge test

# skill
cd skill && node --test skills/dao-liquidity-planner/test/*.test.mjs

# CLI (no install for verify; `cd cli/vm && npm ci` before `up`)
cd cli && npm test
```

The `.ts` helpers under `cli/scripts/` need Node ≥ 22.18 (`npm run test:scripts`); everything else runs on Node 20.

## Security model and limits

- **The envelope is the authority.** The agent cannot change its own limits, name or keys; the human pipeline can. The Multisig plugin also holds `EXECUTE` on the DAO, so 2 of 3 guardians can act without the timelock.
- **Hybrid, not "quantum-proof".** Every agent proposal needs ECDSA *and* ML-DSA-44, so breaking ECDSA alone does not let an attacker propose. Everything else is classical: Ethereum accounts, guardian keys, ENS ownership, SSH authentication and the TLS to Venice. An adversary who breaks a guardian key controls governance regardless of the agent's PQ key. This is a migration rehearsal for Ethereum's PQ roadmap, not a PQ-safe system.
- **Agent keys and the Venice key sit on the VM operator's machine.** With no TEE, whoever controls the VM controls the agent.
- **Guardian and demo parameters are demo values**: veto window 5 min, timelock 10 min, Multisig approval window 3 days.
- This is unaudited hackathon code on a testnet.

## Uniswap integration: contracts and lines

Links are pinned to commit `5627f2f`; the mainnet swap rows are pinned to `04c6ae1`. Our feedback for Uniswap is in [`FEEDBACK.md`](FEEDBACK.md).

| What | Where |
|---|---|
| Uniswap's `liquidity-planner` skill, vendored verbatim from `Uniswap/uniswap-ai` at `989dbaf` | [`skill/vendor/uniswap-ai/liquidity-planner/SKILL.md`](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/vendor/uniswap-ai/liquidity-planner/SKILL.md), pin in [`UPSTREAM.md`](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/vendor/uniswap-ai/UPSTREAM.md) |
| Steps 1 to 7 kept; Step 8 compiles a DAO proposal instead of an app link | [`dao-liquidity-planner/SKILL.md` L38 to L46 and L64 to L75](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/skills/dao-liquidity-planner/SKILL.md#L38-L75) |
| `NonfungiblePositionManager.mint` calldata, byte-identical to `abi.encodeCall` | [`compile.mjs` L29 to L41](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/skills/dao-liquidity-planner/scripts/compile.mjs#L29-L41) (`mintCalldata`) |
| The batch: WETH `approve` to the position manager, then `mint` | [`compile.mjs` L64 to L85](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/skills/dao-liquidity-planner/scripts/compile.mjs#L64-L85) |
| Validator V3: asks the live `EnvelopeCondition` over `eth_call` before anything is signed | [`validate.mjs` L78 to L100](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/skills/dao-liquidity-planner/scripts/validate.mjs#L78-L100) |
| On-chain gate: only `approve` to the position manager, `mint`, `decreaseLiquidity`, `collect` and `burn` pass | [`EnvelopeCondition.sol` L137 to L149](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/contracts/src/EnvelopeCondition.sol#L137-L149) |
| Mint checks: recipient is the DAO, deadline, WETH leg, allowlisted pool, width, tick spacing, centre vs the pool's TWAP, spot vs TWAP, WETH cap | [`EnvelopeCondition.sol` L151 to L181](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/contracts/src/EnvelopeCondition.sol#L151-L181) |
| Pool reads: `observe` (TWAP), `slot0` (spot), `UniswapV3Factory.getPool` | [`EnvelopeCondition.sol` L194 to L221](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/contracts/src/EnvelopeCondition.sol#L194-L221) |
| Tests: a valid mint passes; wrong recipient, too narrow, off-centre, uncalm and over-cap mints fail | [`EnvelopeCondition.t.sol` L113 to L164](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/contracts/test/EnvelopeCondition.t.sol#L113-L164) |
| Sepolia addresses: position manager `0x1238…DA52`, factory `0x0227…aC1c`, WETH/USDC 0.05% pool `0x3289…ff1` | [`skill/examples/dao.sepolia.json` L7 to L9](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/skill/examples/dao.sepolia.json#L7-L9), [`deployments/sepolia.json` L32 to L33](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/5627f2f0c6ac77593fc90bfe2ded45428c90b197/deployments/sepolia.json#L32-L33) |
| Mainnet, during `everfleet up`: a QuoterV2 `quoteExactOutputSingle` quote on the USDC/WETH 0.05% pool, refused if it is more than 2% away from the Chainlink ETH/USDC price | [`funding.mjs` L34 to L48](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/04c6ae100768b2f5979a487247a83954d2e47de1/cli/src/up/funding.mjs#L34-L48) |
| Mainnet: SwapRouter02 `multicall(deadline, [exactOutputSingle, refundETH])` buys the exact USDC for the agent's ENS name and VM credits | [`funding.mjs` L50 to L65](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/04c6ae100768b2f5979a487247a83954d2e47de1/cli/src/up/funding.mjs#L50-L65), sent at [L200 to L210](https://github.com/everstrat-xyz/ethglobal-hackathon/blob/04c6ae100768b2f5979a487247a83954d2e47de1/cli/src/up/funding.mjs#L200-L210) |
| The live swap: 0.005912 ETH for 8.358022 USDC, from the identity wallet `everhomie-yo.eth`, 2026-12-06 | [`0x3b79…00fc` on Etherscan](https://etherscan.io/tx/0x3b79082c38927161e1848ab6021ddf7b44e310f22d796061cfdfe3d9139300fc) |

## Docs

| File | What it is |
|---|---|
| [`docs/everstrat.md`](docs/everstrat.md) | What Everstrat is, its governance and Uniswap strategies, and how Everhomie fits. |
| [`docs/design.md`](docs/design.md) | Architecture, envelope rules, permission matrix, PQ decision tree, ENS spec, threat model. |
| [`docs/submission.md`](docs/submission.md) | ETHGlobal form answers and the real-vs-simulated table. |
| [`docs/evidence/`](docs/evidence) | Transaction records, permission audit, rehearsal logs. |
| [`docs/operator-notes.md`](docs/operator-notes.md) | Verified facts and the revision history, including the defects found in review. |

## Pre-existing vs new

Everhomie is a **Ship a Feature** entry: one new feature for an existing product, released as open source.

**Before the hackathon (not in this repo).** Everstrat itself: the protocol contracts and governance on Ethereum mainnet ([`everstrat-xyz/contracts`](https://github.com/everstrat-xyz/contracts), [`everstrat-xyz/governance`](https://github.com/everstrat-xyz/governance)), and Everstrat's agent, which could only queue off-chain suggestions for humans. See [`docs/everstrat.md`](docs/everstrat.md).

**New during the hackathon (this repo).** Everything here, from the first commit on 2026-12-05 (`320c554`): the contracts in `contracts/src/` other than `pq/`, the `everfleet` CLI in `cli/`, the `dao-liquidity-planner` skill in `skill/skills/`, the Everhomie flows in `frontend/`, and the Sepolia deployment, ENS name and ERC-8004 identity. `frontend/` was moved in from a separate repository on 2026-12-05 (`2f0a4e2`).

**Third-party code, included unchanged.**

| Path | Source | Licence |
|---|---|---|
| `skill/vendor/uniswap-ai/` | [`Uniswap/uniswap-ai`](https://github.com/Uniswap/uniswap-ai) at `989dbaf` | MIT |
| `contracts/src/pq/` | ML-DSA-44 verifier from [`eth-act/ml-dsa-fv`](https://github.com/eth-act/ml-dsa-fv) | Apache-2.0 |
| `contracts/lib/forge-std/` | [`foundry-rs/forge-std`](https://github.com/foundry-rs/forge-std) | MIT or Apache-2.0 |

**AI assistance.** The team used AI coding assistants for code, docs and the automated pull request review ([`.github/workflows/code-review.yml`](.github/workflows/code-review.yml)). Commits authored as `Claude` or `Hermes Agent` were made by an agent directly.

## License

MIT, copyright Everstrat contributors (root [`LICENSE`](LICENSE)), except the third-party code listed above, which keeps its own licence, and `frontend/`, which has its own MIT [`LICENSE`](frontend/LICENSE).
