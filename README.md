# Everstrat — agentic DAO member ("AgentSeat")

ETHGlobal **Agentic Markets** (async, hacking 3–10 Dec 2026, submissions close 6 Dec). Track: **Ship a Feature**, extending the live Everstrat product.

An AI agent with a real DAO seat: it proposes Uniswap v3 liquidity moves, and an on-chain envelope it cannot change decides what executes.

## Status (Sepolia, 6 Dec 2026)

The DAO, both proposal pipelines, the envelope, the ML-DSA-44 verifier, the agent's ERC-8004 identity and its ENS name are live and DAO-owned. Two governance proposals finish the wiring: **P1** (repairs the human pipeline) has 1 of 2 guardian approvals, and **H1** (agent wallet, keys, seat swap) follows it. Until both execute, the agent cannot propose. Both ran end to end on a Sepolia fork, after which `everfleet verify` passes 17/17 and the permission audit has no red row (`design/artifacts/human-pipeline.json`).

| Contract | Address |
|---|---|
| DAO (Aragon OSx 1.4) | `0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E` |
| Human pipeline: SPP (Multisig 2-of-3 stage → 10-min timelock stage) | `0x0012d4db1a774accfebed040d87f7dc82fa8a373` |
| Multisig plugin (3 guardians, 2 approvals) | `0x74aB64373CEc06C74Ff7b7c0613F97d147a5551E` |
| Agent pipeline: SPP (5-min guardian veto stage) | `0x82A9dA2412b110F021bd0d9f03d315Ecb0A594FF` |
| `AgentSeat` (verified on Blockscout) | `0x440222fF586178f5C531b08907CA926000fce620` |
| `EnvelopeCondition` on `(DAO, agentSPP, EXECUTE)` | `0xeccf081d72E4E36f570B9da0660125eD7A5cf849` |
| `ExecMeter` | `0xa70444E16dDe163fd38487119724fc491Eb33fAc` |
| `GuardianRelay` | `0x27eCA5d2c7a4436cf7A88A995702167fc06499aA` |
| ML-DSA-44 verifier (eth-act/ml-dsa-fv runtime, 5,289 bytes) | `0x4d1582b45f4aa77b2987132edc99cc4857b1b722` |
| ERC-8004 identity (canonical registry), agentId **11998**, owner = DAO | `0x8004A818BFB912233c491871b3d84c89A494BD9e` |
| ENS (v2): `everstrat-agents.eth`, `homie.everstrat-agents.eth`, owner = DAO | resolver `0xC84CBB3b4e6011EE61398bA3016a8D99999802fA` |

All addresses: `design/artifacts/deployment.json`. ENS nodes and transactions: `design/artifacts/ens.json`. Human-pipeline diagnosis and transactions: `design/artifacts/human-pipeline.json`.

## What passes

| Check | Result |
|---|---|
| `forge test` (`repo/agent-seat/contracts`) | 87 passed, 1 skipped |
| `node --test skills/dao-liquidity-planner/test/` (`repo/dao-lp-skills`) | 21 passed |
| Validator V1–V6 on `examples/intent-valid.json`, V3 = `eth_call` to the live `EnvelopeCondition` | exit 0 |
| Validator on `examples/intent-evil-recipient.json` | `E_RECIPIENT`, exit 1 |
| ML-DSA-44 signature from the agent key against the live verifier (`eth_call`) | valid → `1`, one bit flipped → `0`; 13,133,448 gas estimated |
| `everfleet verify homie.everstrat-agents.eth`, live | 10/17: ENS, ENSIP-25, 8004 owner, seat immutables, verifier code, relay; the other 7 wait on P1/H1 and the first `attestPQ` |
| Same, on a Sepolia fork after P1 + H1 + one `attestPQ`/`propose` | 17/17; `attestPQ` 13,171,104 gas, `propose` 3,583,988 gas |

## Not built

- `everfleet up` runs as a dry-run only: no Aleph credentials or CLI exist on the operator host. So there is no agent VM, no SSH host key, no TEE attestation and no negotiated `mlkem768x25519-sha256` session. The agent keys sit in a 0600 file on the operator host.
- No Uniswap position minted on Sepolia yet, and no live negative transactions (envelope bypass, veto, pause): they need H1 executed.
- Mainnet governance migration (`Migrate.s.sol`), the Everstrat strategy adapter, the Safe-batch adapter and a mainnet ENS mirror.

## Run it

Node ≥ 20 and a Sepolia RPC. No packages to install.

```bash
git clone https://github.com/everstrat-xyz/ethglobal-hackathon && cd ethglobal-hackathon
export SEPOLIA_RPC=https://ethereum-sepolia-rpc.publicnode.com

cd repo/agent-seat
pnpm everfleet verify homie.everstrat-agents.eth   # or: node scripts/everfleet/index.mjs verify …  (PASS/FAIL per link, exit 1 on any FAIL)
pnpm audit-permissions --dao 0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E   # writes design/artifacts/permissions.json, prints sha256
pnpm everfleet status                              # SSH KEX + Venice TLS group probe
pnpm everfleet up --dry-run                        # remaining Aleph steps

cd ../dao-lp-skills
node --test skills/dao-liquidity-planner/test/
node skills/dao-liquidity-planner/scripts/validate.mjs examples/intent-valid.json examples/dao.sepolia.json --rpc $SEPOLIA_RPC

cd ../agent-seat/contracts && forge test           # Foundry
```

`permissions.json` changes when P1 and H1 execute: the live audit lists 4 FAIL rows until then: two ROOT rows (the PSP still holds ROOT from the Admin uninstall), the retired seat's `CREATE_PROPOSAL`, and the missing humanSPP grant on the Multisig.

## Limits

- The envelope is one permission condition on `(DAO, agentSPP, EXECUTE)`, evaluated at execution against live pool state. The agent holds no owner key and cannot change its limits, name or keys.
- The Multisig plugin holds `EXECUTE` on the DAO, so 2 of 3 guardians can act without the timelock. P1 uses that path because the human pipeline could not create proposals.
- `GuardianRelay` authorises veto, pause, unpause and agent-wallet rotation through the guardian condition. The DAO's grants on the relay are not consulted, so rotation of the relay's agent wallet is a guardian transaction, not part of a DAO batch.
- Timings are demo values: veto window 5 min, timelock 10 min, Multisig approval window 3 days (after P1).

## Residual risk

> **What our PQ layer does and does not protect.** Agent proposals require two signatures, secp256k1 (the Ethereum transaction) AND ML-DSA-44 (FIPS 204). The ML-DSA signature is verified on-chain in a separate `attestPQ` transaction by formally verified bytecode with a proved gas bound, and `propose` reverts unless a fresh, unconsumed approval for that exact digest exists. An adversary who breaks ECDSA, for example by recovering the agent's key from a public key every transaction exposes, still cannot create an agent proposal without the ML-DSA key. Both agent keys are generated and stored on the operator host, not in a TEE, so whoever controls that host controls both. No agent host is deployed yet, so no SSH session or inference key is protected by a hybrid KEX today. **Everything else is classical:** Ethereum accounts and transaction inclusion, the guardian keys who veto, pause and govern, ENS ownership, SSH authentication, and the TLS to our inference provider. An adversary with a cryptographically relevant quantum computer who targets a guardian key controls governance regardless of the agent's PQ key. This is a **hybrid** system, not a "quantum-proof" one, and a migration rehearsal for Ethereum's PQ roadmap (EF "Lean Ethereum", ~2029).

## Read in this order

| File | What it is |
|---|---|
| `design/DESIGN.md` | Build contract: architecture, contracts, envelope rules, permission matrix, PQ decision tree, ENS spec, threat model. |
| `design/SUBMISSION.md` | ETHGlobal form answers, real-vs-simulated table, transactions. |
| `design/BUILD-TICKETS.md` | Ticket index and timeline. |
| `design/OWN-NOTES.md` | Operator notes and revision history. |
| `repo/agent-seat/` | Contracts, deploy script, `everfleet`, `scripts/ops/` (governance and ENS runbooks). |
| `repo/dao-lp-skills/` | The `dao-liquidity-planner` skill, compiler and validator. |
