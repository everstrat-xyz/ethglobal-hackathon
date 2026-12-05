# Everstrat — agentic DAO member ("AgentSeat")

Design package for **ETHGlobal Agentic Markets** (async, hacking 3–10 Dec 2026, **submissions close 6 Dec**, judging to 10 Dec). Track: **Ship a Feature** — the feature extends our live Everstrat product.

Status: **design complete, nothing deployed yet.** This directory is the build contract, not a prototype.

## The idea in one line

An AI agent with a real DAO seat: it proposes Uniswap v3 liquidity moves, and an on-chain envelope it cannot change decides what executes.

## Four pillars

1. **Aragon OSx governance** on Sepolia — the agent proposes through its own plugin with an optimistic guardian-veto stage; the human pipeline is Aragon-native too: a Multisig membership plugin as the approval body, then a timelock stage. No Safe anywhere in the demo DAO.
2. **A skill repo** that forks Uniswap's own `liquidity-planner` logic and turns its output from an app deep link into validated Aragon proposal calldata.
3. **`everfleet` CLI** — funded wallet → Aleph VM over hybrid ML-KEM SSH → Venice key → Hermes bootstrap → ENS/ERC-8004 identity → envelope grant proposal → attestation.
4. **Post-quantum hybrid** — ML-DSA proposal signatures, PQ key and SSH host key published in ENS, honest branch labels for what is and is not enforced.

## Read in this order

| File | What it is |
|---|---|
| `design/DESIGN.md` | **The build contract.** Architecture, contracts, envelope rules, permission matrix, PQ decision tree, ENS spec, threat model, demo script. Supersedes r1. |
| `design/SUBMISSION.md` | ETHGlobal form pack: name, tagline, description, sponsor answers, real-vs-simulated table, judge setup steps. |
| `design/BUILD-TICKETS.md` | 24 ordered tickets, owners, acceptance checks, H+16 freeze. |
| `design/DESIGN-claude-r1.md` | The first design pass, kept for history; `DESIGN.md` corrects it. |
| `design/OWN-NOTES.md` | Operator notes and the verified-facts sheet behind the corrections. |
| `design/aragon-sepolia-addresses.json` | Canonical OSx v1.4.0 Sepolia addresses (factory 0xB815…8e, SPP repo, ConditionFactory 0x988B…db, ENS registrars). |
| `design/eip-8004.md`, `design/ens-building-with-ai.md`, `design/uniswap-liquidity-planner-SKILL.md`, `design/aragon-docs-full.md` | Local references. |

## Hard truths baked into the design

- Mainnet governance is **not** migrated in this build. Moving a live 5.9 ETH protocol's ownership at 3am to win a hackathon is the thing our doctrine says not to do; a fork-tested `Migrate.s.sol` ships instead.
- ML-DSA-65 cannot be verified on L1 in one transaction (~163M gas vs a 16.78M per-tx cap). The design uses a three-branch gate — ML-DSA-44 enforced on-chain, or ML-DSA-65 attested on Base Sepolia, or "PQ: logged, not enforced" — and forbids claiming more than the branch that actually shipped.
- The envelope is a single permission condition on `(DAO, agentSPP, EXECUTE)`, evaluated at execution against live state. Everything else is convenience.
- The agent holds no owner key and cannot change its own limits, name or keys.

## Next three actions

1. Run the H0 gates (G1 verifier, G2 Aleph + PQ SSH, G3 Sepolia facts) — they can still change scope.
2. Deploy the Sepolia DAO and contracts; freeze at H+16.
3. Fill the `TBD` slots in `SUBMISSION.md` from real transactions only.

## Open decisions (defaults in `DESIGN.md` §9)

Demo guardians = new Sepolia 2-of-3; veto window 5 min / timelock 10 min; WETH/USDC 0.05% pool with a 0.1 WETH/24h budget; ENS parent registered fresh on Sepolia; team list for the form.
