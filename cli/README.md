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
| `down <name>` | writes | Erases the VM's data on the Aleph node and forgets the instance, which **stops billing**. |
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
| 2 | `vm` | Generates an ed25519 key; uses `--host`, or runs `aleph instance create` (image `ubuntu26`, size `1vcpu-2gb`), `start`, then polls `show --verbose` for the VM's IPv6. The operator key is the Aleph account, passed to `aleph` in its environment. **This is where money is spent.** | host is in state |
| 3 | `tee` | Records `tee: none`. SEV-SNP verification is not implemented. | recorded |
| 4 | `ssh` | Pins the host key, then proves the negotiated KEX equals the required one. | never |
| 5 | `bootstrap` | Unpacks `keyd`, installs a checksum-pinned Node, `npm ci`; installs Hermes non-interactively at a pinned commit (installer pinned by checksum); writes the Venice provider config, the Everhomie persona (`vm/hermes/SOUL.md`) and the `dao-liquidity-planner` skill into `/opt/hermes-home`; writes `hermes-run`. | `keyd`, `hermes-run` and `hermes` exist |
| 6 | `keygen` | `keyd init` in the VM: secp256k1 wallet and ML-DSA-44 key. Only public values come back. | never (idempotent) |
| 7 | `venice` | Sends the Venice key over stdin to `/run/keyd/venice` (tmpfs), then probes the API from the VM. | key present on VM |
| 8 | `agent` | Smoke test on the VM: `hermes-run` must answer `READY` through Venice and the skill must be installed. | never |
| 9 | `identity` | Confirms the ERC-8004 identity is DAO-owned. It does not register new identities. | never |
| 10 | `fund` | Sends the gas float (`--float`, default 0.01 ETH; `attestPQ` is ~13M gas, so check the gas price: about 0.00003 ETH at 0.002 gwei) to the agent wallet. | balance ≥ float |
| 11 | `governance` | Runs `ops/governance.sh identity`: creates the humanSPP proposal (wallet consent signed in the VM, seat swap, keys, ENS key records). **Stops with exit 3** until humans execute it. | seat already bound to the VM's keys |
| 12 | `relay` | A guardian transaction: `GuardianRelay.setAgentWallet`, so the agent can self-pause. | relay already lists the wallet |
| 13 | `attest` | The VM signs a digest with ML-DSA; the agent wallet sends `attestPQ`. Then `verify` runs. | `PQAttested` already logged |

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

Also verified: Hermes with this exact config and persona, in a throwaway home, answered through Venice and ran the skill's validator against the live Sepolia envelope (V1–V6 pass). The Aleph flow is tested against a fake `aleph` CLI, using the flags from Aleph's CLI documentation.

Not verified: a real Aleph instance (no funded account yet), `bootstrap.sh` on a real VM, ML-KEM (needs OpenSSH ≥ 9.9 on the operator side).

### Keys and money: nothing of yours is used

- **Operator wallet.** `up` generates a throwaway wallet for each agent at `.everfleet/<name>/operator.key` (mode 0600, git-ignored). If it is short of funds, `up` prints its address and what to send, then exits 3. Rerun the same command once funded. Keep the key until you have run `down` and recovered leftovers. `--operator-key-file` lets you use your own key instead; it is never the default.
- **Venice key.** Taken from `--venice-key-file`, then `$VENICE_API_KEY`, then a hidden prompt in a terminal. It is checked against Venice **before** any VM is created, then pushed to the VM over stdin. Nothing is read from `~/.hermes` or any other tool's config.
- **Guardian key.** Creating the grant proposal and `GuardianRelay.setAgentWallet` need a Multisig member, which the throwaway wallet is not. Pass `--guardian-key-file`, or `up` stops with exit 3 and the exact action a guardian must take.
- **What the wallet pays for.** Sepolia gas and the agent wallet's float (ETH, from any faucet), and the Aleph VM (ALEPH tokens or credits on Ethereum; `up` cannot check that balance). I have not found a way to pay Venice from a wallet, so its key stays yours to supply.

### Running it for real

- Run `up` from a machine with **glibc ≥ 2.38** (the `aleph` binary needs it) and **OpenSSH ≥ 9.9** (ML-KEM). A current Ubuntu 26.04 or macOS machine works.
- Fund the generated operator wallet as described above. `aleph instance price --size 1vcpu-2gb` shows the VM cost.
- Run `everfleet down <name>` when you are done, or the instance keeps billing.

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
