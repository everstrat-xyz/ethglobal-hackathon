# ETHGlobal Agentic Markets — submission pack

> Every figure is on-chain or `TBD`. Bracketed `{…}` fields are filled from `artifacts/` after the gates and the Sepolia run. Branch-dependent wording: pick the line matching `artifacts/pq-branch.json` (G1) and `artifacts/tee-kind.json` (G2) and delete the others. Never ship a line for a branch that did not happen.

## Project name
**Everstrat AgentSeat**

## Tagline (one line)
An AI agent with a real DAO seat: it proposes Uniswap v3 liquidity moves, and an on-chain envelope it cannot change decides what executes.

## Track
**Ship a Feature**. We extend Everstrat, our live ETH-denominated LP protocol on Ethereum mainnet, whose agent until now could only queue off-chain suggestions for humans.

## Description (≤250 words)

Everstrat runs Uniswap v3 liquidity strategies for an ETH vault on mainnet. Our house rule is "the model can choose; it can never steal". This project makes that rule a contract.

The agent gets a seat in an Aragon OSx DAO on Sepolia. It proposes through its own plugin, `AgentSeat`, which checks its ERC-8004 identity and a post-quantum ML-DSA signature over the exact actions. Guardians have a veto window; after it, anyone can execute. Execution is gated by `EnvelopeCondition`, an Aragon permission condition that decodes the batch and checks it against live chain state: allowlisted pool, recipient = DAO, tick width, centre vs the pool's own TWAP, a calm guard against spot manipulation, and a 24h budget meter. The agent cannot change these limits; only the human pipeline (Multisig approval + timelock) can.

Uniswap's own `liquidity-planner` skill now emits governance calldata instead of a deep link. The model fills a strict intent schema with no free addresses; a validator asks the real on-chain condition and simulates execution before anything is signed.

The agent's name, `homie.{PARENT}`, is owned by the DAO and linked to its ERC-8004 identity via ENSIP-25. It publishes the agent's PQ public key, SSH host key and attestation. One CLI command deploys the agent to an Aleph VM over hybrid ML-KEM SSH.

Every claim is a transaction or record: `everfleet verify` recomputes them from chain and IPFS.

## Sponsor: Uniswap Foundation (≤120 words)

We extended Uniswap's own AI skill, `liquidity-planner`, so a DAO can let an agent manage v3 liquidity without trusting it. Steps 1–7 (pool, TWAP, range, fee tier) are kept; the output stage now compiles a governance proposal of `NonfungiblePositionManager` calls instead of an app link. An on-chain condition reads the pool's TWAP and `slot0` at execution and rejects out-of-range, off-centre or wrong-recipient mints. The skill lives in a lean MIT repo that vendors the upstream skills with attribution, so any DAO can adopt it, including non-Aragon DAOs in advisory Safe-batch mode. For the Uniswap Foundation prize: a real Sepolia position minted to the DAO by a permissionless executor, tx `{TX_MINT}`.

## Sponsor: ENS (≤120 words)

ENS is the agent's name, reputation link and place to be found. `homie.{PARENT}` is owned by the DAO, not the agent, so the agent cannot rename or re-key itself. An ENSIP-25 `agent-registration[…][…]` record links the name both ways to its ERC-8004 identity, and text records publish its post-quantum public key, SSH host key, TEE attestation and the addresses of its seat and envelope. Clients read through the Universal Resolver. Rotating the agent is one governance batch that updates its 8004 wallet, on-chain keys and ENS records together. For the ENS prize: `everfleet verify homie.{PARENT}` starts from the name alone and checks every link on-chain.

## What is real / what is simulated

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

## Setup a judge can run

```bash
# 1. verify everything from the name (read-only; needs a Sepolia RPC)
git clone https://github.com/everstrat/agent-seat && cd agent-seat
pnpm i
export SEPOLIA_RPC=<your Sepolia RPC>
pnpm everfleet verify homie.{PARENT}          # PASS/FAIL per link: ENS ↔ 8004 ↔ AgentSeat ↔ PQ key ↔ attestation
pnpm audit-permissions --dao {DAO}            # recompute the permission matrix; compare sha256 with README

# 2. run the skill + validator in dry-run (no keys, no writes)
git clone https://github.com/everstrat/dao-lp-skills && cd dao-lp-skills
pnpm i
pnpm envelope-validate examples/intent-valid.json    --rpc $SEPOLIA_RPC --dao-config examples/dao.sepolia.json   # PASS
pnpm envelope-validate examples/intent-evil-recipient.json --rpc $SEPOLIA_RPC --dao-config examples/dao.sepolia.json  # E_SCHEMA

# 3. execute a pending agent proposal yourself after its veto window (any funded Sepolia EOA)
cast send {AGENT_SPP} "execute(uint256)" <proposalId> --rpc-url $SEPOLIA_RPC --private-key <yours>

# 4. contracts
cd agent-seat/contracts && forge test
```

## Transactions

| # | What | Network | Tx / address |
|---|---|---|---|
| 1 | DAO deploy (+ plugin installs, `updateStages`) | Sepolia | `TBD` |
| 2 | Admin uninstall (deployer loses all power) | Sepolia | `TBD` |
| 3 | 8004 `register` → `safeTransferFrom` to DAO | Sepolia | `TBD` |
| 4 | humanSPP: `setAgentWallet`, `setAgentKeys`, ENS records, PAUSE grant (Multisig 2-of-3 approval → timelock → execute) | Sepolia | `TBD` |
| 5 | `AgentSeat.propose` (happy path) | Sepolia | `TBD` |
| 6 | `agentSPP.execute` by random EOA → position NFT | Sepolia | `TBD` |
| 7 | Bypass attempt → `EnvelopeViolation` (failed) | Sepolia | `TBD` |
| 8 | PQ bit-flip → `BadPqSig` (failed; branch a only) | Sepolia | `TBD` / n/a |
| 9 | Guardian veto + failed execute | Sepolia | `TBD` |
| 10 | Guardian pause | Sepolia | `TBD` |
| 11 | Base Sepolia verifier `eth_call` block (branch b only) | Base Sepolia | `TBD` / n/a |
| 12 | Mainnet ENS mirror (optional) | Mainnet | `TBD` / not shipped |

Measured gas for `propose`: `TBD`. Measured gas for `execute`: `TBD`.

## Team
`TBD` (operator fills: names, roles, contacts).

## Narrative (3 sentences)

1. An AI agent holds a real seat in a live DeFi DAO and manages Uniswap v3 liquidity: Uniswap's own `liquidity-planner` skill now emits governance calldata instead of a deep link, and every position it mints has passed an on-chain condition that reads the pool's own TWAP and refuses anything outside limits the model can't change.
2. The agent is `homie.{PARENT}`, a name owned by the DAO rather than the agent, linked both ways to its ERC-8004 identity via ENSIP-25, and the place anyone finds its post-quantum public key, SSH host key and TEE attestation, so revoking or rotating the agent is one governance action that updates its name, keys and permissions together.
3. One command takes an operator from a funded wallet to a hosted agent that signs its proposals with a post-quantum key and can propose LP moves; any human guardian can veto or brake it, and every claim in this demo is a transaction or record you can verify yourself.
