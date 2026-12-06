# everfleet

CLI for running and checking an AgentSeat agent. Node ≥ 20, no dependencies for `verify`, `audit-permissions`, `status` and `pause`.

```bash
cd cli
export SEPOLIA_RPC=https://ethereum-sepolia-rpc.publicnode.com   # optional; this is the default
node src/index.mjs <command>        # or: npm run everfleet -- <command>
```

| Command | Reads / writes | What it does |
|---|---|---|
| `verify [name]` | read | Starts from the ENS name and checks 17 links: ENS, ENSIP-25, ERC-8004, seat immutables, verifier bytecode, ML-DSA key, events. Exit 1 on any FAIL. `--agent-wallet` and `--pq-pk-hash` override the committed deployment for an agent brought up by `up`. |
| `audit-permissions [--dao 0x…]` | read, writes `docs/evidence/permissions.json` | Recomputes the permission matrix from chain, asserts the design invariants, prints a sha256. |
| `status [--host user@host]` | read | Reports the local SSH client's hybrid KEX support, the negotiated KEX to the VM, and a TLS probe of Venice (reported, no PQ claim). |
| `up <name> [--arm] …` | dry-run by default; `--arm` writes | Brings an agent up. See below. |
| `pause --as <guardian> [--send --key-file F]` | dry-run by default | Simulates, then optionally sends, `GuardianRelay.pause()`. |

## `everfleet up`

Takes a funded wallet to an agent that has made its first on-chain PQ attestation.

```bash
cd cli/vm && npm ci && cd ..                                    # once: keyd's dependencies
node src/index.mjs up homie \
  --operator-key-file ~/keys/operator.json \                    # funded guardian; Foundry JSON or bare 0x hex, mode 0600
  --venice-key-file   ~/keys/venice.key \                       # mode 0600
  --host root@<vm-address>                                      # omit to create an Aleph instance with the aleph CLI
# add --arm to execute. Without it, only preflight and read-only probes run and the plan is printed.
```

| # | Step | What it does | Skipped when |
|---|---|---|---|
| 1 | `preflight` | Chain id, operator balance, SSH client has a hybrid KEX, key-file permissions, VM source, ERC-8004 identity owned by the DAO. | never |
| 2 | `vm` | Generates an ed25519 key; uses `--host`, or runs `aleph instance create`. | host is in state |
| 3 | `tee` | Records `tee: none`. SEV-SNP verification is not implemented. | recorded |
| 4 | `ssh` | Pins the host key, then proves the negotiated KEX equals the required one. | never |
| 5 | `bootstrap` | Unpacks `keyd`, installs a checksum-pinned Node, `npm ci`, installs Hermes, writes `hermes-run`. | `keyd` and `hermes-run` exist |
| 6 | `keygen` | `keyd init` in the VM: secp256k1 wallet and ML-DSA-44 key. Only public values come back. | never (idempotent) |
| 7 | `venice` | Sends the Venice key over stdin to `/run/keyd/venice` (tmpfs), then probes the API from the VM. | key present on VM |
| 8 | `identity` | Confirms the ERC-8004 identity is DAO-owned. It does not register new identities. | never |
| 9 | `fund` | Sends the gas float (`--float`, default 0.01 ETH; `attestPQ` is ~13M gas, so check the gas price: about 0.00003 ETH at 0.002 gwei) to the agent wallet. | balance ≥ float |
| 10 | `governance` | Runs `ops/governance.sh identity`: creates the humanSPP proposal (wallet consent signed in the VM, seat swap, keys, ENS key records). **Stops with exit 3** until humans execute it. | seat already bound to the VM's keys |
| 11 | `relay` | A guardian transaction: `GuardianRelay.setAgentWallet`, so the agent can self-pause. | relay already lists the wallet |
| 12 | `attest` | The VM signs a digest with ML-DSA; the agent wallet sends `attestPQ`. Then `verify` runs. | `PQAttested` already logged |

Every step reads the truth (chain, VM or state file) before acting, so `up` can be re-run after any failure or after the proposal executes. State lives in `.everfleet/<name>/state.json` and holds public data only.

Exit codes: 0 ok, 1 failed, 2 usage, 3 waiting on humans.

| Flag | Default | |
|---|---|---|
| `--kex` | `mlkem768x25519-sha256` | The only algorithm offered to the VM. The client needs OpenSSH ≥ 9.9. |
| `--allow-sntrup` | off | Accept `sntrup761x25519-sha512@openssh.com` (hybrid, but not ML-KEM) when the client lacks ML-KEM. |
| `--host-key-fingerprint` | trust on first use | `SHA256:…` to pin. Nothing attests the host key without a TEE. |
| `--port`, `--float`, `--state-dir`, `--image`, `--size`, `--rpc`, `--deployment` | | |

### Security properties

- The SSH client offers one KEX, so it fails rather than downgrades, and the negotiated name is read back from `ssh -v`.
- Keys are generated in the VM and live in a 0700 tmpfs directory (`bootstrap.sh` refuses a non-tmpfs `/run`). Neither the Venice key nor any private key appears in argv, logs or the state file. The operator key signs in-process, so it is not passed to `cast` either.
- **No TEE.** The VM operator can read the agent's keys and the Venice key. `tee: none` is recorded.
- `ops/governance.sh` still passes the operator key to `cast send --private-key`, so it is visible in `ps` on the operator machine while a proposal is created.

### What is verified

Rehearsed against a Sepolia fork with a local `sshd` standing in for the VM: [`docs/evidence/up-fork-rehearsal.md`](../docs/evidence/up-fork-rehearsal.md). `keyd`'s address, EIP-712 consent signature and signed transactions are tested byte-for-byte against `cast`, and its ML-DSA signature is accepted by the live Sepolia verifier.

Not verified: Aleph provisioning, `bootstrap.sh`, the Hermes install and its Venice configuration, ML-KEM (needs OpenSSH ≥ 9.9 on the operator side).

## Layout

| Path | |
|---|---|
| `src/` | The CLI: `index.mjs`, `verify.mjs`, `audit.mjs`, `chain.mjs` (JSON-RPC and ABI helpers, no deps), `up/` |
| `vm/` | Runs on the VM: `keyd.mjs` (keys, consent, PQ signing, tx sending), `bootstrap.sh` |
| `ops/` | `governance.sh` (P1, H1, approve, advance), `ens.sh` (ENSv2 registration and records) |
| `config/` | `sepolia.json`, generated by `scripts/gen-config.ts` from Aragon's config package |
| `scripts/` | Build-time helpers: config generation, PQ test fixtures, tx tables (Node ≥ 22.18) |

## Tests

```bash
npm test               # CLI, up pipeline, keyd (needs `cd vm && npm ci`); Node 20 is enough
npm run test:scripts   # the .ts helpers; Node ≥ 22.18
```
