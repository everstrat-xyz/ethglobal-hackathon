# Everstrat — agentic DAO member ("AgentSeat")

Design package for **ETHGlobal Agentic Markets** (async, hacking 3–10 Dec 2026, **submissions close 6 Dec**, judging to 10 Dec). Track: **Ship a Feature**, extending the live Everstrat product.

Status: **design and contracts complete locally; nothing deployed yet.**

## The idea in one line

An AI agent with a real DAO seat: it proposes Uniswap v3 liquidity moves, and an on-chain envelope it cannot change decides what executes.

## Four pillars

1. **Aragon OSx governance** on Sepolia. The agent proposes through its own plugin into an optimistic guardian-veto stage. The human pipeline is a Multisig plugin approval stage followed by a timelock stage.
2. **A skill repo** that forks Uniswap's `liquidity-planner` logic and outputs validated Aragon proposal calldata instead of an app deep link.
3. **`everfleet` CLI**: funded wallet → Aleph VM over hybrid ML-KEM SSH → Venice key → Hermes bootstrap → ENS/ERC-8004 identity → envelope grant proposal → attestation.
4. **Post-quantum hybrid**: ML-DSA proposal signatures, with the PQ key and SSH host key published in ENS.

## Read in this order

| File | What it is |
|---|---|
| `design/DESIGN.md` | **Build contract.** Architecture, contracts, envelope rules, permission matrix, PQ decision tree, ENS spec, threat model, demo script. |
| `frontend/` | Agent Seat demo app (Next.js). It runs in the browser on sample Sepolia data; `frontend/README.md` has the run steps. |
| `design/SUBMISSION.md` | ETHGlobal form pack: name, tagline, description, sponsor answers, real-vs-simulated table, judge setup steps. |
| `design/BUILD-TICKETS.md` | Ticket index: 24 tickets and 3 gates as GitHub issues, with the H+16 freeze and the timeline. |
| `design/DESIGN-claude-r1.md` | First design pass (historical). |
| `design/OWN-NOTES.md` | Operator notes, verified facts, revision history. |
| `design/aragon-sepolia-addresses.json` | Canonical OSx v1.4.0 Sepolia addresses (factory 0xB815…8e, SPP repo, ConditionFactory 0x988B…db, ENS registrars). |
| `design/eip-8004.md`, `design/ens-building-with-ai.md`, `design/uniswap-liquidity-planner-SKILL.md`, `design/aragon-docs-full.md` | Local references. |

## Limits

- Mainnet governance is not migrated in this build. A fork-tested `Migrate.s.sol` ships instead.
- ML-DSA-65 verification costs ~163M gas on L1, over the 16.78M per-tx cap. A gate picks one of three branches: ML-DSA-44 enforced on-chain, ML-DSA-65 attested on Base Sepolia, or "PQ: logged, not enforced". Claims are limited to the branch that ships.
- The envelope is one permission condition on `(DAO, agentSPP, EXECUTE)`, evaluated at execution against live state.
- The agent holds no owner key and cannot change its own limits, name or keys.

## Next three actions

1. Run the H0 gates (G1 verifier, G2 Aleph + PQ SSH, G3 Sepolia facts); they can still change scope.
2. Deploy the Sepolia DAO and contracts; freeze at H+16.
3. Fill the `TBD` slots in `SUBMISSION.md` from real transactions only.

## Open decisions (defaults in `DESIGN.md` §9)

Demo guardians = new Sepolia 2-of-3; veto window 5 min / timelock 10 min; WETH/USDC 0.05% pool with a 0.1 WETH/24h budget; ENS parent registered fresh on Sepolia; team list for the form.
