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

## Evidence

Every row here must link a transaction, an address or a file in `design/artifacts/`. `TBD` and `{…}` slots are filled from real runs only (T21).

### Transactions

Built from Foundry broadcast files (Node 22.18 or later; no dependencies to install):

```bash
cd repo/agent-seat
pnpm txtable                                  # every contracts/broadcast/**/run-latest.json
pnpm txtable <path/to/run-latest.json> ...    # chosen files, in order
```

`TBD` until the Sepolia runs (T12, T18, T19). Failed negative txs sent with `cast send` have no broadcast file; add those rows by hand from the explorer.

### Artifacts

| File | From | State |
|---|---|---|
| `design/artifacts/pq-branch.json` | G1 | branch (a), proven locally; Sepolia deploy pending |
| `design/artifacts/g2-g3.json` | G2, G3 | SSH KEX probe; Sepolia pool, TWAP, ENS, ERC-8004 registry, `uniswap-ai` pin and OSx plugin builds; feeds `repo/agent-seat/config/sepolia.json` |
| `design/artifacts/t03-envelope-fork.txt` | T03 | `EnvelopeCondition` on a Sepolia fork, 6/6 |
| `design/artifacts/t04-agentseat-pq.txt` | T04 | `AgentSeat` with the real ML-DSA-44 verifier and noble signatures, 7/7, local; fork run after T10 |
| `design/artifacts/tee-kind.json` | G2 | `TBD` |
| `design/artifacts/permissions.json` + sha256 `{TBD}` | T11, T12 | `TBD` |
| `design/artifacts/migrate-fork` log | T20 | `TBD` (`*.log` is git-ignored: use `.txt` or force-add) |

### What is real / what is simulated

Same rows as `design/SUBMISSION.md`; keep the two in step.

| Component | Status | Evidence |
|---|---|---|
| Aragon DAO, two SPP pipelines, `AgentSeat`, `EnvelopeCondition`, `ExecMeter`, `GuardianRelay` | **Real, Sepolia** | `{DAO}`, verified contracts, `artifacts/permissions.json` sha256 `{TBD}` |
| Uniswap v3 position minted to the DAO by a random EOA | **Real, Sepolia** | `{TX_MINT}`, tokenId `{TBD}` |
| Envelope rejections (wrong recipient; execute after tightening) | **Real, Sepolia** (failed txs) | `{TX_BYPASS}`, `{TX_TIGHTEN}` |
| Guardian veto and pause | **Real, Sepolia** | `{TX_VETO}`, `{TX_PAUSE}` |
| ML-DSA signature on agent proposals | (a) **Enforced on-chain, Sepolia** — ML-DSA-44 verified by proved bytecode in `attestPQ`, consumed by `propose` / (b) **Committed on Sepolia, verified by eth_call on Base Sepolia** (ML-DSA-65), not enforced / (c) **PQ: logged, not enforced** | `PQAttested` + `PQCommitted` events; (a) `{TX_PQ_FLIP}` fails to attest |
| ERC-8004 identity | Real, Sepolia: canonical registry / **self-deployed registry, canonical ABI** | `{REGISTRY}`, agentId `{TBD}` |
| ENS name + records | **Real, Sepolia**, DAO-owned | `homie.{PARENT}` |
| Mainnet ENS mirror | Optional; only if listed here with a tx | `{TBD or "not shipped"}` |
| Agent host | Aleph SEV-SNP (keys bound) / Aleph SEV (image measured, keys unbound) / **TEE: none** | `artifacts/tee-kind.json`, report `{IPFS}` |
| SSH key exchange | **Real**, `mlkem768x25519-sha256`, fail-closed | `everfleet status` output |
| Venice TLS | Probed and reported; no PQ claim | `everfleet status` output |
| Everstrat strategy adapter | **Fork-tested only** (mainnet fork) | test log |
| Mainnet governance migration | **Not executed.** Script + fork run only | `artifacts/migrate-fork.log` |
| Pool on Sepolia | Real pool, test liquidity; TWAP warmed by our own swaps if needed | `{TX_WARMUP or "not needed"}` |
| Timings | Demo values (veto window 5 min, timelock 10 min); mainnet values documented | stage config on-chain |

### Residual risk

Keep the bracketed sentence that matches `design/artifacts/pq-branch.json` and delete the other two (DESIGN §3.7).

> **What our PQ layer does and does not protect.** [(a) Agent proposals require two signatures, secp256k1 (the Ethereum transaction) AND ML-DSA-44 (FIPS 204). The ML-DSA signature is verified on-chain in a separate `attestPQ` transaction by formally verified bytecode with a proved gas bound, and `propose` reverts unless a fresh, unconsumed approval for that exact digest exists. An adversary who breaks ECDSA, for example by recovering the agent's key from a public key every transaction exposes, still cannot create an agent proposal without the ML-DSA key. / (b) Agent proposals carry an ML-DSA-65 (FIPS 204) signature committed on Sepolia and checkable against a public on-chain verifier on Base Sepolia; Sepolia itself does not enforce it, so today an adversary who breaks the agent's ECDSA key can still propose inside the envelope. / (c) PQ: logged, not enforced. Agent proposals carry an ML-DSA-65 signature that is verified off-chain only.] SSH sessions to the agent host use hybrid ML-KEM-768 + X25519 key exchange, so recorded traffic (including the injected inference API key) is not exposed to "harvest now, decrypt later". **Everything else is classical:** Ethereum accounts and transaction inclusion, the guardian keys who veto, pause and govern, ENS ownership, the AMD attestation chain (ECDSA P-384), SSH host and user authentication (ed25519), and the TLS to our inference provider unless it negotiates a hybrid group. An adversary with a cryptographically relevant quantum computer who targets a guardian key controls governance regardless of the agent's PQ key. This is a **hybrid** system, not a "quantum-proof" one, and a migration rehearsal for Ethereum's PQ roadmap (EF "Lean Ethereum", ~2029).

## Next three actions

1. Run the H0 gates (G1 verifier, G2 Aleph + PQ SSH, G3 Sepolia facts); they can still change scope.
2. Deploy the Sepolia DAO and contracts; freeze at H+16.
3. Fill the `TBD` slots in `SUBMISSION.md` from real transactions only.

## Open decisions (defaults in `DESIGN.md` §9)

Demo guardians = new Sepolia 2-of-3; veto window 5 min / timelock 10 min; WETH/USDC 0.05% pool with a 0.1 WETH/24h budget; ENS parent registered fresh on Sepolia; team list for the form.
