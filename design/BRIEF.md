# Design session brief — Everstrat *agentic DAO member* (ETHGlobal Agentic Markets)

You are Claude Code pairing with Everstrat's own agent (DeepSeek-V4.1-Flash on Hermes) as a design partner. Be adversarial and concrete. This is a 24-hour build: submissions close **2026-12-06** (today is 2026-12-05). Do not pad. Name what will break, then solve it.

## Context — who we are

Everstrat is a live, small, ETH-denominated DeFi protocol on Ethereum mainnet (~5.9 ETH NAV, 5 months old). It is not a demo:
- Vault share EVE = receipt on an ETH book deployed to three Uniswap v3 LP strategies. NAV in ETH, exits queue in 1-day batches.
- Governance today: Safe 3-of-5 + 48h Timelock. The agent (Hermes/"EverHomie") holds **no owner key** but is a registered *off-chain proposer delegate* — it queues real proposals, humans confirm.
- House doctrine, already published: **"the model can choose; it can never steal"** — constraints live in audited Solidity (whitelisted pools/functions, tick bounds, TWAP calm guard, slippage, caps), the agent only picks inside the envelope, humans sign every envelope change. Everything the agent claims must be checkable on-chain; no invented numbers.
- Vault says agents which merely "have guardrails" are saturated in 2026 hackathons; what wins is *money moved only inside limits the model cannot change*, *per-call payment with buyer protection*, *ENS/ERC-8004 identity*, *one sponsor tool used deeply*, and *receipts a judge can verify* (TEE attestation, mainnet tx, on-chain log).

## What the operator wants to build

An **agentic DAO member**: a supercharged version of the existing agent that can (a) hold a DAO seat, (b) propose and execute LP strategy changes, (c) be deployed in one command onto attested hardware, (d) survive a post-quantum world.

Four pillars, all required:

1. **Governance migration to Aragon** (from Safe+Timelock). The agent becomes a first-class DAO member with bounded powers, not a delegate holding a hot key. Aragon OSx natively has what we need: `ExecuteSelectorCondition` (target+selector allow-list on DAO `execute`), bespoke `IPermissionCondition` for argument-level rules, `SPP` staged proposals (agent stage → human veto stage → execute), `SafeOwnerCondition` as the migration bridge.
2. **A separate open-source skill repo** extending Uniswap's official AI skills (MIT, `Uniswap/uniswap-ai`). Take `liquidity-planner` (and `swap-planner`, `v4-security-foundations`) and change the Output stage: instead of an app.uniswap.org deep link, emit **Aragon proposal calldata** (pool, fee tier, ticks, amounts, deadline) that is validated against the on-chain envelope before it is ever proposed, plus a human-readable diff.
3. **A CLI fleet tool**: operator funds a wallet → `up` registers a VPS on **Aleph Cloud** (confidential AMD SEV instance + attestation), rents inference on **Venice** (API key), installs and bootstraps **Hermes**, issues the agent an **ENS** subname bound to the host key, and proposes the envelope grant to the DAO. Plus `status`, `rotate-keys`, `pause`, `down`.
4. **Post-quantum cryptography** on both the host-access path (SSH: ML-KEM-768 hybrid) and the governance path (hybrid secp256k1 + ML-DSA-65 agent signatures, PQ key published in ENS text records, on-chain ML-DSA verifier). Ground truth: NIST FIPS 203/204/205 (Aug 2024); EF "Lean Ethereum" targets 2029; Google estimates ~1,200 logical qubits to break ECDSA; Fireblocks published an ML-DSA-44 EVM verifier at **1.23M gas** (down from 8.09M) — so on-chain PQ verification is affordable per *low-frequency* DAO action, not per swap. Ethereum accounts stay ECDSA: say "hybrid", never "quantum-proof".

## Prize targets

- **Uniswap Foundation ($5k)**: "full stack platform — v2/v3/v4 contracts, developer tools, APIs, Unichain, all built on shared permissionless liquidity."
- **ENS ($5k)**: "ENS is the universal pointer… give the agents you build **a name, a reputation, and a place to be found**." ENSIP-25 already defines agent↔ENS verification against the ERC-8004 registry; `docs.ens.domains/building-with-ai` is their intent. ENSv2 is live on mainnet.
- Track: **Ship a Feature** (extend an existing product, open-source the feature) — we are extending our own live product.

## Local reference material (read as needed)

- `design/aragon-docs-full.md` — full Aragon OSx KB: plugins, `grantWithCondition`, condition library, SPP, plugin setup processor, DAO factory. **Read `/core/permissions.md`, `/helpers/condition-library.md`, `/plugins/spp-plugin.md`, `/guides/build-a-plugin.md` sections.**
- `design/uniswap-liquidity-planner-SKILL.md` — the skill we are forking; Steps 1–7 are pool/range logic we keep, Step 8 is the deep link we replace.
- `design/eip-8004.md` — identity/reputation/validation registries.
- `design/ens-building-with-ai.md` — sponsor intent.

## Hard constraints

- 24h, 1–2 engineers, demo must run on Sepolia (or a mainnet fork) with real transactions a judge can open.
- No new token, no new audit claim. Reuse Uniswap v3 strategies already deployed.
- The agent must never hold an EOA with unbounded rights. Fail closed. Dry-run → armed.
- Do not overclaim PQC. Hybrid only, and label the residual ECDSA risk.
- Budget: Aleph instance cents/hour, Venice tokens, ENS name already owned by us.

## What to produce (write to `design/DESIGN-claude-r1.md`)

1. **Verdict on the four-pillar scope for 24h** — what ships, what is stubbed behind an interface, what is cut. Be blunt.
2. **Architecture** — contracts and modules, with the exact Aragon primitives per power (propose / execute / pause / rotate), the plugin-setup permission matrix, and where the envelope condition lives. Show the call path for the demo: skill → proposal JSON → condition check → SPP stage → execute → Uniswap position minted.
3. **The PQ design** — key hierarchy, what is signed with what, where ML-DSA verification happens, gas/replay/rotation handling, the SSH/KEM side, and the honest residual-risk paragraph.
4. **ENS identity spec** — name tree, text records (incl. ENSIP-25 key format), ERC-8004 registration file, how identity gates capability and how revocation works. ENSv2-compatible.
5. **Skill repo layout** — fork strategy, changed files, the proposal schema, the validator, and how a *different* DAO could adopt it without Everstrat.
6. **Threat model** — top 8 attacks with mitigations, including prompt injection via pool metadata/iPad, oracle/TWAP manipulation inside bounds, envelope-drain splittings, key compromise, replay, and the "judge distrusts the demo" failure modes.
7. **Demo script** — minute by minute, with the exact commands, and the evidence artifact each step leaves.
8. **Judge narrative** — the 3 sentences that make an ENS judge and a Uniswap judge each see their own prize, without sounding like two bolted-on demos.
9. **Open questions for the operator** — max 8, ranked, each with a default if unanswered.

Write the file. Prefer tables and code over prose. Keep it under ~2,500 lines. Then output a 15-line summary of your verdict.
