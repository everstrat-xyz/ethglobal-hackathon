# Operator notes (internal)

The architecture sketch predates `design.md`; where they differ, `design.md` holds.

## Verified facts (2026-12-05)
- Event: ETHGlobal *Agentic Markets*, async, hacking 3–10 Dec, **submission due 6 Dec**, judging to 10 Dec. Tracks: From Scratch / Extend Open Source / Ship a Feature. Max 3 sponsor SDKs, teams 1–5. Prizes: Uniswap Foundation $5,000, ENS $5,000, Hedera, Tachi, ParticleCS.
- Uniswap tweet (01.12): "full stack platform for onchain finance: v2, v3 and v4 contracts, developer tools, APIs and Unichain".
- ENS tweet (01.12): "ENS is the universal pointer… give the agents you build **a name, a reputation, and a place to be found**."
- ENSIP-25 exists: `agent-registration[<ERC-7930 registry>][<agentId>]` text record; ERC-8004 mainnet registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`; example ERC-7930 encoding `0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432`.
- ENS docs `/building-with-ai`: llms.txt, Context7 MCP, ENS MCP by Namespace, ENSv2 readiness guide (ENSv2 live on mainnet).
- Aragon OSx v1.4.0 deployed on Sepolia (DAOFactory `0xB815791c233807D39b7430127975244B36C19C8e`; AddresslistVoting, Multisig, TokenVoting, **StagedProposalProcessor** repos all present). Primitive set: `grantWithCondition`, `IPermissionCondition`, `ExecuteSelectorCondition`, `SafeOwnerCondition`, `RuledCondition`, SPP.
- Aleph Cloud CLI: `curl -fsSL https://apt.aleph.im/install.sh | sudo bash && apt install aleph-cli`; `aleph account create`, `aleph credit`, `aleph instance create --image ubuntu26 --size 1vcpu-2gb --ssh-pubkey-file`, `aleph instance logs`, `aleph instance list`; IPv6 public by default, IPv4 only via port-forward/custom domain; confidential = AMD SEV, needs `sevctl` + encrypted disk + IPFS (heavy → optional).
- Uniswap v3 Sepolia: factory `0x0227628f3F023bb0B980b67D528571c95c6DaC1c`, NPM `0x1238536071E1c677A632429e3655c799b22cDA52`, UniversalRouter `0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b`, WETH `0xfff9976782d46cc05630d1f6ebab18b2324d6b14`.
- Uniswap AI skills repo `Uniswap/uniswap-ai` MIT; `liquidity-planner` Steps 1–7 = intent→pool→TVL→metrics→range; Step 8 = deep link; Step 9 = open browser.
- PQC: FIPS 203/204/205 Aug 2024. EF Lean Ethereum, 2029 target, pq.ethereum.org; Google ~1,200 logical qubits. Fireblocks ML-DSA-44 EVM verifier **1.23M gas** (was 8.09M); pure-Solidity ML-DSA-65 = **163M gas** (>36M block gas) → L1 single-tx full verify not viable; SPHINCS+ ~127k gas but 17–50KB signatures; optimistic verifier ~295k submit (PoC). Base Sepolia has a live MLDSAVerifier `0xe42C6eF5b71834930faC33780bE730F7112a3a6B` (ML-DSA-65).
- OpenSSH ≥9.9 has `mlkem768x25519-sha256` KEX; fingerprint-pin via SSHFP.

## Pre-merge architecture sketch
- **Condition-first**: one bespoke `EnvelopeCondition` implementing `IPermissionCondition`, granted on the DAO's EXECUTE permission to the agent EOA, `ANY_ADDR` style but decoded: allow-list `(target, selector)` pairs (NPM.mint / increaseLiquidity / decreaseLiquidity / collect, strategy functions), then argument rules: pool key in allow-list, tick band ±X around stored anchor and inside global band, spacing alignment, `amount*Max` ≤ per-tx cap, rolling-epoch budget, deadline ≤ now+15m, recipient ∈ allow-list, per-pool cooldown, `paused` flag. Fail closed on any decode error.
- **Seat**: `AgentMember` plugin holds PQ pubkey hash + status + intent nonces; `propose()` requires hybrid sig (ECDSA + ML-DSA over `intentDigest = keccak(chainId, member, nonce, calldataHash, expiry)`). PQ verified optimistically (sig blob committed; executable verifier via Base Sepolia in demo).
- **Governance**: SPP stage 0 (agent, auto) → stage 1 Multisig 3-of-5 veto window → execute. Envelope expansion = same pipeline without stage-0 auto-pass, i.e. a normal multisig proposal.
- **Pause**: `SafeOwnerCondition` on PAUSE permission to the current 5 Safe owners; `paused` flips `EnvelopeCondition` to false; exits unaffected.
- **Identity**: `everstrat.eth → agents.everstrat.eth → lp-01.agents.everstrat.eth`; records `pq-pubkey`, `pq-alg=ML-DSA-65`, `envelope`, `policy-hash`, `eth-address`, `ssh-fp` (SSHFP), `agent-registration[...]` (ENSIP-25, value "1"), `url`, `com.everstrat.capabilities`. ERC-8004 registration file pinned; identity gates capability because the envelope stores the namehash, not the EOA, so the EOA rotates without touching permissions.
- **CLI**: `evagent up|status|rotate|pause|resume|down`, dry-run by default, `--arm` to sign. `up` = keygen (ed25519 + mlkem + evm) → aleph credit/instance → ssh over mlkem → install hermes → venice key in .env (600) → skills → ERC-8004 + ENS records → grant proposal → attestation.
- **Skill repo**: fork `uniswap-ai`, keep analysis steps, add `lp-proposal` (calldata + Aragon JSON + `check_envelope` dry-run + human diff), `swap-proposal`, `v4-guard` (uses official `v4-security-foundations`), `dao-context` (reads ENS/envelope). Each skill: `SKILL.md` + `references/proposal-schema.md` + `scripts/`. Generic, with no Everstrat addresses hard-coded.
- **Demo receipts**: Sepolia DAO + proposal links, position NFT minted, condition revert on an out-of-band proposal, ENS resolver read-back, PQ `cast call` returning true on Base Sepolia, Aleph VM running Hermes answering in the DAO chat, TEE/host attestation artifact.

## Judge risk to kill
- "It's a mocked demo" → every step real tx + links; no fabricated APY.
- "The agent has a hot key anyway" → envelope caps mean key theft ≠ fund theft; state the max extractable value.
- "PQ is theatre" → show the gas numbers and where verification happens; name the residual ECDSA risk.
- "Two bolted-on demos" → one story: *a name, a mandate, a receipt*.

## Revision history

### 2026-12-05 (after Arseny): Safe removed from the demo DAO

The target is an Aragon-native DAO.
- Human pipeline stage 0 body = the DAO's **OSx Multisig plugin** (automatic body, 2-of-3 members = demo guardians), replacing a Safe manual body.
- Guardian gate = `MultisigMemberCondition` (7 tests: member passes, outsider/zero fail, membership is live, fails closed when the read reverts, constructor rejects a non-multisig). Replaces `SafeOwnerCondition` on VETO, PAUSE and humanSPP `CREATE_PROPOSAL`.
- Membership is a DAO permission (`MANAGE_MEMBERSHIP_PERMISSION_ID` → DAO, exercised through the timelocked human pipeline).
- Safe remains in the advisory `--adapter safe-batch` output for non-Aragon DAOs, and in `Migrate.s.sol`, which reads the mainnet Safe 3-of-5 it replaces.
- Supersedes the sketch's "Pause: `SafeOwnerCondition` … to the current 5 Safe owners": the gate is `MultisigMemberCondition` over the Multisig members.

### 2026-12-05: build progress snapshot

Suite at 17/17 green after `EnvelopeCondition` + `ExecMeter`.

### 2026-12-05: DESIGN r2 corrections to `archive/design-r1.md`

| # | r1 | Correction | design.md |
|---|---|---|---|
| W1 | `spp.createProposal(metadata, actions, 0, 0, new bytes[][](0))` with `[VERIFY] empty params ok` | Signature is `createProposal(bytes _metadata, Action[] _actions, uint128 _allowFailureMap, uint64 _startDate, bytes[][] _proposalParams)` (`spp.sol:366`, `docs:24584`, selector `0x35ade049`). Empty `bytes[][]` falls back to empty params (`spp.sol:429`). A second overload `(bytes, Action[], uint64, uint64, bytes)` (`docs:24615`) makes untyped literals an overload-resolution hazard. | §2.4: own minimal interface declaring only the 5-arg `bytes[][]` overload, explicit casts, selector asserted in a test |
| W2 | ENS tree under `everstrat.eth` on Sepolia | The name may not be held on Sepolia. The r2 brief's default also fails: the OSx `ENSSubdomainRegistrar` keeps ownership of every subnode and only sets the addr record (`docs:5144`, `docs:16692`, `registerSubnode` at `docs:16798`), so the DAO cannot mint `homie.<x>.dao.eth` or write text records. | §4.1: fresh Sepolia `.eth` name registered at G3 and transferred to the DAO; `<label>.dao.eth` from `DAOFactory` is a read-only pointer to the DAO address |
| W3 | "verify H0–H3" on the verifier | No procedure | §3.4: three-branch decision tree, file plan, claim per branch |
| W4 | -65 cut because "porting is not a 24h job" | Pure-Solidity ML-DSA-65 verify is ~163M gas, above the 36M L1 block limit and the EIP-7825 per-tx cap (2^24 = 16,777,216, Fusaka). ML-DSA-44 (~1.23M, Fireblocks) is the only benchmarked usable on-chain target. The live Base Sepolia `MLDSAVerifier` is -65. | §1.2, §3.4 branch (b): -65 checked by `eth_call` on Base Sepolia, never by a tx |
| W5 | Relay calls `reportProposalResult` and assumes failures surface | `reportProposalResult` is not auth-gated: any address may call; it reverts if the proposal is missing or the stage is not active, and silently ignores reports from non-bodies (`spp.sol:277`, `docs:3507`). Reports overwrite until the proposal advances (`docs:3508`). There is no `getProposalState`; the function is `state(uint256) → ProposalState` (`docs:25123`). | §2.4 `GuardianRelay`: only configured body, only reports `Veto`, pre-checks `getProposal` + `state` |
| W6 | Zero-stage install → `updateStages` described as a comment | SPP reverts `StageCountZero` on create if stages were never set (`spp.sol:376-379`); a skipped `updateStages` leaves the agent pipeline dead until the first propose | §2.7 + `audit-permissions.ts`: post-condition `getCurrentConfigIndex() > 0` and `getStages(idx).length == 1` for both SPPs |
| W7 | Revoke `(ANY_ADDR, CREATE_PROPOSAL)` without the reason | Install grants it to `ANY_ADDR` with `SPPRuleCondition`, and no rules = anyone (`docs:2036`, `docs:2057`) | Audit asserts `isGranted(agentSpp, rand, CREATE_PROPOSAL, "") == false` for a random address |
| W8 | "Tightening applies to in-flight proposals immediately" | SPP snapshots stages and target config per proposal at creation (`docs:3611`); only the DAO-side `EXECUTE` condition is live | §2.3: live vs frozen levers |
| W9 | Stage config lacked `maxAdvance` | `Stage` has `maxAdvance` (expiry), validated `voteDuration < maxAdvance` (`docs:3550-3562`) | §2.5 parameter table |
| W10 | PAUSE granted to `agentWallet` once | `agentWallet` rotates; a stale grant leaves a retired key with the brake and the new key without it | §3.6 rotation batch calls `GuardianRelay.setAgentWallet` |
| W11 | Gas and cost as figures (`~1.6M`, `0.0017 ETH`) | Estimates, not measurements | Labelled *est.*; measured values go in `submission.md`, `TBD` until a tx exists |
| W12 | Skill repo as a full fork of `Uniswap/uniswap-ai` | 400-file diff, bun CI and evals | §5.1: lean new repo, vendored skills with attribution, `upstream` remote |
| W13 | ERC-8004 and OSx addresses implied/hard-coded | Must come from config | §2.8: generated `config/sepolia.json` from `@aragon/osx-commons-configs@1.4.6`; zero addresses in `src/` |

Also resolved since r1: ENSIP-25 format, SPP empty params, OSx on Sepolia, Uniswap Sepolia addresses (see Verified facts), -44 vs -65 (`design.md` §3.4), 8004 default (§4.4), ENS name (§4.1).

## Revision 2026-12-05 (second pass): code defects found while editing

An editing pass over the docs surfaced five defects in the contracts, all fixed and tested:

1. `attestPQ` verified `pk‖σ‖M` but never bound `M` to the digest, so one captured signature would have approved any actions. It now requires `M == digest` (`BadPqSig`) and `propose` consumes the approval keyed by that digest.
2. `attestPQ` called the verifier ABI-style (`verify(bytes)`); the bytecode takes raw calldata. Now a low-level `call` with `pkSigMsg`.
3. `AgentSeat._envelopeOk` passed `who = address(this)`; `EnvelopeCondition` requires `who == agentSpp`, so every real propose would have reverted `EnvelopeViolation`.
4. `_checkMint` read `amount1` via a helper that actually returned word 2 (`fee`), so the WETH cap applied to the fee whenever WETH was `token1`. It decodes `amount1` directly, and the mint deadline is now enforced.
5. The agent self-pause claimed in §2.2 had no implementation: the relay only consulted the guardian condition. `GuardianRelay` now holds `agentWallet`, lets it pause without a guardian, and rotates it with `setAgentWallet` (DAO-only) inside the §3.6 batch.

Context string corrected to `""` in §3.3 — the vendored verifier enforces an empty FIPS-204 context, so the earlier `everstrat/agent-proposal/v1` label was wrong. A bit-flipped signature now yields a successful `attestPQ` returning 0 and a `propose` revert, not two failed txs.

56/56 tests.

## Revision 2026-12-06: Sepolia wiring, three deploy defects

Found while submitting the human-pipeline batch; diagnosis and tx hashes in `evidence/human-pipeline.json`.

1. `humanSPP.createProposal` reverted `SubProposalCreationFailed(multisig, DaoUnauthorized(dao, multisig, humanSPP, CREATE_PROPOSAL))`. Multisig's `CREATE_PROPOSAL` admits listed members only and the SPP is not one. The deploy batch now grants it.
2. Human stage 0 had `voteDuration = 0`, which is also the Multisig sub-proposal's `endDate - startDate`: the vote closed in its creation block. Now 3 days.
3. `DeployDao` passed the verifier's runtime code to `create`; `0x269A…E5C1` holds 32 zero bytes and the first seat (immutable verifier) could never attest. `RuntimeDeployer` wraps the runtime; verifier and seat redeployed (`0x4d15…b722`, `0x4402…e620`).
4. The Admin-uninstall batch left `ROOT` and `APPLY_UNINSTALLATION` with the PSP; H1 revokes both.

Repair path: P1 is a direct Multisig proposal (the Multisig holds `EXECUTE` on the DAO), then H1 through the repaired human pipeline. ERC-8004 `setAgentWallet` only accepts `block.timestamp <= deadline <= block.timestamp + 300`, so H1 must execute inside the last 5 minutes before its signature deadline.

ENS registered on Sepolia ENSv2 through the deployment the Universal Resolver uses (the GitHub deployments folder lists a different one). Revision item 5 of 2026-12-05 says the relay's `setAgentWallet` is DAO-only; the code authorises it through the guardian condition, so the DAO cannot call it and DESIGN §3.6's rotation batch would revert on that action.

forge: 87 passed, 1 skipped; skill: 21 passed; CLI: 4 passed.
