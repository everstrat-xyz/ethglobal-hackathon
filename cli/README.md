# everfleet

CLI for running and checking an AgentSeat agent. Install from the root of the Git checkout with Node ≥ 20.19 and npm.

`up` asks for the DAO address, then saves the selected deployment with the profile. `pause` and `audit-permissions` default to the four-guardian Sepolia deployment, and `verify` defaults to the original Sepolia deployment. Use `--deployment` to supply a manifest explicitly.

```bash
npm install --global --install-links .
everfleet --help
```

| Command | Reads / writes | What it does |
|---|---|---|
| `verify [name]` | read | Starts from the ENS name and checks 17 links: ENS, ENSIP-25, ERC-8004, seat immutables, verifier bytecode, ML-DSA key, events. Exit 1 on any FAIL. `--agent-wallet` and `--pq-pk-hash` override the committed deployment for an agent brought up by `up`. |
| `audit-permissions [--dao 0x…]` | read, writes `docs/evidence/permissions.json` | Recomputes the permission matrix from chain, asserts the design invariants, prints a sha256. |
| `status [--host user@host]` | read | Reports the local SSH client's hybrid KEX support, the negotiated KEX to the VM, and a TLS probe of Venice (reported, no PQ claim). |
| `up [name] …` | interactive setup with no name in a terminal; `--dry-run` previews and `--arm` explicitly writes | Brings an agent up. |
| `down <name>` | writes | Erases the VM's data on the Aleph node and forgets the instance, which **stops billing**. |
| `pause --as <guardian> [--send --key-file F]` | dry-run by default | Simulates, then optionally sends, `GuardianRelay.pause()`. |

## `everfleet up`

Brings a fresh ENS identity through provisioning, a Hermes inference check, and the DAO seat's first on-chain PQ attestation. Once verification passes in a terminal, `everfleet up` opens interactive Hermes chat on the VM. Use `/exit` to return to your shell. Dry-runs and noninteractive invocations leave chat closed.

```bash
everfleet up              # enter the DAO address and the agent's .eth name
everfleet up --dry-run    # check availability and preview the steps
```

Run `everfleet up` in a terminal from any directory. The first run uses the `homie` profile and creates `~/.everfleet/homie/identity.key` with mode 0600. The CLI checks the name, prints the agent wallet address and an ETH estimate, and waits for one Ethereum Mainnet transfer. It refreshes the quote after the transfer and asks you to confirm. If you exit, run the same command to resume with the same wallet. The CLI checks for an existing profile in the current directory's `.everfleet` first. Use `--state-dir` to select a directory explicitly. Back up the identity key to retain control of the ENS name and Aleph account.

For a DAO not bundled with Everfleet, enter its deployment manifest path when prompted. The manifest must match the entered address and describe a configured AgentSeat, a DAO-owned ERC-8004 agent ID, and its ENSv2 name. Select the chain's RPC with `--rpc` if it differs from the Sepolia default. The profile keeps a copy of the validated public configuration for reruns and governance.

With an explicit profile name or a noninteractive shell, pass `--arm` to apply changes. For scripts, select the DAO with `--dao <address>` for a bundled deployment or `--deployment <file>` for a custom manifest, and supply `--ens`, `--venice-key-file`, and `--mainnet-max-eth` to approve the quoted budget and launch. To reuse an agent wallet, pass `--operator-key-file` with a mode-0600 raw hex key or the repository's Foundry JSON key format.

- **Ethereum Mainnet** uses an exact-output Uniswap v3 swap for the USDC deficit, with a Chainlink price check and a 1% swap limit. The transfer estimate includes gas and a 5% buffer for price and fee changes. Unspent ETH stays in the agent wallet. The wallet pays the one-year ENS fee, owns the name, and sets its Ethereum address record. The registration price cap defaults to 9 USDC and can be set with `--ens-max-usdc`.
- **Aleph Cloud** receives USDC from the same wallet. The CLI buys enough to meet the 24-hour minimum for the selected VM and other credit-funded resources on that wallet, then waits for the credit balance to update. The VM uses credits while it runs. Use `--host user@host` to use an existing server.
- **Venice** needs a user-supplied inference API key. Enter it once at the hidden prompt. The CLI verifies inference access and saves the key to the profile's mode-0600 `venice.key` for retries. Use `--venice-key-file` for an externally managed key. To replace the saved key, remove the profile's `venice.key` and rerun `everfleet up`. [Generate a Venice API key](https://docs.venice.ai/guides/getting-started/generating-api-key)
- **Sepolia** gas is needed for DAO setup after the VM and Hermes are running. If the VM needs a top-up, the CLI shows the test network, the VM wallet, and the exact shortfall. In a terminal it waits until the balance is sufficient, then continues. Scripts receive the same transfer instructions and exit with code 3. A funded `--dao-gas-sponsor-key-file`, `EVERFLEET_DAO_GAS_SPONSOR_KEY_FILE`, or existing Sepolia balance on the identity wallet can cover this automatically. [Sepolia faucets](https://ethereum.org/developers/docs/networks/#sepolia)

| # | Step | What it does | Skipped when |
|---|---|---|---|
| 1 | `preflight` | Check the DAO, hybrid SSH, ENS availability and Aleph pricing. Quote the ETH budget, verify the Venice key, swap ETH for USDC, register ENS and pay for Aleph credits. Dry-run checks are read-only. | never |
| 2 | `vm` | Generates an ed25519 key, uses `--host` or runs `aleph instance create` (image `ubuntu26`, size `1vcpu-2gb`), requests start, and polls `show --verbose` for networking. The identity key signs for Aleph via the local CLI's environment. | host is in state |
| 3 | `tee` | Records `tee: none`. SEV-SNP verification is not implemented. | recorded |
| 4 | `ssh` | Pins the host key and verifies the required KEX. If the VM's IPv6 route is unavailable, the CLI discovers its mapped IPv4 SSH port from Aleph. | never |
| 5 | `bootstrap` | Unpacks `keyd`, installs a checksum-pinned Node, `npm ci`; installs Hermes non-interactively at a pinned commit (installer pinned by checksum); writes the Venice provider config, the Everhomie persona (`vm/hermes/SOUL.md`) and the `dao-liquidity-planner` skill into `/opt/hermes-home`; writes `hermes-run`. | `keyd`, `hermes-run` and `hermes` exist |
| 6 | `keygen` | `keyd init` in the VM: secp256k1 wallet and ML-DSA-44 key. Only public values come back. | never (idempotent) |
| 7 | `venice` | Sends the inference key over stdin, probes Venice, then installs it at `/run/keyd/venice` on tmpfs. | matching key present on VM |
| 8 | `agent` | Smoke test on the VM: `hermes-run` must answer `READY` through Venice and the skill must be installed. | never |
| 9 | `identity` | Confirms the ERC-8004 identity is DAO-owned. It does not register new identities. | never |
| 10 | `fund` | Uses a funded sponsor or waits for a transfer to the VM wallet. The minimum balance is the gas float (`--float`, default 0.01 ETH) or the fee cap for the first PQ attestation, whichever is higher. | wallet already holds the required float |
| 11 | `governance` | Checks the profile wallet's Multisig membership, asks for confirmation, and creates the humanSPP proposal. The VM signs only its wallet consent. The CLI shows funding instructions if the guardian needs gas and stops with exit 3 after creating the proposal. | seat already bound to the VM's keys |
| 12 | `relay` | A guardian transaction: `GuardianRelay.setAgentWallet`, so the agent can self-pause. | relay already lists the wallet |
| 13 | `attest` | The VM signs a digest with ML-DSA; the agent wallet sends `attestPQ`. Then `verify` runs. | `PQAttested` already logged |

Every step reads the truth (chain, VM or state file) before acting, so `up` can be re-run after any failure or after the proposal executes. State lives in `.everfleet/<name>/state.json` and holds public data only.

Exit codes are 0 for success, 1 for failure, 2 for usage, and 3 when funding, ENS registration, or DAO action is pending.

| Flag | Default | |
|---|---|---|
| `--kex` | `mlkem768x25519-sha256` | The only algorithm offered to the VM. The client needs OpenSSH ≥ 9.9. |
| `--allow-sntrup` | off | Accept `sntrup761x25519-sha512@openssh.com` (hybrid, but not ML-KEM) when the client lacks ML-KEM. |
| `--host-key-fingerprint` | trust on first use | `SHA256:…` to pin. Nothing attests the host key without a TEE. |
| `--ens-rpc` | `$ENS_RPC` or public Ethereum RPC | Ethereum Mainnet endpoint for the agent identity. `--rpc` still selects the Sepolia DAO endpoint. |
| `--mainnet-max-eth` | interactive confirmation | Approves a maximum quoted Mainnet budget in ETH for a scripted launch. |
| `--dao-gas-sponsor-key-file` | identity wallet | Mode-0600 key file for a wallet authorized to fund the VM wallet on the DAO chain. |
| `--port`, `--float`, `--state-dir`, `--image`, `--size`, `--rpc`, `--deployment` | | |

### Security properties

- The SSH client offers one KEX, so it fails rather than downgrades, and the negotiated name is read back from `ssh -v`.
- The DAO transaction key, ML-DSA seed, and runtime copy of the Venice key live in a 0700 tmpfs directory. The ENS identity key signs Ethereum transactions on the operator machine and is supplied to the local Aleph process through its environment.
- **No TEE.** The VM operator can read the agent's keys and the Venice key. `tee: none` is recorded.
- `ops/governance.sh` signs with the local guardian key file and gives the signed transaction to Foundry for broadcast. The private key stays out of argv.

### What is verified

Rehearsed against a Sepolia fork with a local `sshd` standing in for the VM: [`docs/evidence/up-fork-rehearsal.md`](../docs/evidence/up-fork-rehearsal.md). `keyd`'s address, EIP-712 consent signature and signed transactions are tested byte-for-byte against `cast`, and its ML-DSA signature is accepted by the live Sepolia verifier.

The Ethereum Mainnet fork rehearsal registered a new ENS name, deployed its wallet-owned resolver, and verified the address record. The Sepolia fork ran the DAO approvals, relay update, and real ML-DSA attestation with a simulated VM and Venice connection. Final verification passed 17/17 checks. The native Aleph CLI also returned live pricing and built an instance creation message in dry-run mode.

An earlier local Hermes run validated an intent against the live Sepolia envelope (V1–V6 pass). The live Aleph VM bootstrapped over ML-KEM SSH and Hermes responded through Venice. Live DAO setup is pending.

### Running it for real

- Install the Aleph Cloud CLI and use OpenSSH ≥ 9.9 for ML-KEM. The host also needs Bash, `tar`, and `base64` to bootstrap the VM, plus Foundry's `cast` and `jq` for DAO transactions. [Aleph CLI installation](https://docs.aleph.cloud/devhub/sdks-and-tools/aleph-cli/)
- In a terminal, `everfleet up` asks to sign with the profile wallet if it is a current guardian. Use `--guardian-key-file` to choose another guardian or authorize signing in a script. For standalone governance commands, set `DEPLOYMENT_FILE` to the profile's `state.json` or the matching deployment manifest, and set `RPC` when needed. Once guardians execute the proposal, rerun `up` to finish the relay update and attestation.
- Run `everfleet down <name>` to erase a VM and end its billing. Use the same key-file flag if you supplied one to `up`. The Ethereum ENS name and wallet can be reused for a replacement VM.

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
