# ETHGlobal Agentic Markets — submission pack

> Every figure below comes from a Sepolia transaction, an `eth_call`, or a fork run, as labelled. Rows for work that did not ship are absent.

## Project name
**Everhomie** (by Everstrat; on-chain component: `AgentSeat`)

## Tagline (one line)
An AI agent with a real DAO seat: it proposes Uniswap v3 liquidity moves, and an on-chain envelope it cannot change decides what executes.

## Track
**Ship a Feature**. We extend Everstrat, our live ETH-denominated LP protocol on Ethereum mainnet, whose agent until now could only queue off-chain suggestions for humans.

## Description (≤250 words)

Everstrat runs Uniswap v3 liquidity strategies for an ETH vault on mainnet under one rule: "the model can choose; it can never steal". This project enforces that rule in a contract.

The agent gets a seat in an Aragon OSx DAO on Sepolia. It proposes through its own contract, `AgentSeat`, which checks its ERC-8004 identity and a post-quantum ML-DSA-44 signature over the exact actions, verified on-chain by formally verified bytecode. Guardians have a veto window; after it, anyone can execute. Execution is gated by `EnvelopeCondition`, an Aragon permission condition that decodes the batch and checks it against live chain state: allowlisted pool, recipient = DAO, tick width, centre vs the pool's own TWAP, a calm guard against spot manipulation, and a 24h budget meter. The agent cannot change these limits; only the human pipeline (Multisig approval + timelock) can.

Uniswap's own `liquidity-planner` skill now emits governance calldata instead of a deep link. The model fills a strict intent schema with no free addresses; a validator asks the real on-chain condition before anything is signed.

The agent's name, `homie.everstrat-agents.eth`, is owned by the DAO on ENSv2 and linked to its ERC-8004 identity via ENSIP-25. It publishes the agent's ML-DSA public key and the addresses of its seat and envelope.

`everfleet verify` starts from the name and recomputes every identity and key link from chain.

## Sponsor: Uniswap Foundation (≤120 words)

We extended Uniswap's own AI skill, `liquidity-planner`, so a DAO can let an agent manage v3 liquidity without trusting it. Steps 1–7 (pool, TWAP, range, fee tier) are kept; the output stage now compiles a governance proposal of `NonfungiblePositionManager` calls instead of an app link. An on-chain condition reads the pool's TWAP and `slot0` at execution and rejects out-of-range, off-centre or wrong-recipient mints. The skill lives in a lean MIT package that vendors the upstream skills verbatim at a pinned commit, with attribution. The same intent format also compiles `StrategyManager` add/remove proposals. The validator's on-chain gate is an `eth_call` to the live Sepolia `EnvelopeCondition`, which returns true for the example WETH/USDC 0.05% mint; a non-DAO recipient is refused before the chain is asked.

## Sponsor: ENS (≤120 words)

`homie.everstrat-agents.eth` is registered on Sepolia ENSv2 and owned by the DAO: the 2LD token, our subregistry and our resolver are all held by the DAO, and the registering EOA kept no roles. The agent cannot rename or re-key itself. An ENSIP-25 `agent-registration[0x0001000003aa36a714…][11998]` record links the name to its ERC-8004 identity, whose owner is the same DAO, and text records publish the agent's ML-DSA-44 public key, its hash, and the seat and envelope addresses. Clients read through the Universal Resolver. `everfleet verify homie.everstrat-agents.eth` starts from the name alone and checks that the published key hashes to the key the seat enforces.

## What is real / what is simulated

| Component | Status | Evidence |
|---|---|---|
| Aragon DAO, human SPP (Multisig 2-of-3 → 10-min timelock), agent SPP (5-min guardian veto), `AgentSeat`, `EnvelopeCondition`, `ExecMeter`, `GuardianRelay` | **Real, Sepolia** | DAO `0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E`; `evidence/deployment.json`; `evidence/permissions.json` sha256 `f531ff15f231f3e538c659fdfa83ddea44175e32e161f2fc70a0d95f29b1dc85` (4 FAIL rows until P1/H1 execute) |
| Human pipeline repair (P1) and agent identity batch (H1) | **P1 on Sepolia, 1 of 2 approvals; H1 fork-tested** | `evidence/human-pipeline.json` |
| ML-DSA signature on agent proposals | **Enforced on-chain by `AgentSeat` (branch a)**: ML-DSA-44 verified by proved bytecode in `attestPQ`, consumed by `propose`. Live verifier answers 1 / 0 for valid / bit-flipped signatures; first live `attestPQ` follows H1 | verifier `0x4d1582b45f4aa77b2987132edc99cc4857b1b722`; fork: `attestPQ` 13,171,104 gas, `propose` 3,583,988 gas |
| ERC-8004 identity | **Real, Sepolia, canonical registry** | `0x8004A818BFB912233c491871b3d84c89A494BD9e`, agentId `11998`, `ownerOf` = DAO |
| ENS name + records | **Real, Sepolia ENSv2, DAO-owned** | `homie.everstrat-agents.eth`, `evidence/ens.json` |
| Envelope validator, V3 against the live condition | **Real, Sepolia (`eth_call`)** | `examples/intent-valid.json` exit 0; `intent-evil-recipient.json` `E_RECIPIENT` |
| Venice TLS | Probed and reported; no PQ claim. The operator host's OpenSSL 3.0 cannot offer `X25519MLKEM768` | `everfleet status` output |
| Pool on Sepolia | Real pool WETH/USDC 0.05% `0x3289680dd4d6c10bb19b899729cda5eef58aeff1`, observation cardinality 900; no warm-up needed | `evidence/g2-g3.json` |
| Timings | Demo values (veto window 5 min, timelock 10 min) | stage config on-chain |

## Setup a judge can run

```bash
git clone https://github.com/everstrat-xyz/ethglobal-hackathon && cd ethglobal-hackathon
export SEPOLIA_RPC=https://ethereum-sepolia-rpc.publicnode.com    # Node >= 20, no install step for verify

# 1. verify everything from the name (read-only)
cd cli
node src/index.mjs verify homie.everstrat-agents.eth       # PASS/FAIL per link: ENS ↔ ENSIP-25 ↔ 8004 ↔ AgentSeat ↔ PQ key ↔ events
node src/index.mjs audit-permissions --deployment ../deployments/sepolia-original.json --dao 0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E   # recompute the permission matrix, print sha256

# 2. the skill and validator (no keys, no writes)
cd ../skill
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-valid.json examples/dao.sepolia.json --rpc $SEPOLIA_RPC          # PASS, exit 0
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-evil-recipient.json examples/dao.sepolia.json --rpc $SEPOLIA_RPC # E_RECIPIENT, exit 1

# 3. contracts (Foundry)
cd ../contracts && forge test
```

## Transactions

| # | What | Network | Tx / address |
|---|---|---|---|
| 1 | DAO deploy (`createDao`), plugin prepares, install batch with `updateStages` | Sepolia | `0x59c36ae5a272379c00a3e3616c36c5e0c301eaa481e21d4c54ac33a3fc1b2598`, batch `0x3f96264827809132a2aaa841c470413b09b189f0c5a24c744d80a2220ccacfdb` |
| 2 | Admin uninstall (deployer loses all power) | Sepolia | `0x5ff14c57efcc833486df2d30c346a948d5cdece2b84cbf305ec49016b9182f74` |
| 3 | 8004 `register` → transfer to DAO | Sepolia | `0x8dd1ed3c1107064fea3bfbd242c35c9a2a32dd4c2119040dbf979effb9344789` → `0x9c88c00ebdc7671fcd950d4a4540942df49d2c961a56b49aa246b99cb986453d` |
| 4 | ML-DSA-44 verifier deploy | Sepolia | `0x7e0409194c0d9bb2d395c3d33414e2497e7e4cfaf1923eeee22fb325f51a5b4d` |
| 5 | `AgentSeat` deploy (points at the verifier above) | Sepolia | `0x1ccf17797b9ca25583651c4e6f6a118b68f6a7e8d85bdb417b2fe0b1314281ab` |
| 6 | `GuardianRelay.setAgentWallet` (agent self-pause right), by a guardian | Sepolia | `0x9259d92e333805705842783ff6f1e6f1124c8736a3e7ef9f930d57a5d2630d48` |
| 7 | P1: Multisig proposal repairing the human pipeline, created + approved 1 of 2 | Sepolia | `0x7d9c55b9c16b9b4f08231087116096761a9d63d3a56b17406a0f363d1b4e1afc` |
| 8 | ENSv2: commit, register `everstrat-agents.eth`, mint `homie` to the DAO, records, hand-off to the DAO | Sepolia | register `0x256c1dce1e2ae0ead097ea49291dfa9878000a4df9eb32f439b651d6c29f848b`, records `0x257d01fd25cc77e3366ed4667f45cbcc1fbd66701eb657455f015e6b7767fcb8`; all 14 in `evidence/ens.json` |

Measured gas on a Sepolia fork: `attestPQ` 13,171,104; `propose` 3,583,988.

## Team
`TBD` (operator fills: names, roles, contacts).

## Narrative (3 sentences)

1. **(Uniswap)** An AI agent holds a seat in a DAO and manages Uniswap v3 liquidity: Uniswap's own `liquidity-planner` skill now emits governance calldata instead of a deep link, and every mint it proposes must pass an on-chain condition that reads the pool's own TWAP and refuses anything outside limits the model can't change.
2. **(ENS)** The agent is `homie.everstrat-agents.eth`, a DAO-owned ENSv2 name linked to its ERC-8004 identity via ENSIP-25 and publishing its post-quantum public key, so one governance action revokes or rotates its name, keys and permissions together.
3. **(Both)** The agent signs every proposal with ML-DSA-44 as well as its Ethereum key, the chain verifies both, and any human guardian can veto or brake it.
