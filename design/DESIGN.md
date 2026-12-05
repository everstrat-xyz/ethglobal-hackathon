# DESIGN: Everstrat agentic DAO member ("AgentSeat") — build contract

> r2, 2026-12-05. Spine: `DESIGN-claude-r1.md` (accepted). This file supersedes it. Submissions close 2026-12-06.
> Companion files: `SUBMISSION.md` (form pack), `BUILD-TICKETS.md` (ordered work).
> Markers: **[SHIP]** real on Sepolia · **[STUB]** interface + honest placeholder · **[CUT]** not in this build · **[GATE Gn]** decided by an H0 gate whose branches are all specified below. No unbranched assumptions remain.
> Source refs: `docs:N` = `design/aragon-docs-full.md` line N. `spp.sol:N` = StagedProposalProcessor source line (verified by operator). `8004:N` = `design/eip-8004.md` line N.

---

## What r1 got wrong

| # | r1 said | Reality | Fix in this file |
|---|---|---|---|
| W1 | `spp.createProposal(metadata, actions, 0, 0, new bytes[][](0))` with `[VERIFY] empty params ok` | Real signature `createProposal(bytes _metadata, Action[] _actions, uint128 _allowFailureMap, uint64 _startDate, bytes[][] _proposalParams)` (`spp.sol:366`, `docs:24584`, selector `0x35ade049`). Empty `bytes[][]` falls back to empty params (`spp.sol:429`). SPP also has a second overload `(bytes, Action[], uint64, uint64, bytes)` (`docs:24615`), so untyped literals are an overload-resolution hazard. | §2.4: own minimal interface declaring only the 5-arg `bytes[][]` overload, explicit casts, selector asserted in a test. |
| W2 | ENS tree under `everstrat.eth` on Sepolia | We may not hold it. **And the r2 brief's suggested default does not work either:** the OSx `ENSSubdomainRegistrar` *keeps ownership of every subnode itself and only sets the addr record* (`docs:5144`, `docs:16692`, `registerSubnode` at `docs:16798`). The DAO never owns `<x>.dao.eth`, so it cannot mint `homie.<x>.dao.eth` or write text records. | §4.1: register a **fresh Sepolia `.eth` name at G3** (no name assumed), transfer it to the DAO. `<label>.dao.eth` from `DAOFactory` is kept as a read-only pointer to the DAO address. |
| W3 | §3.4 "verify H0–H3" on the verifier | Hand-wave. | §3.4: three-branch decision tree (a/b/c), file plan, and the exact claim each branch supports. |
| W4 | -65 cut because "porting is not a 24h job" | Wrong reason. Pure-Solidity ML-DSA-65 verify is ~163M gas, above the 36M L1 block limit and far above the EIP-7825 per-tx cap (2^24 = 16,777,216, Fusaka). It cannot run in one L1 tx at all. ML-DSA-44 (~1.23M, Fireblocks) is the only benchmarked usable on-chain target. The live Base Sepolia `MLDSAVerifier` is -65. | §1.2 and §3.4 branch (b): -65 is checked by `eth_call` on Base Sepolia, never by a tx. |
| W5 | Relay calls `reportProposalResult` and assumes failures surface | `reportProposalResult` is **not auth-gated**: any address may call; it reverts if the proposal is missing or the stage is not active, and **silently ignores reports from non-bodies** (`spp.sol:277`, `docs:3507`). Reports **overwrite** until the proposal advances (`docs:3508`). And there is no `getProposalState`; the function is `state(uint256) → ProposalState` (`docs:25123`). | §2.4 `GuardianRelay`: relay is the only configured body, only ever reports `Veto`, and pre-checks `getProposal` + `state` so a premature or late veto reverts with a named error. |
| W6 | Zero-stage install → `updateStages` described as a comment | SPP reverts `StageCountZero` on create if stages were never set (`spp.sol:376-379`). If `updateStages` is skipped the agent pipeline is dead, silently, until the first propose. | §2.7 + `audit-permissions.ts`: hard post-condition `getCurrentConfigIndex() > 0` and `getStages(idx).length == 1` for both SPPs. |
| W7 | Revoke `(ANY_ADDR, CREATE_PROPOSAL)` | Correct, but r1 did not say why it is open: install grants it to `ANY_ADDR` **with `SPPRuleCondition`, and no rules = anyone** (`docs:2036`, `docs:2057`). | Audit asserts `isGranted(agentSpp, rand, CREATE_PROPOSAL, "") == false` for a random address, not just "grant row absent". |
| W8 | "Tightening applies to in-flight proposals immediately" (unqualified) | SPP snapshots **stages and target config** per proposal at creation (`docs:3611`). Only the DAO-side `EXECUTE` condition is live. | §2.3 states which levers are live (envelope, meter, pause, EXECUTE grant) and which are frozen per proposal (stages, target). |
| W9 | Stage config lacked `maxAdvance` | `Stage` has `maxAdvance` (expiry), validated `voteDuration < maxAdvance` (`docs:3550-3562`). | §2.5 parameter table sets it. |
| W10 | PAUSE granted to `agentWallet` once | `agentWallet` rotates. A stale grant would let a retired key keep a (harmless) brake, and the new key would have none. | §3.6 rotation batch revokes old / grants new. |
| W11 | Gas and cost presented as figures (`~1.6M`, `0.0017 ETH`) | Estimates, not measurements. | Labelled *est.*; measured values go in `SUBMISSION.md` as `TBD` until a tx exists. |
| W12 | Skill repo as a full fork of `Uniswap/uniswap-ai` | 400-file diff, bun CI and evals judges must wade through. | §5.1: lean new repo, vendored skills with attribution, `upstream` remote. |
| W13 | ERC-8004 and OSx addresses implied/hard-coded | Must come from config. | §2.8: generated `config/sepolia.json` from `@aragon/osx-commons-configs@1.4.6`; zero addresses in `src/`. |

---

## 0. TL;DR for the operator

- One Aragon OSx v1.4.0 DAO on **Sepolia**, two SPP pipelines: **human** (Multisig plugin as automatic approval body → timelock stage) and **agent** (optimistic veto stage, then anyone executes). The agent's seat is an OSx plugin, `AgentSeat`, the only address allowed to create proposals on the agent pipeline.
- **Aragon all the way down: no Safe in the demo DAO.** Guardians are members of the DAO's own Multisig plugin; the gate on guardian powers is a four-line `MultisigMemberCondition` (live membership, fails closed). Safe survives only as the *advisory* `safe-batch` output for non-Aragon DAOs (§5.5) and as the thing `Migrate.s.sol` replaces on mainnet.
- **The envelope lives in one place:** a condition on `(DAO, agentSPP, EXECUTE_PERMISSION_ID)`, evaluated at *execution* time against live pool state. `AgentSeat` and the validator re-run it only to fail early.
- **PQ is hybrid and branch-labelled** (§3.4, decided at H+5 by gate G1): (a) ML-DSA-44 enforced on-chain by proved bytecode in a two-transaction `attestPQ` → `propose` flow; (b) ML-DSA-65 attested by `eth_call` on Base Sepolia and committed on Sepolia; (c) "PQ: logged, not enforced". The demo and README say which branch shipped. Humans and Ethereum itself stay ECDSA.
- **No mainnet governance migration in this build.** `Migrate.s.sol` + a fork-run log only. Moving a live 5.9 ETH protocol's ownership at 3am to win a hackathon is what our doctrine says we don't do.
- Three H0 gates can change scope: **G1** verifier, **G2** Aleph + PQ SSH, **G3** Sepolia chain facts (OSx config, live pool, ENS name, 8004 registry). Each has a deadline and a labelled fallback (§1.3).

---

## 1. Scope

### 1.1 Scope table

| Pillar | Ships [SHIP] | Stubbed [STUB] | Cut [CUT] |
|---|---|---|---|
| **1 Aragon governance** | Sepolia DAO via `DAOFactory`; human SPP (Multisig plugin approval → timelock); agent SPP (optimistic veto); `AgentSeat` + `AgentSeatSetup`; `EnvelopeCondition` (NPM adapter) wrapping the audited `ExecuteSelectorCondition`; `ExecMeter`; `GuardianRelay` (veto + pause via `MultisigMemberCondition`); `audit-permissions.ts` | `EverstratStrategyAdapter` for the real v3 strategy contracts, tested on a **mainnet fork** only | Executing the mainnet migration (Safe+Timelock → Aragon). Ship `Migrate.s.sol` + fork log. |
| **2 Skill repo** | Lean repo `everstrat/dao-lp-skills`: vendored `liquidity-planner` + `swap-planner` (attributed); new `dao-liquidity-planner` (Steps 1–7 kept, 8–9 replaced); `ProposalIntent v1` schema; `@everstrat/envelope-validator` (schema → local rules → **eth_call of the real condition** → simulation *as the SPP*); diff renderer; Safe-batch advisory mode | `dao-swap-planner` (schema only, no swap adapter in the envelope) | v4 positions (envelope rejects v4; `v4-security-foundations` used as review checklist text only), Unichain |
| **3 CLI fleet** | `everfleet init / up / status / verify / pause` against Aleph + Venice + Hermes + ENS + 8004 + DAO. **Aleph is API-first** (`POST /instances` with a signed message), because both the apt package and the release binary need glibc ≥ 2.38 and the host is 2.36; the CLI stays an optional accelerator. Dry-run default, `--arm` to write. | `rotate-keys` (generates keys in VM, drafts human proposal); `down` (pause + destroy VM + draft revocation); attestation *verification* (real if SEV-SNP, else labelled) | N>1 scheduling (CLI is N-ready, demo N=1), Venice key auto-purchase, Aleph payment automation |
| **4 PQC** | SSH KEX pinned to `mlkem768x25519-sha256`, fail-closed; ML-DSA agent key generated in-VM; PQ sig over the proposal digest on **every** agent proposal, branch-labelled per §3.4; PQ pk + hash in ENS; key epoch + nonce replay protection | Venice TLS hybrid group: probe and report | ML-DSA-65 *on L1* (163M gas, impossible in one tx), PQ for human signers, SLH-DSA |

Also cut: x402 per-call payment (roadmap only).

### 1.2 PQ algorithm choice

ML-DSA-44 is the only target that can fit L1 at all, and the best implementation of it is not Fireblocks' — it is `eth-act/ml-dsa-fv` (Ethereum Foundation applied-cryptography team): Apache-2.0, **formally verified in Lean 4** with a proved gas bound, EIP-8355 calldata (`pk‖σ‖M`), **12.95M gas measured** for an empty message. That fits under the 16.78M per-tx cap but leaves only ~3.8M for the rest of the call, so branch (a) is a **two-transaction pattern**: `attestPQ(digest, pk, sig)` (verify tx, ephemeral 10-minute approval consumed by `propose`) then `propose` (~1.2M). ML-DSA-65 costs ~163M gas in pure Solidity: above the 36M block limit and the 16.78M per-tx cap. So:
- Branch (a): key = **ML-DSA-44**, enforced on Sepolia.
- Branch (b): key = **ML-DSA-65**, matching the live Base Sepolia verifier; checked by `eth_call` there.
- Branch (c): key = **ML-DSA-65** (the brief's target; no gas constraint applies off-chain).

`keyd` supports both via `@noble/post-quantum` (`ml_dsa44` / `ml_dsa65`); ENS `agent.pq.alg` states the algorithm, so changing it later is a key rotation, not a redesign.

### 1.3 Gates and kill-risks

| # | Gate / risk | Pass check | Deadline | Fallback (labelled in UI + README) |
|---|---|---|---|---|
| **G1** | PQ verifier interop | §3.4 tree; `artifacts/pq-branch.json` written | **H+5** | **PASSED locally 05.12 → branch (a):** `eth-act/ml-dsa-fv` bytecode deployed via `vm.etch`, **46/46 fixtures** (14 valid → `1`, 32 negatives incl. 20 bit-flips/truncations/hint cases → `0`), **13.06M gas measured**, under the 16.78M cap. Test `contracts/test/MlDsa44VerifierProbe.t.sol`. Remaining: deploy to Sepolia, then wire `attestPQ`. |
| **G2** | Aleph confidential VM + PQ SSH | `ssh -o KexAlgorithms=<negotiated>` into the VM succeeds; `artifacts/tee-kind.json` ∈ {`aleph:sev-snp`, `aleph:sev`, `none`} | **H+8** | SEV without SNP → "image measured, key binding unattested". No confidential VM → regular Aleph VM, `tee: none`. No Aleph at all → any VPS, `tee: none`, Aleph listed as not shipped. **Probed 05.12:** this host runs OpenSSH 9.2 — **no `mlkem768x25519-sha256`**, but `sntrup761x25519-sha512` is present. Preflight accepts either (mlkem preferred) and prints the negotiated name; abort only if neither. OpenSSL 3.0.22 here has no `X25519MLKEM768`, so the Venice TLS probe runs from the VM (3.5+), never the laptop. Aleph tooling: apt package and prebuilt binary both fail on glibc 2.36 (`libc6 >= 2.39`) — everfleet uses the documented REST API, not the binary. |
| **G3** | Sepolia chain facts | `config/sepolia.json` generated from `osx-commons-configs`; chosen pool passes `observe([600,0])`; ENS parent registered and owned by deployer; 8004 registry address recorded with `canonical: true/false` | **H+2** | **Closed 05.12:** WETH/USDC 0.05% `0x3289…eff1` (cardinality 900) and 0.3% `0x6ce0…9b50` (128) both answer `observe` → TWAP ready, no warm-up. All three ENS labels available on ENSv2; register `everstrat-agents.eth` via ETHRegistrar `0xf633…a3d3`. 8004: canonical Sepolia deployment if found, else self-deploy labelled. |
| R4 | SPP/PSP wiring wrong | `audit-permissions.ts` all rows green (§2.6) | **H+10** | None. Correctness; fix it. |
| R5 | Venice TLS has no hybrid group | probe result | n/a | Reported in `status`; no PQ claim for inference traffic. |

---

## 2. Architecture

### 2.1 Components

```
                         ┌──────────────────── Aleph VM (tee kind per G2) ───────────────────────────┐
 operator laptop         │  Hermes agent ──(TLS)──► Venice API (DeepSeek-V4.1-Flash)                 │
 everfleet CLI ──SSH────►│  skills/: dao-liquidity-planner (everstrat/dao-lp-skills@<commit>)        │
 (mlkem768x25519 KEX)    │  keyd: K_ae (secp256k1), K_apq (ML-DSA-44|65 per G1), K_host (ed25519)    │
                         │  envelope-validator (eth_call against Sepolia)                            │
                         └──────────────┬────────────────────────────────────────────────────────────┘
                                        │ tx: AgentSeat.propose(actions, meta, deadline, pqPk, pqSig, verifiedOn)
                                        ▼
 Sepolia ──────────────────────────────────────────────────────────────────────────────────────────────
  ERC-8004 IdentityRegistry (canonical or self-deployed, G3) ◄── ownerOf(agentId)==DAO, getAgentWallet==msg.sender
  ENS: homie.$PARENT (owned by DAO) ─ addr, ENSIP-25, agent.pq.*, agent.ssh.*, agent.tee.*
       <label>.dao.eth (OSx registrar-owned, addr → DAO only)

  Aragon DAO (ROOT: DAO only)
   ├─ humanSPP  stage0: Multisig plugin (2-of-3 Approval, auto body) → stage1: timelock (no bodies)  EXECUTE: plain
   ├─ agentSPP  stage0: GuardianRelay (manual Veto, vetoThr 1, approvalThr 0, voteDuration=W)  EXECUTE: EnvelopeCondition
   ├─ AgentSeat (only CREATE_PROPOSAL holder on agentSPP; identity + PQ leg + nonce + epoch)
   ├─ EnvelopeCondition (wraps ExecuteSelectorCondition; NPM adapter; TWAP calm guard)
   ├─ ExecMeter (stateful 24h budget; action[0] of every agent batch)
   ├─ Multisig plugin (2-of-3 members = the guardians; holds humanSPP CREATE_PROPOSAL)
   ├─ MultisigMemberCondition (guardian gate on VETO + PAUSE + humanSPP CREATE_PROPOSAL)
   └─ GuardianRelay (veto(id), pause(); gated by that condition)

  Uniswap v3 Sepolia: Factory, NonfungiblePositionManager, WETH/<stable> pool (G3)
 Base Sepolia (branch b only): MLDSAVerifier (ML-DSA-65), read by eth_call
```

### 2.2 Powers → Aragon primitive

| Power | Who | Primitive | Condition | Speed |
|---|---|---|---|---|
| **Propose** LP change | agent (`agentWallet` ECDSA + PQ leg per branch) | `AgentSeat.propose` → `agentSPP.createProposal` (`CREATE_PROPOSAL_PERMISSION_ID` to `AgentSeat` only; install wildcard revoked) | identity + PQ + nonce + envelope pre-check | 1 tx |
| **Veto** | any single guardian (Multisig member) | `GuardianRelay.veto(id)` → `agentSPP.reportProposalResult(id, 0, Veto, false)`. Relay is the stage's only body; `vetoThreshold = 1` is an absolute veto and vetoes trump approvals (`docs:3604`). | `(relay, ANY_ADDR, VETO_PERMISSION_ID)` + `MultisigMemberCondition(multisig)` — this, not SPP, restricts who pulls the trigger | 1 tx, instant; valid until the proposal is executed (`docs:3508`) |
| **Execute** | anyone, after W | `agentSPP.execute(id)` (`EXECUTE_PROPOSAL_PERMISSION_ID` → `ANY_ADDR`, install default, `docs:2038`) → `DAO.execute` | **`EnvelopeCondition` on `(DAO, agentSPP, EXECUTE_PERMISSION_ID)`**, live state | 1 tx |
| **Pause** | any guardian **or the agent** | `GuardianRelay.pause()` → `paused = true`, read by `EnvelopeCondition` and `AgentSeat` | `MultisigMemberCondition`; direct grant to current `agentWallet` | instant |
| **Unpause** | DAO only | `GuardianRelay.unpause()` | — | Multisig 2-of-3 + timelock |
| **Change envelope** | DAO only | `EnvelopeCondition.setRule`, `ExecuteSelectorCondition.allowSelectors`, `ExecMeter.setBudget` | `MANAGE_*` held by DAO | Multisig + timelock; live for in-flight proposals (§2.3) |
| **Rotate keys** | DAO only | humanSPP batch (§3.6) | — | Multisig + timelock |
| **Revoke agent** | fast: any guardian (pause); durable: DAO | pause → humanSPP: `8004.unsetAgentWallet`, `AgentSeat.setAgentKeys(id, 0, epoch+1)`, ENS `agent.status=revoked` | — | instant / timelock |
| **Permissions / plugins** | DAO only | `ROOT_PERMISSION_ID` held by DAO only; PSP apply via humanSPP | — | timelock |
| **Add/remove guardian** | DAO only | humanSPP batch: `multisig.addAddresses([...])` / `removeAddresses([...], newThreshold)` (`MANAGE_MEMBERSHIP_PERMISSION_ID` → DAO) | `MultisigMemberCondition` re-reads membership live — no condition redeploy | timelock, then instant |

**Why two SPPs:** a permission holds exactly one condition per `(where, who, permId)`. The human pipeline must execute arbitrary actions; the agent pipeline must never. Two SPP addresses → two EXECUTE grants → the agent one carries the envelope.

**Why a Multisig plugin and not a Safe:** we are leaving Safe. A Safe as an SPP body is a *manual* body — a human must transcribe the proposal into a Safe tx and `reportProposalResult` by hand, and the gate on "who is a guardian" then lives in `SafeOwnerCondition`, i.e. in the Safe's owner list, outside the DAO. An OSx Multisig plugin is an *automatic* body: SPP mirrors the proposal into it, its 2-of-3 approval reports itself, and membership is a DAO permission (`MANAGE_MEMBERSHIP_PERMISSION_ID`) rather than a second governance system. The guardian gate becomes `MultisigMemberCondition` — same shape as `SafeOwnerCondition`, four lines, reads live, fails closed. Safe is not forbidden, just not the default: a DAO that already runs one can still install `SafeOwnerCondition` instead, and non-Aragon DAOs get the `safe-batch` adapter (§5.5).

**Why `ADVANCE`/`EXECUTE_PROPOSAL` stay open to `ANY_ADDR`:** the body results and the envelope are the gate, not the caller (`docs:2048`). Permissionless execution is what lets a judge mint from a random EOA.

### 2.3 Where the envelope lives

```
                     AgentSeat.propose()                       agentSPP.execute()  (after W)
                           │                                          │
  pre-check (fail-early)   ▼                                          ▼   AUTHORITATIVE
  EnvelopeCondition.isGranted(DAO, agentSPP, EXECUTE,      DAO.execute → PermissionManager.isGranted
       abi.encodeCall(execute,(0, actions, 0)))                      → EnvelopeCondition.isGranted(…, msg.data)
```

- At `EXECUTE` because the execute call carries the final actions and runs against final state (TWAP, spot, meter, pause).
- The condition is `view`; counting lives in `ExecMeter.consume`, **mandatory action[0]**; the condition forces `allowFailureMap == 0`, so a meter revert reverts the batch.
- Target+selector allowlisting is delegated to the audited `ExecuteSelectorCondition`; our code only adds argument rules.

**Live vs frozen levers for an in-flight agent proposal:**

| Lever | Live at execute? | Source |
|---|---|---|
| `EnvelopeCondition` rules, `ExecMeter` budget, `GuardianRelay.paused` | **live** | DAO-side permission check |
| Revoke `(DAO, agentSPP, EXECUTE)` | **live** (kills all agent execution) | DAO permission |
| Guardian veto | live until executed | `docs:3508` |
| SPP stages (W, thresholds), target config | **frozen** at creation | `docs:3611` |

### 2.4 Contracts (Foundry, ^0.8.24)

```solidity
// ISPPMin.sol — declare ONLY the overload we call; avoids the (bytes,Action[],uint64,uint64,bytes) overload.
interface ISPPMin {
    enum ResultType { None, Approval, Veto }
    enum ProposalState { Active, Canceled, Executed, Advanceable, Expired }        // docs:25748
    struct Proposal { uint128 allowFailureMap; uint64 lastStageTransition; uint16 currentStage;
                      uint16 stageConfigIndex; bool executed; bool canceled; address creator;
                      Action[] actions; IPlugin.TargetConfig targetConfig; }      // docs:25820
    function createProposal(bytes calldata _metadata, Action[] calldata _actions,
        uint128 _allowFailureMap, uint64 _startDate, bytes[][] calldata _proposalParams)
        external returns (uint256 proposalId);                                    // spp.sol:366, sel 0x35ade049
    function reportProposalResult(uint256 _proposalId, uint16 _stageId, ResultType _resultType, bool _tryAdvance) external; // spp.sol:277
    function state(uint256 _proposalId) external view returns (ProposalState);    // docs:25123
    function getProposal(uint256 _proposalId) external view returns (Proposal memory);
    function getCurrentConfigIndex() external view returns (uint16);
}
// test: assertEq(ISPPMin.createProposal.selector, bytes4(0x35ade049));
```

```solidity
// AgentSeat.sol — OSx PluginCloneable (non-upgradeable; changes = reinstall via PSP)
contract AgentSeat is PluginCloneable, IMembership {
    enum PqMode { Enforced, Attested, Logged }          // G1 branch a / b / c; set once in initialize, no setter
    bytes32 public constant SET_AGENT_KEYS_PERMISSION_ID = keccak256("SET_AGENT_KEYS_PERMISSION");
    bytes32 constant EXECUTE_PERMISSION_ID = keccak256("EXECUTE_PERMISSION");   // DAO's id
    bytes32 public constant TYPEHASH = keccak256(
      "AgentProposal(uint256 chainId,address seat,address spp,uint256 agentId,uint64 keyEpoch,uint256 nonce,bytes32 actionsHash,bytes32 metadataHash,uint64 deadline)");
    bytes public constant PQ_CTX = "everstrat/agent-proposal/v1";   // FIPS-204 context string

    ISPPMin public spp; IIdentityRegistry8004 public identity; IEnvelope public envelope;
    IGuard public guard; IPQVerifier public verifier;    // verifier == address(0) unless Enforced
    PqMode public pqMode; uint16 public pqSigLen;        // 2420 (-44) or 3309 (-65)
    uint256 public agentId; bytes32 public pqPkHash; uint64 public keyEpoch; uint256 public nonce;
    bytes32 public ensNode;                              // namehash(homie.$PARENT), emitted only
    uint8 public maxProposalsPerDay = 5; uint64 public dayStart; uint8 public proposedToday;

    event AgentProposed(uint256 indexed proposalId, uint256 indexed agentId, uint64 keyEpoch,
                        uint256 nonce, bytes32 digest, bytes32 ensNode);
    event PQCommitted(uint256 indexed proposalId, PqMode mode, bytes32 sigHash, bytes32 pkHash, bytes verifiedOn);
    event PQAttested(address indexed wallet, bytes32 indexed digest, bytes32 sigHash);
    event PQConsumed(address indexed wallet, bytes32 indexed digest);
    mapping(bytes32 digest => uint64 expiry) public pqApproval;   // (a) only; 10-minute TTL, consumed on propose

    function propose(Action[] calldata actions, bytes calldata metadata, uint64 deadline,
                     bytes calldata pqPk, bytes calldata pqSig, bytes calldata verifiedOn)
        external returns (uint256 id)
    {
        if (guard.paused()) revert Paused();
        if (block.timestamp > deadline) revert Expired();
        if (identity.ownerOf(agentId) != address(dao())) revert NotDaoAgent();       // DAO owns the agent NFT
        if (identity.getAgentWallet(agentId) != msg.sender) revert NotAgentWallet(); // ECDSA leg
        if (pqPkHash == 0 || keccak256(pqPk) != pqPkHash) revert WrongPqKey();
        if (pqSig.length != pqSigLen) revert BadPqSigLen();
        _rateLimit();                                                                 // T7: ≤ maxProposalsPerDay
        bytes32 digest = keccak256(abi.encode(TYPEHASH, block.chainid, address(this), address(spp),
            agentId, keyEpoch, nonce, keccak256(abi.encode(actions)), keccak256(metadata), deadline));
        // (a) two-tx enforcement: attestPQ(digest, pk, sig) verified by proved bytecode in tx 1, consumed here.
        if (pqMode == PqMode.Enforced && !_consumeApproval(msg.sender, digest)) revert NotAttested();
        if (pqMode == PqMode.Attested && verifiedOn.length == 0) revert MissingAttestation();  // (b): claim, recheckable
        uint256 n = nonce++;
        if (!envelope.isGranted(address(dao()), address(spp), EXECUTE_PERMISSION_ID,
              abi.encodeCall(IExecutor.execute, (bytes32(0), actions, 0)))) revert EnvelopeViolation();
        id = spp.createProposal(metadata, actions, uint128(0), uint64(0), new bytes[][](0));  // spp.sol:366/429
        emit AgentProposed(id, agentId, keyEpoch, n, digest, ensNode);
        emit PQCommitted(id, pqMode, keccak256(pqSig), pqPkHash, verifiedOn);
    }

    function setAgentKeys(uint256 _agentId, bytes32 _pqPkHash, uint64 _epoch)
        external auth(SET_AGENT_KEYS_PERMISSION_ID) { if (_epoch <= keyEpoch) revert StaleEpoch(); /* set */ }

    /// @notice (a) tx 1 of 2: verify ML-DSA-44 with the proved verifier, then approve `digest` for 10 minutes.
    /// @dev The verifier's proved gas schedule is ~13M, so it cannot share a tx with propose under the 16.78M cap.
    function attestPQ(bytes32 digest, bytes calldata pkAndSigAndMsg, uint64 deadline)
        external returns (bool ok)
    {
        if (identity.getAgentWallet(agentId) != msg.sender) revert NotAgentWallet();
        if (block.timestamp > deadline) revert Expired();
        if (pqMode != PqMode.Enforced) revert WrongMode();
        ok = verifier.verify(pkAndSigAndMsg) == 1;          // EIP-8355 shape: pk ‖ σ ‖ M
        if (ok) { pqApproval[digest] = uint64(block.timestamp) + 10 minutes; emit PQAttested(msg.sender, digest, keccak256(pkAndSigAndMsg)); }
    }

    function _consumeApproval(address wallet, bytes32 digest) internal returns (bool) {
        uint64 exp = pqApproval[digest];
        if (exp == 0 || block.timestamp > exp) return false;
        delete pqApproval[digest];                          // single use
        emit PQConsumed(wallet, digest);
        return true;
    }

    function isMember(address a) external view returns (bool) {
        return agentId != 0 && pqPkHash != 0 && identity.getAgentWallet(agentId) == a;
    }
}
```
`verifiedOn` (branch b) = `abi.encode(uint256 84532, address baseVerifier, uint256 baseBlock)`. It is the agent's claim; `everfleet verify` re-executes it. Branches (a)/(c) pass empty bytes.

```solidity
// EnvelopeCondition.sol — pure function of (calldata, chain state)
contract EnvelopeCondition is PermissionCondition, DaoAuthorizable {
    struct PoolRule { bool allowed; int24 minWidth; int24 maxWidth; int24 maxCenterDev; int24 calmTicks;
                      uint32 twapWindow; uint128 maxAmount0; uint128 maxAmount1; }
    ExecuteSelectorCondition public immutable selectors;   // audited (target, selector) allowlist
    address public immutable npm; address public immutable factory; address public immutable meter;
    IGuard public immutable guard; address public immutable agentSpp;
    mapping(address pool => PoolRule) public rules;
    uint8 public constant MAX_ACTIONS = 6;

    function isGranted(address where, address who, bytes32 pid, bytes calldata data)
        external view returns (bool)
    {
        if (guard.paused()) return false;
        if (where != address(dao()) || who != agentSpp || pid != EXECUTE_PERMISSION_ID) return false;
        if (!selectors.isGranted(where, who, pid, data)) return false;      // target+selector, value==0
        (, Action[] memory a, uint256 failMap) = abi.decode(data[4:], (bytes32, Action[], uint256));
        if (failMap != 0 || a.length < 2 || a.length > MAX_ACTIONS) return false;
        if (a[0].to != meter || bytes4(a[0].data) != ExecMeter.consume.selector) return false;
        uint256 notionalWei;
        for (uint i = 1; i < a.length; i++) {
            (bool ok, uint256 n) = _checkAction(a[i]);     // §2.5 adapters; any decode failure → false
            if (!ok) return false;
            notionalWei += n;
        }
        (uint256 declared,) = abi.decode(_args(a[0].data), (uint256, bytes32));
        return declared >= notionalWei;                   // meter enforces the cumulative 24h cap
    }
}
```

```solidity
// ExecMeter.sol — the only stateful part of the envelope
contract ExecMeter is DaoAuthorizable {
    uint64 public window = 1 days; uint32 public maxExecs; uint256 public maxNotionalWei; uint64 public minGap;
    uint64 public windowStart; uint32 public execs; uint256 public spent; uint64 public lastExec;
    function consume(uint256 notionalWei, bytes32 tag) external {
        if (msg.sender != address(dao())) revert OnlyDao();
        if (block.timestamp >= windowStart + window) { windowStart = uint64(block.timestamp); execs = 0; spent = 0; }
        if (block.timestamp < lastExec + minGap) revert Cooldown();
        if (++execs > maxExecs || (spent += notionalWei) > maxNotionalWei) revert Budget();
        lastExec = uint64(block.timestamp); emit Consumed(notionalWei, tag, execs, spent);
    }
    function setBudget(uint32 _maxExecs, uint256 _maxNotionalWei, uint64 _minGap) external auth(SET_BUDGET_PERMISSION_ID) { … }
}
```

```solidity
// GuardianRelay.sol — the agent stage's ONLY body, and the brake.
// SPP accepts reports from anyone and silently drops non-body reports (spp.sol:277), and a body's
// report overwrites its previous one (docs:3508). So: relay is the configured body, has NO approve path,
// and pre-checks state so a bad veto reverts loudly instead of being swallowed.
contract GuardianRelay is DaoAuthorizable {
    bool public paused; ISPPMin public immutable agentSpp;
    function veto(uint256 id) external auth(VETO_PERMISSION_ID) {
        ISPPMin.Proposal memory p = agentSpp.getProposal(id);
        if (p.lastStageTransition == 0) revert NoSuchProposal(id);
        if (p.executed || p.canceled) revert NotVetoable(id);
        if (block.timestamp < p.lastStageTransition) revert StageNotOpen(id);   // startDate in the future
        ISPPMin.ProposalState s = agentSpp.state(id);
        if (s != ISPPMin.ProposalState.Active && s != ISPPMin.ProposalState.Advanceable) revert NotVetoable(id);
        agentSpp.reportProposalResult(id, 0, ISPPMin.ResultType.Veto, false);
        emit Vetoed(id, msg.sender);
    }
    function pause()   external auth(PAUSE_PERMISSION_ID)   { paused = true;  emit Paused(msg.sender); }
    function unpause() external auth(UNPAUSE_PERMISSION_ID) { paused = false; emit Unpaused(msg.sender); }
}
```

### 2.5 Envelope rules (NPM adapter, v1) and parameters

| Action `(to, selector)` | Argument rules (all must hold) | Notional counted |
|---|---|---|
| `ExecMeter.consume(uint256,bytes32)` | must be action[0]; `declared ≥ Σ notional` | — |
| `token0.approve`, `token1.approve` | `spender == NPM`; `amount ≤ rules[pool].maxAmountX` | 0 |
| `NPM.mint(MintParams)` | `pool = factory.getPool(t0,t1,fee)`, `rules[pool].allowed`; `recipient == DAO`; `minWidth ≤ upper−lower ≤ maxWidth`; ticks % spacing == 0; `|mid − twapTick| ≤ maxCenterDev`; `|slot0.tick − twapTick| ≤ calmTicks`; `amountXDesired ≤ maxAmountX`; `deadline ≥ block.timestamp` | `amount1 + quote(amount0 @ twapTick)` in WETH |
| `NPM.decreaseLiquidity` | `NPM.ownerOf(tokenId) == DAO`; pool allowed; calm guard | 0 (exits reduce exposure) |
| `NPM.collect` | `ownerOf == DAO`; `recipient == DAO` | 0 |
| `NPM.burn` | `ownerOf == DAO` | 0 |
| anything else (`multicall`, `sweepToken`, `refundETH`, `transfer`, `safeTransferFrom`, any call to DAO/plugins/conditions) | not allowlisted in `ExecuteSelectorCondition` → deny | — |

| Param | Demo (Sepolia) | Mainnet recommendation |
|---|---|---|
| agentSPP stage0: `voteDuration` = W / `minAdvance` / `maxAdvance` | 300 s / 0 / 7200 s | 24 h / 0 / 72 h |
| humanSPP stage0 (Multisig approval) `voteDuration` / `maxAdvance` | 0 / 7 d | 0 / 14 d |
| humanSPP stage1 (timelock) `minAdvance` / `maxAdvance` | 600 s / 7 d | 48 h / 14 d |
| `twapWindow` / `calmTicks` / `maxCenterDev` | 600 s / 50 / 600 | 1800 s / 30 / 400 |
| width | 200–4000 ticks | 400–6000 ticks |
| `maxNotionalWei` per 24h / `maxExecs` / `minGap` | 0.1 WETH / 3 / 600 s | 1.0 ETH / 2 / 6 h |
| `maxProposalsPerDay` (AgentSeat) | 5 | 3 |
| ProposalIntent `deadline` | ≥ now + W + 600 s, ≤ now + `maxAdvance` | same rule |

Effective earliest execute on the agent stage = `max(minAdvance, voteDuration)` = W (`docs:3615`).

**Bound a judge can check (approximation, derived from params, not measured):** worst-case in-envelope loss to spot manipulation per day ≈ `calmTicks × 1 bp × maxNotional` = 0.5% × 0.1 WETH ≈ 0.0005 WETH on Sepolia.

### 2.6 Plugin-setup permission matrix (final state; `audit-permissions.ts` asserts every row)

`AgentSeatSetup.prepareInstallation(dao, abi.encode(agentSpp, multisig, identity, agentId, pqPkHash, pqMode, pqSigLen, verifier, npm, factory, pools[], rules[], budget))` deploys `AgentSeat` (clone), `EnvelopeCondition`, `ExecuteSelectorCondition`, `MultisigMemberCondition(address _multisig)` and `ExecMeter`, `GuardianRelay`, and returns:

| # | Op | where | who | permission | condition |
|---|---|---|---|---|---|
| 1 | **Revoke** | agentSPP | `ANY_ADDR` | `CREATE_PROPOSAL_PERMISSION_ID` | (install default with `SPPRuleCondition`, no rules = anyone; **critical**) |
| 2 | Grant | agentSPP | AgentSeat | `CREATE_PROPOSAL_PERMISSION_ID` | — |
| 3 | Revoke | DAO | agentSPP | `EXECUTE_PERMISSION_ID` | (plain install grant) |
| 4 | GrantWithCondition | DAO | agentSPP | `EXECUTE_PERMISSION_ID` | EnvelopeCondition |
| 5 | Grant | AgentSeat | DAO | `SET_AGENT_KEYS_PERMISSION_ID` | — |
| 6 | Grant | EnvelopeCondition | DAO | `MANAGE_ENVELOPE_PERMISSION_ID` | — |
| 7 | Grant | ExecuteSelectorCondition | DAO | `MANAGE_SELECTORS_PERMISSION_ID` | — |
| 8 | Grant | ExecMeter | DAO | `SET_BUDGET_PERMISSION_ID` | — |
| 9 | GrantWithCondition | GuardianRelay | `ANY_ADDR` | `VETO_PERMISSION_ID` | MultisigMemberCondition(multisig) |
| 10 | GrantWithCondition | GuardianRelay | `ANY_ADDR` | `PAUSE_PERMISSION_ID` | MultisigMemberCondition(multisig) |
| 11 | Grant | GuardianRelay | current `agentWallet` | `PAUSE_PERMISSION_ID` | — (rotated in §3.6) |
| 12 | Grant | GuardianRelay | DAO | `UNPAUSE_PERMISSION_ID` | — |

Rows 3–4: SPP install grants EXECUTE on the DAO to agentSPP **unconditionally** (`docs:2044`). A plain and a conditional grant cannot coexist for the same triple, so the setup revokes the plain one and regrants with the condition in the same apply.

**Invariants asserted (not install rows):**

| Check | Expected |
|---|---|
| `DAO.isGranted(DAO, X, ROOT, "")` | true only for X = DAO; deployer, PSP, Admin plugin: false |
| `DAO.isGranted(DAO, humanSPP, EXECUTE, "")` | true, no condition |
| `agentSPP.isGranted(_, rand, CREATE_PROPOSAL, "")` for a random address | **false** |
| `EDIT_PERMISSION_ID`, `CANCEL_PERMISSION_ID` on agentSPP | granted to nobody (edit would unbind the PQ signature) |
| `UPDATE_STAGES`, `SET_TARGET_CONFIG`, `UPGRADE_PLUGIN`, `SET_TRUSTED_FORWARDER`, `UPDATE_RULES` on both SPPs | DAO only |
| `agentSPP.getCurrentTargetConfig()` | `(target = DAO, operation = Call)`. With `DelegateCall`, `DAO.execute` and the condition are skipped. |
| trusted forwarder, both SPPs | `address(0)` |
| **`getCurrentConfigIndex() > 0` on both SPPs** | true, and `getStages(idx).length` = 1 (agent) / 2 (human). Else `createProposal` reverts `StageCountZero` (`spp.sol:376-379`). |
| agentSPP stage0 | bodies = `[{relay, isManual: true, tryAdvance: false, resultType: Veto}]`, `approvalThreshold 0`, `vetoThreshold 1`, `voteDuration W`, `cancelable false`, `editable false` |
| humanSPP CREATE_PROPOSAL | `ANY_ADDR` with `MultisigMemberCondition(multisig)` (only guardians propose) |
| humanSPP stage0 | bodies = `[{multisig, isManual: false, tryAdvance: true, resultType: Approval}]`, `approvalThreshold 1`, `vetoThreshold 0`, `cancelable false`, `editable false` |
| `Multisig` plugin | members = the 3 demo guardians, threshold 2; `CREATE_PROPOSAL` open within the member gate; `MANAGE_MEMBERSHIP` → DAO; `UPDATE_SETTINGS` → DAO |
| `ExecuteSelectorCondition` allowlist | exactly the §2.5 pairs |

Output: `artifacts/permissions.json` + its sha256 in README.

### 2.7 Bootstrapping the Sepolia DAO

1. `DAOFactory.createDao` with the **Admin plugin** (admin = deployer) and `subdomain = <label>` (gives `<label>.dao.eth` → DAO, registrar-owned).
2. Off-DAO: `PSP.prepareInstallation` ×4 (humanSPP with its full 2-stage config; agentSPP with **zero stages**; `AgentSeatSetup` referencing agentSPP; `MultisigSetup.prepareInstallation` for the guardian plugin) + `MultisigSetup`-prepared membership list of the three demo guardians at threshold 2.
3. Admin proposal A, one batch: `grant(DAO, PSP, ROOT)` → `applyInstallation(humanSPP)` → `applyInstallation(multisig)` → `applyInstallation(agentSPP)` → `applyInstallation(AgentSeatSetup)` → `agentSPP.updateStages([{bodies:[relay…], …}])` → `humanSPP.updateStages([{bodies:[multisig…], …}])` → `revoke(humanSPP, ANY_ADDR, CREATE_PROPOSAL)` + `grantWithCondition(humanSPP, ANY_ADDR, CREATE_PROPOSAL, MultisigMemberCondition(multisig))` → `grantWithCondition(relay, ANY_ADDR, {VETO,Pause}, MultisigMemberCondition)` (rows 9–10) → `grant(multisig, DAO, MANAGE_MEMBERSHIP)` → `revoke(DAO, PSP, ROOT)`. The relay and condition addresses only exist after step 2's `AgentSeatSetup` prepare, which is why agentSPP starts with zero stages; both `updateStages` calls in the same batch are **mandatory**.
4. Admin proposal B: PSP uninstall Admin (its dangling `EXECUTE_PROPOSAL` grant is inert, `docs:1979`; audit records it).
5. `audit-permissions.ts` → `artifacts/permissions.json`. Any red row blocks the demo.

### 2.8 Configuration (no addresses in source)

| Source | Provides | Consumed as |
|---|---|---|
| `@aragon/osx-commons-configs@1.4.6` `dist/deployments/json/sepolia.json` (= `just switch sepolia`) | `DAOFactory` (`0xB815791c233807D39b7430127975244B36C19C8e`), PSP, SPP repo/setup, Multisig repo, Admin repo, ConditionFactory, DAO registrar | `scripts/gen-config.ts` → `config/sepolia.json` |
| `config/uniswap.sepolia.json` (data file) | factory `0x0227628f3F023bb0B980b67D528571c95c6DaC1c`, NPM `0x1238536071E1c677A632429e3655c799b22cDA52`, UniversalRouter `0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b`, WETH `0xfff9976782d46cc05630d1f6ebab18b2324d6b14` | same generator |
| G3 outputs | pool, stable token, 8004 registry + `canonical` flag, ENS parent + resolver | same generator |
| G1 output | `pqMode`, verifier (Sepolia or Base Sepolia) | `artifacts/pq-branch.json` → deploy script |

Foundry scripts read `config/sepolia.json` via `vm.readFile`; TS reads it via import. CI greps `src/` for `0x[0-9a-fA-F]{40}` and fails on a hit.

### 2.9 Demo call path

```
user/cron ──► Hermes: "keep WETH/<stable> LP centred, budget-aware"
  1. dao-liquidity-planner Steps 0–7 (pool, TWAP, range, fee tier; chain reads in DAO mode)
  2. Step 8': ProposalIntent v1 ──► envelope-validator
        V1 zod schema · V2 local rules · V3 eth_call EnvelopeCondition.isGranted(...)
        V4 eth_call DAO.execute(...) from=agentSPP · V5 exec-time risk · V6 diff
  3. keyd: digest (§3.3) → ML-DSA sign (alg per G1); [b] eth_call Base Sepolia verifier → verifiedOn
  4. tx ► AgentSeat.propose(...)        evidence: AgentProposed + PQCommitted events, gas = TBD (est. ~1.65M in (a))
         └► agentSPP.createProposal    evidence: ProposalCreated(id)
  5. stage 0 veto window W             evidence: no Vetoed event (or Vetoed → stops)
  6. anyone ► agentSPP.execute(id)
         └► DAO.execute(bytes32(id), [meter.consume, approve, approve, NPM.mint], 0)
               └► isGranted → EnvelopeCondition (live TWAP + calm + meter + pause)
               └► NPM.mint → position NFT, owner = DAO        evidence: tokenId, IncreaseLiquidity
  7. agent.last ENS text: set in the next human batch (registration file carries it meanwhile)
```

---

## 3. Post-quantum design

### 3.1 Key hierarchy

| Key | Alg | Lives in | Signs / does | Rotation | PQ? |
|---|---|---|---|---|---|
| Guardian keys (`K_h`) | secp256k1 | hardware wallets / team devices | governance approval (Multisig 2-of-3), veto, pause | DAO batch `removeAddresses`/`addAddresses` | **No**, residual |
| Operator key (`K_op`) | secp256k1 | hardware wallet | funds gas, registers 8004, submits human proposals (Multisig member, 1 of 3) | manual | **No** |
| Agent ECDSA (`K_ae`) | secp256k1 | VM `keyd` (tmpfs) | Ethereum txs; EIP-712 consent for `setAgentWallet` | `rotate-keys` | **No**; cannot act alone in (a) |
| Agent PQ (`K_apq`) | ML-DSA-44 (a) / ML-DSA-65 (b, c); FIPS 204 pure, with ctx | VM `keyd` | proposal digest (§3.3) | `rotate-keys` → `keyEpoch++` | **Yes** (enforcement per branch) |
| VM SSH host key (`K_host`) | ed25519 | VM | host auth | per `up` | No (auth); KEX is PQ-hybrid |
| Operator SSH client key | ed25519 (`sk-ssh-ed25519` if FIDO) | laptop | user auth | manual | No |
| SSH session keys | ML-KEM-768 + X25519 | ephemeral | confidentiality incl. injected Venice key | per session | **Yes (hybrid)** |
| AMD VCEK | ECDSA P-384 | silicon | attestation | AMD | **No**, residual |
| Venice API key | bearer | VM tmpfs, injected over PQ-KEX SSH after attestation check | inference auth | `rotate-keys --venice` | n/a |

### 3.2 What binds to what

```
attestation.REPORT_DATA (64B) = sha512("everfleet/v1" ‖ nonce_cli ‖ addr(K_ae) ‖ keccak(pk_apq) ‖ sha256(pk_host))   [SNP only]
ENS homie.$PARENT:
   addr()             = addr(K_ae)
   agent.pq.pkhash    = keccak(pk_apq)  == AgentSeat.pqPkHash
   agent.ssh.hostkey  = pk_host
   agent.tee.report   = ipfs://… (report + VCEK chain)
ERC-8004: ownerOf(agentId) = DAO, getAgentWallet(agentId) = addr(K_ae)
```
`everfleet verify <name>` recomputes every arrow from chain + IPFS and prints PASS/FAIL per arrow.

### 3.3 What is signed

```
actionsHash  = keccak256(abi.encode(Action[]))
metadataHash = keccak256(metadata)                     // metadata = ipfs CID of ProposalIntent + diff
digest = keccak256(abi.encode(TYPEHASH, chainId, seat, agentSpp, agentId, keyEpoch, nonce,
                              actionsHash, metadataHash, deadline))
pqSig  = ML-DSA.Sign(sk_apq, M = digest (32 B), ctx = "everstrat/agent-proposal/v1")
tx     = AgentSeat.propose(actions, metadata, deadline, pk_apq, pqSig, verifiedOn)   signed by K_ae
```

| Property | Mechanism |
|---|---|
| Replay, same chain | `nonce` in digest, incremented on success |
| Replay, cross-chain | `chainId`, `seat` in digest |
| Replay after rotation | `keyEpoch` in digest; old pk hash ≠ `pqPkHash` |
| Replay into another DAO/SPP | `seat`, `agentSpp` in digest |
| Signed ≠ executed actions | `EDIT_PERMISSION` never granted (audited); actions stored at create |
| Stale intent | `deadline` in `propose`; NPM `deadline` at execute; SPP `maxAdvance` expiry |
| Domain separation | FIPS-204 context string |

### 3.4 Verifier decision tree (gate G1, decided by H+5)

```
H0 ── vendor `eth-act/ml-dsa-fv` reference.hex (Apache-2.0, Lean-proved, EIP-8355 calldata)
 │     criteria: 3 NIST ACVP sigVer vectors pass / bit-flip fails / gas ≤ schedule / ctx must be ""
 │
 ├─ all criteria pass on Sepolia fork, two-tx flow  ─────────────────► (a) ENFORCED
 │
 ├─ else: Base Sepolia MLDSAVerifier 0xe42C6eF5b71834930faC33780bE730F7112a3a6B
 │        accepts 3 noble ml_dsa65 vectors and rejects a bit-flip via eth_call ──► (b) ATTESTED
 │
 └─ else, or nothing passes by H+5 ──────────────────────────────────► (c) LOGGED
```

| | (a) Enforced | (b) Attested | (c) Logged |
|---|---|---|---|
| Key | ML-DSA-44 | ML-DSA-65 | ML-DSA-65 |
| Where verified | `eth-act/ml-dsa-fv` bytecode, Sepolia, **tx 1**; `propose` consumes the approval in tx 2 | `eth_call` on Base Sepolia (163M gas exceeds any single tx; needs an RPC whose call gas cap allows it) | off-chain, `everfleet verify` with noble |
| Sepolia records | `PQAttested(digest, sigHash, pkHash)` then `PQCommitted(mode=Enforced, digest)` in `AgentProposed` | sig in calldata, `PQCommitted(mode=Attested, sigHash, pkHash, verifiedOn=(84532, verifier, block))` | sig in calldata, `PQCommitted(mode=Logged, sigHash, pkHash, "")` |
| Bit-flip demo | **tx 1 returns `0` → `propose` reverts `NotAttested`** (two failed-tx links) | Base `eth_call` returns false + `everfleet verify` FAIL; Sepolia tx still succeeds (not enforced) | `everfleet verify` FAIL |
| Envelope / guarding | unchanged | unchanged | unchanged |
| **Claim we may make** | "Every agent proposal requires a valid ML-DSA-44 signature, verified on-chain on Sepolia by formally verified bytecode, *and* an ECDSA signature: hybrid, enforced." | "Every agent proposal commits an ML-DSA-65 signature on Sepolia that anyone can check against a public on-chain verifier on Base Sepolia. Sepolia does not enforce it; capability is gated by ECDSA + ERC-8004 identity + the envelope." | "**PQ: logged, not enforced.** Every agent proposal carries an ML-DSA-65 signature; verification is off-chain." |
| Claim we may **not** make | "quantum-proof", "cheap" | "on-chain PQ enforcement", "PQ-gated" | anything on-chain about PQ |
| Gas (measured or est.) | verify 12.95M **measured**, proved bound = schedule; sig 2420 B + pk 1312 B calldata ≈ 75k; `propose` ≈ 1.2M est. Two txs, both under the 16.78M cap | no verify on Sepolia; sig 3309 B calldata | same as (b) |

**Why not the Fireblocks 1.23M figure:** it is ML-DSA-44 but with no public repo, no proof and no gas bound we can cite; 1.23M also cannot be reproduced without its exact pre-expansion assumptions. The eth-act artefact is slower but *citable*: a proved gas schedule and a Foundry differential harness against RustCrypto, Go and dilithium-py. On a hackathon, "proved" beats "claimed". A future EIP-8355 precompile collapses the 12.95M to precompile cost, which is the roadmap line.

**File plan:**

| File | Branch | Content |
|---|---|---|
| `contracts/src/pq/IPQVerifier.sol` | all | `verify(bytes pkAndSigAndMsg) returns (uint8)` — EIP-8355 shape, plus bool adapter |
| `contracts/src/pq/vendor/MlDsa44.hex` + `LICENSE` + `UPSTREAM` (repo, commit) | a | runtime bytecode verbatim; deployed in `DeployDao.s.sol` via `create` |
| `contracts/src/AgentSeat.sol` `attestPQ` + `pqApproval[digest]` (10 min TTL, consumed) | a | the two-tx enforcement |
| `contracts/test/pq/Vectors.t.sol` | a | ACVP sigVer vectors pass, bit-flip fails, non-empty ctx fails, gas ≤ schedule, replay of consumed approval reverts |
| `packages/keyd/scripts/gen-vectors.ts` | a, b | writes `contracts/test/pq/vectors/{44,65}.json` from `@noble/post-quantum` |
| `packages/pq-attest/src/base-sepolia.ts` | b | `eth_call` to the Base verifier with explicit gas, returns `{chainId, verifier, block, ok}` |
| `scripts/g1-probe.sh` | a, b | runs both probes, writes `artifacts/pq-branch.json` `{branch, alg, verifier, chainId, evidence[]}` |
| `packages/everfleet/src/verify/pq.ts` | all | pulls sig + pk from Sepolia calldata, verifies with noble; in (b) also re-runs the Base `eth_call` |
| `AgentSeatSetup` install param `pqMode` | all | read from `artifacts/pq-branch.json` by `DeployDao.s.sol` |

Every UI surface (`everfleet status`, README, `SUBMISSION.md`, ENS `agent.pq.mode`) prints the branch label verbatim.

### 3.5 SSH / KEM side

```bash
# VM sshd_config (bootstrap; OpenSSH ≥ 9.9). Ordered: ML-KEM if the client has it, else NTRU Prime.
KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512
HostKeyAlgorithms ssh-ed25519
PasswordAuthentication no
PermitRootLogin prohibit-password
# everfleet client: per-host, fail-closed, prints the KEX actually negotiated
ssh -o KexAlgorithms=mlkem768x25519-sha256,sntrup761x25519-sha512 -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile=~/.everfleet/<name>.known_hosts   # from ENS agent.ssh.hostkey + attestation
# preflight: ssh -Q kex | grep -Eq 'mlkem768x25519|sntrup761x25519' || abort "client lacks a PQ-hybrid KEX"
# label: "kex: mlkem768x25519" (preferred) or "kex: sntrup761x25519" — never the word "PQ" without the name.
```
Venice: `openssl s_client -groups X25519MLKEM768 -connect api.venice.ai:443` (OpenSSL ≥ 3.5); result reported, never claimed.

### 3.6 Rotation

`everfleet rotate-keys homie` → SSH (PQ KEX) → `keyd rotate` → new `K_ae'`, `K_apq'`, attestation → CLI drafts **one** humanSPP batch:

```
[ 8004.setAgentWallet(agentId, ae', deadline, sig_ae'),
  AgentSeat.setAgentKeys(agentId, keccak(pk_apq'), epoch+1),
  DAO.revoke(GuardianRelay, ae_old, PAUSE_PERMISSION_ID),
  DAO.grant (GuardianRelay, ae',    PAUSE_PERMISSION_ID),
  resolver.setAddr(node, ae'),
  resolver.setText(node, "agent.pq.pk" | "agent.pq.pkhash" | "agent.pq.epoch" | "agent.tee.report", …) ]
```
Keys, identity, brake rights and ENS move in one execute. Old keys stay valid until execute; a guardian can pause meanwhile.

### 3.7 Residual risk (verbatim for README; the bracketed sentence is replaced per G1 branch)

> **What our PQ layer does and does not protect.** [(a) Agent proposals require two signatures, secp256k1 (the Ethereum transaction) AND ML-DSA-44 (FIPS 204). The ML-DSA signature is verified on-chain in a separate `attestPQ` transaction by formally verified bytecode with a proved gas bound, and `propose` reverts unless a fresh, unconsumed approval for that exact digest exists. An adversary who breaks ECDSA, for example by recovering the agent's key from a public key every transaction exposes, still cannot create an agent proposal without the ML-DSA key. / (b) Agent proposals carry an ML-DSA-65 (FIPS 204) signature committed on Sepolia and checkable against a public on-chain verifier on Base Sepolia; Sepolia itself does not enforce it, so today an adversary who breaks the agent's ECDSA key can still propose inside the envelope. / (c) PQ: logged, not enforced. Agent proposals carry an ML-DSA-65 signature that is verified off-chain only.] SSH sessions to the agent host use hybrid ML-KEM-768 + X25519 key exchange, so recorded traffic (including the inference API key we inject) is not exposed to "harvest now, decrypt later". **Everything else is classical:** Ethereum accounts and transaction inclusion, the Safe owners who veto, pause and govern, ENS ownership, the AMD attestation chain (ECDSA P-384), SSH host and user authentication (ed25519), and the TLS to our inference provider unless it negotiates a hybrid group. An adversary with a cryptographically relevant quantum computer who targets a Safe owner key controls our governance regardless of the agent's PQ key. This is a **hybrid** system and a migration rehearsal for Ethereum's own PQ roadmap (EF "Lean Ethereum", ~2029). It is not "quantum-proof", and we do not claim it is.

---

## 4. ENS identity spec

### 4.1 Name tree

| Name | Network | Owner | Purpose |
|---|---|---|---|
| `$PARENT` (fresh `.eth` 2LD registered at G3; candidates in order: `everstrat-agents.eth`, `everstrat-dao.eth`, `evst-agents.eth`) | Sepolia | **DAO** (registered by operator, then transferred; DAO accepts ERC-721/1155 via its standard callbacks, `docs:3835`) | agent namespace; subnames issued/revoked only by governance |
| `homie.$PARENT` | Sepolia | **DAO** | the agent seat; `addr` = `agentWallet` |
| `<label>.dao.eth` | Sepolia | OSx `ENSSubdomainRegistrar` (not the DAO, `docs:5144`) | read-only pointer: resolves to the DAO address. Referenced from `agent.dao`. |
| `homie.agents.everstrat.eth` | mainnet | operator multisig | **[STUB, optional]** mirror of 4 records pointing at Sepolia artefacts; only if time allows by H+20 |

The DAO owns the agent's name, so **the agent cannot rename, re-point or re-key itself**.

**Why not the OSx DAO registrar for the agent name:** it owns every subnode and only sets an addr record. The DAO could neither mint `homie.` under it nor write the ENSIP-25 and PQ text records. A Sepolia 2LD costs test ETH only and gives the DAO real ownership.

### 4.2 ENSv2 compatibility
- **Reads go through the Universal Resolver** (viem `getEnsText` / `getEnsAddress`). No direct `ENSRegistry.resolver()` calls, no NameWrapper assumption.
- **No ENS dependency in the capability path.** `AgentSeat` gates on ERC-8004. ENS is discovery, verification, and the distribution channel for the PQ pk and SSH host key.
- **Sepolia is ENSv2** (probed 05.12): registration goes through `ETHRegistrar 0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3`, the name lands in the v2 `ETHRegistry 0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4` (a `PermissionedRegistry`), and subnames are minted by the DAO as the registry's permissioned minter. Resolvers are the v2 `PermissionedResolver` family; the v1 NameWrapper path is legacy on this chain and must not be used by the deploy script. `isAvailable` for all three candidate labels returned `true`.
- **The mainnet mirror, if built, is v1 today** (ENSv2 is mainnet-live per the docs, but our `everstrat.eth` sits on the legacy registrar) — so the mirror is a manual, ENS-app job and stays `[STUB]`.

### 4.3 Text records on `homie.$PARENT`

| Key | Value | Written by |
|---|---|---|
| **ENSIP-25** `agent-registration[<ERC-7930 registry>][<agentId>]` | `"1"` | DAO (humanSPP batch) |
| ERC-7930 for Sepolia | `0x0001` ‖ `0000` (eip155) ‖ `03` ‖ `aa36a7` (11155111) ‖ `14` ‖ `<20-byte registry>` (same layout as the mainnet example `0x000100000101148004a169…`) | — |
| `description` | `Everstrat LP agent. Proposes Uniswap v3 range changes inside an on-chain envelope; humans can veto.` | DAO |
| `url` | repo URL | DAO |
| `agent.dao` | `eip155:11155111:<DAO>` (and `<label>.dao.eth`) | DAO |
| `agent.seat` / `agent.envelope` | `eip155:11155111:<addr>` | DAO |
| `agent.pq.alg` | `ML-DSA-44` or `ML-DSA-65` (G1) | DAO |
| `agent.pq.mode` | `enforced` / `attested:base-sepolia` / `logged` (G1) | DAO |
| `agent.pq.pk` | `base64:<pk>` | DAO |
| `agent.pq.pkhash` | `0x…` = `AgentSeat.pqPkHash` | DAO |
| `agent.pq.epoch` | `1` | DAO |
| `agent.ssh.hostkey` / `agent.ssh.kex` | `ssh-ed25519 AAAA…` / `mlkem768x25519-sha256` | DAO |
| `agent.tee` / `agent.tee.report` | `aleph:sev-snp` \| `aleph:sev` \| `none` (G2) / `ipfs://…` | DAO |
| `agent.model` | `venice:deepseek-v4.1-flash` | DAO |
| `agent.skills` | `git+https://github.com/everstrat/dao-lp-skills@<commit>` | DAO |
| `agent.status` | `active` / `paused` / `revoked` | DAO (live truth: `GuardianRelay.paused`) |

`agent.*` keys are our convention, not standardized; README says so.

### 4.4 ERC-8004

**Registry choice (G3):** canonical Sepolia deployment if one exists at H0; otherwise deploy the reference implementation, labelled **"self-deployed registry, canonical ABI"** everywhere the address appears (README, registration file, `everfleet status`).

**Functions used (exact, `8004:*`):**

| Function | Used by | Line |
|---|---|---|
| `register(string agentURI) returns (uint256 agentId)` | operator, once | `8004:186` |
| `ownerOf(uint256)` (ERC-721) | `AgentSeat.propose` | — |
| `setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes signature)` | DAO via humanSPP; EIP-712 sig by `K_ae` | `8004:162` |
| `getAgentWallet(uint256 agentId) returns (address)` | `AgentSeat.propose`, `isMember`, verify | `8004:168` |
| `unsetAgentWallet(uint256 agentId)` | DAO (revocation) | `8004:169` |
| `giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)` | a guardian EOA that is **not** owner/operator (`8004:232`) | `8004:229` |

**Ordering (mandatory):** `register` (wallet = operator by default, `8004:159`) → `safeTransferFrom(op, DAO, agentId)` (**transfer clears `agentWallet`**, `8004:172`) → humanSPP batch `setAgentWallet(agentId, K_ae, deadline, sig)`. Setting the wallet before the transfer is wasted work.

Registration file (`agentURI` → `ipfs://…`):
```json
{
  "type": "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
  "name": "homie.$PARENT",
  "description": "Everstrat LP agent. Seat in an Aragon OSx DAO. Proposes Uniswap v3 liquidity changes validated by an on-chain envelope condition, signed secp256k1 + ML-DSA (mode per agent.pq.mode), subject to a guardian veto window. It cannot change its own limits.",
  "image": "ipfs://<avatar>",
  "services": [
    { "name": "ENS", "endpoint": "homie.$PARENT", "version": "v1" },
    { "name": "web", "endpoint": "<repo url>" },
    { "name": "OASF", "endpoint": "ipfs://<skills-manifest>", "version": "0.8",
      "skills": ["dao-liquidity-planner"], "domains": ["defi/liquidity-provision"] }
  ],
  "x402Support": false,
  "active": true,
  "registrations": [{ "agentId": "<id>", "agentRegistry": "eip155:11155111:<IdentityRegistry>" }],
  "supportedTrust": ["tee-attestation", "reputation"],
  "everstrat": {
    "registryKind": "canonical | self-deployed registry, canonical ABI",
    "dao": "eip155:11155111:<DAO>", "seat": "eip155:11155111:<AgentSeat>",
    "envelope": "eip155:11155111:<EnvelopeCondition>",
    "pq": { "alg": "<G1>", "mode": "<G1>", "pkhash": "0x…", "epoch": 1 },
    "tee": { "kind": "<G2>", "report": "ipfs://…" }
  }
}
```

Reputation **[STUB]**: one `giveFeedback(agentId, …, tag1="tradingYield", tag2="day", …)` from a guardian EOA after the demo execution. Validation registry: roadmap.

### 4.5 Identity gates capability; revocation

| Layer | Gate | Revocation | Latency |
|---|---|---|---|
| On-chain capability | `ownerOf(agentId)==DAO && getAgentWallet(agentId)==msg.sender && keccak(pqPk)==pqPkHash` | humanSPP: `unsetAgentWallet` or `setAgentKeys(…,0,…)`; transferring the NFT out also clears the wallet | timelock |
| Brake | `GuardianRelay.paused` in `AgentSeat` and `EnvelopeCondition` | any guardian, or the agent | 1 block |
| Discovery / trust | ENS `addr`, `agent.pq.*`, `agent.status`; ENSIP-25 ↔ 8004 two-way link | DAO sets `agent.status=revoked`, clears `addr`, or deletes the subname | timelock |
| Host access | `agent.ssh.hostkey` + attestation | `down` destroys the VM; new VM → new keys and records | minutes |

---

## 5. Skill repo

### 5.1 Strategy: lean new repo, not a monorepo fork

**Why:** judges should open a repo whose every file is the feature; a full `uniswap-ai` fork drags in bun CI, evals and docs and buries a ~30-file contribution in a 400-file tree.

- New repo `everstrat/dao-lp-skills` (MIT). `vendor/uniswap-ai/` holds `liquidity-planner` and `swap-planner` **verbatim** at a pinned upstream commit, with Uniswap's `LICENSE` and a `NOTICE` crediting them.
- `git remote add upstream https://github.com/Uniswap/uniswap-ai`; `scripts/sync-upstream.sh` fetches it and diffs `vendor/` against `upstream/<pinned>` paths. CI fails if vendored files drift from the pin.
- New skill frontmatter credits `liquidity-planner` with the upstream version and commit.
- Contracts, `everfleet` and `keyd` live in a second repo, `everstrat/agent-seat`, so the skill repo stays usable by DAOs that never run our stack.

```
dao-lp-skills/
├─ vendor/uniswap-ai/{liquidity-planner,swap-planner}/   # verbatim, pinned, LICENSE + NOTICE
├─ skills/
│  ├─ dao-liquidity-planner/
│  │  ├─ SKILL.md                     # Steps 0, 1–7 (+DAO deltas), 8', 9'
│  │  └─ references/{proposal-intent.schema.json, envelope-rules.md, diff-template.md}
│  └─ dao-swap-planner/SKILL.md       # [STUB] schema only
├─ packages/envelope-validator/       # TS, viem, zod; CLI `envelope-validate`
│  ├─ src/{schema,compile,rules,onchain,simulate,diff}.ts
│  ├─ src/adapters/{aragon-spp.ts, safe-batch.ts}
│  └─ test/ (valid, wrong-pool, recipient≠DAO, failsafe-map, out-of-TWAP, injected-metadata)
├─ scripts/sync-upstream.sh
├─ ADOPT.md                           # §5.5
└─ .github/workflows/ci.yml           # validator tests + vendor-pin check

agent-seat/
├─ contracts/{src,test,script}/       # AgentSeat, EnvelopeCondition, ExecMeter, GuardianRelay, Setup, pq/
├─ packages/{everfleet,keyd,pq-attest}/
├─ config/  scripts/  artifacts/
└─ README.md
```

### 5.2 SKILL.md changes (DAO mode)

| Step | Upstream | DAO-mode delta |
|---|---|---|
| **0 (new)** | — | Load `dao.json` (dao, agentSpp, seat, envelope); read envelope from chain (pools, widths, caps, budget left, paused). Paused → stop. |
| 1 intent | free-form | `{rebalance, open, close, collect}` on envelope pools only; amounts capped by remaining budget |
| 2 tokens | symbol → address, web search allowed | **Web-discovered tokens forbidden.** Tokens = `{token0, token1}` of allowed pools, from chain |
| 3–5 pools/metrics | DexScreener | Pool state from chain (`slot0`, `observe`, `liquidity`). DexScreener = advisory context, wrapped in `<untrusted>`, never enters the proposal |
| 6 range | presets | relative to **TWAP tick**, clipped to `[minWidth, maxWidth]` and `maxCenterDev` |
| 7 fee tier | choose | must be an allowed pool's fee |
| **8'** | deep link | emit `ProposalIntent v1` → `envelope-validate` → PASS: `{intent, actions, digest, diff}`; FAIL: stop, show rule id |
| **9'** | open browser | hand the bundle to `keyd`/Hermes `propose` tool (armed) or print it (dry-run). The skill never calls the chain to write. |

### 5.3 `ProposalIntent v1` schema

```json
{
  "$id": "https://github.com/everstrat/dao-lp-skills/schemas/proposal-intent-v1.json",
  "type": "object", "additionalProperties": false,
  "required": ["version","chainId","dao","kind","pool","position","deadline","rationale"],
  "properties": {
    "version": {"const": 1},
    "chainId": {"enum": [11155111, 1]},
    "dao":     {"type":"string","pattern":"^0x[a-fA-F0-9]{40}$"},
    "kind":    {"enum": ["open","rebalance","close","collect"]},
    "pool":    {"type":"string","pattern":"^0x[a-fA-F0-9]{40}$",
                "description":"MUST be a key of envelope.rules with allowed=true (validator V2/V3)"},
    "position": {"type":"object","additionalProperties":false,
      "properties": {
        "tokenId":   {"type":"string","pattern":"^[0-9]+$"},
        "tickLower": {"type":"integer"}, "tickUpper": {"type":"integer"},
        "amount0Desired": {"type":"string","pattern":"^[0-9]+$"},
        "amount1Desired": {"type":"string","pattern":"^[0-9]+$"},
        "slippageBps": {"type":"integer","minimum":1,"maximum":100}}},
    "deadline":  {"type":"integer","description":"unix s; ≥ now + W + 600, ≤ now + maxAdvance"},
    "rationale": {"type":"string","maxLength":800,
                  "description":"UNTRUSTED model prose; stored in IPFS metadata, never parsed"}
  }
}
```
The model never emits calldata, out-of-envelope addresses, or a recipient. `compile.ts` builds `Action[]` deterministically: open = `[meter.consume(notional, intentHash), approve0, approve1, npm.mint({…, recipient: DAO})]`; rebalance = `[consume, decreaseLiquidity, collect(recipient=DAO), burn, approve…, mint]`, ≤ 6 actions.

### 5.4 Validator pipeline (`envelope-validate intent.json --rpc $RPC --dao-config dao.json`)

| Stage | Check | Failure output |
|---|---|---|
| V1 | zod schema; checksummed; no extra keys | `E_SCHEMA path=…` |
| V2 | pool allowlisted; ticks aligned; width; center vs TWAP; calm; caps; deadline window | `E_RULE id=CENTER_DEV want≤600 got=812` |
| V3 | **authoritative**: `eth_call EnvelopeCondition.isGranted(dao, agentSpp, EXECUTE_ID, encode(execute(0x0, actions, 0)))` | `E_ONCHAIN_DENY` (+ V2 reason) |
| V4 | `eth_call DAO.execute(...)` `from: agentSpp` → decode `IncreaseLiquidity` | `E_SIM revert=…` |
| V5 | re-run V3 with state override `timestamp + W` where the RPC supports it; otherwise skip with notice | `W_EXEC_RISK` / `N_V5_SKIPPED` |
| V6 | render diff | — |

```
── Everstrat agent proposal (dry-run) ─────────────────────────
 pool        WETH/<stable> 0.05%  0x…   (allowlisted ✓)
 range       [lower, upper] → [lower', upper']   width ✓ (200–4000)
 center      mid  TWAP(600s)  dev ✓ (≤600)   calm ✓ (≤50)
 amounts     <from simulation>   notional <computed>
 budget 24h  <spent>/<max>   execs n/3   cooldown ok
 recipient   DAO ✓      failsafe map 0 ✓      actions ≤6 ✓
 on-chain    EnvelopeCondition.isGranted = true   simulate(as agentSPP) = OK
 executes    no earlier than +W   deadline <ts>
 pq          mode <enforced|attested|logged>
 rationale   <untrusted> … </untrusted>
───────────────────────────────────────────────────────────────
```
(Every number in the diff comes from chain reads or the simulation; none are typed in.)

### 5.5 Adopting it without Everstrat
1. Any OSx DAO: install SPP (agent pipeline), the Multisig plugin is optional if you already have a governance body, then `AgentSeatSetup` from our PluginRepo with your body address, pools and limits. Same §2.6 matrix; no hard-coded address.
2. Point the skill at `dao.json` (4 addresses + RPC). Step 0 reads the rest from chain.
3. **Non-Aragon DAOs (advisory):** `--adapter safe-batch` emits Safe Transaction Builder JSON; V1, V2, V4 (from the Safe) run, V3 skipped, output marked **"advisory: no on-chain envelope"**. This is the only place Safe survives.
4. Own agent identity: `everfleet init --parent <your-name>.eth`.

---

## 6. Threat model (top 8)

| # | Attack | Mitigation | Residual |
|---|---|---|---|
| T1 | **Prompt injection** via pool/token metadata, DexScreener, other proposals' IPFS metadata, the operator chat channel (iPad/Telegram) | Model output is `ProposalIntent` only (enums + numbers, no free addresses, no recipient). Tokens/pools from the chain allowlist. External strings in `<untrusted>`, never parsed. V3 = on-chain predicate. Chat can trigger planning, never arming. | Bad-but-legal range (bounded by T3) |
| T2 | **Envelope drain by splitting** | `ExecMeter` cumulative 24h count + notional + min gap; action[0] with `failMap == 0`; `maxProposalsPerDay` in `AgentSeat` | ≤ `maxNotional`/day of exposure changes; funds never leave (`recipient == DAO`) |
| T3 | **TWAP/spot manipulation inside bounds** | Calm guard at execute; center vs TWAP; min width; cooldown; bound stated in §2.5; mainnet uses 30-min TWAP on deep pools; V5 warns | Thin Sepolia pools are cheap to move; we state the bound |
| T4 | **Agent key compromise** | In (a) both keys needed; in all branches only in-envelope proposals; veto window; instant pause (agent can self-pause); rotation via humanSPP; pinned commits | One budget window of bounded LP. In (b)/(c) the PQ key adds no protection against ECDSA theft (stated in §3.7). |
| T5 | **Replay / signature confusion** | Digest binds chainId, seat, spp, agentId, epoch, nonce, actionsHash, metadataHash, deadline; FIPS-204 ctx; no EDIT permission | none known |
| T6 | **Governance mis-wiring** (open CREATE_PROPOSAL, DelegateCall target, failsafe map, zero stages, plain EXECUTE left beside the conditional one) | §2.6 matrix in `AgentSeatSetup`, asserted by `audit-permissions.ts` post-deploy and in CI against a fork deploy; condition rejects `failMap ≠ 0` | Bespoke condition unaudited; kept <300 LoC; audited `ExecuteSelectorCondition` does target/selector |
| T7 | **Guardian griefing / spam** | Veto only stops the agent. DAO-side `removeAddresses` updates `MultisigMemberCondition` in the same block. Spam bounded by `maxProposalsPerDay` + gas + `maxExecs`. Relay has no approve path, so a guardian cannot flip a veto back. | — |
| T8 | **"Judge distrusts the demo"** | (a) `everfleet verify` reproduces from chain + IPFS; tx table. (b) Tx sender = `agentWallet`; no Safe tx in the agent path — and no Safe in the DAO either. (c) Live negative txs: `EnvelopeViolation`, execute-time failure after tightening. (d) PQ: branch-specific negative (§3.4) + label. (e) Attestation + `REPORT_DATA` recompute; label if not SNP. (f) ENS: capability needs the 8004 identity that ENSIP-25 links; PQ pk fetched from ENS by `verify`; rotation updates ENS atomically. | Honest labels beat silent fallbacks |

---

## 7. Demo script

### 7.1 Pre-staged

| Item | Command | Artifact |
|---|---|---|
| Gates | `scripts/g1-probe.sh`, `everfleet up --dry-run`, `scripts/g3-chain.ts` | `artifacts/{pq-branch,tee-kind,g3}.json` |
| DAO + plugins | `forge script script/DeployDao.s.sol --rpc-url $SEPOLIA --broadcast --verify` | verified contracts |
| Permission audit | `pnpm audit-permissions --dao $DAO > artifacts/permissions.json` | JSON + sha256 |
| Pool warm-up | not needed — 0.05% pool cardinality is 900 and `observe` answers (G3, 05.12) | — |
| Treasury | DAO funded with test WETH + stable | deposit txs |
| Agent up | `everfleet up homie --parent $PARENT --venice-key-file ./venice.key --arm` | Aleph instance id, attestation on IPFS, ENS records, agentId, executed humanSPP proposal |
| Migration rehearsal | `forge script script/Migrate.s.sol --fork-url $MAINNET` | `artifacts/migrate-fork.log` (not broadcast) |

### 7.2 Live (≈5 min)

| t | Action | Judge sees | Evidence |
|---|---|---|---|
| 0:00 | "Everstrat is live on mainnet. Our agent couldn't sign anything before today, and it still can't steal anything." `everfleet status homie` | ENS name, agentId (+ registry kind), seat, epoch, `tee:` (G2), `ssh kex ✓`, `pq: <mode>`, budget, paused | — |
| 0:30 | `everfleet verify homie.$PARENT` | PASS/FAIL per arrow (§3.2) | `verify-<ts>.json` |
| 1:00 | `everfleet ssh homie -- hermes run "recentre the LP"` | Steps 0–7, diff, `V3 isGranted=true`, `V4 OK` | `intent.json`, `bundle.json` |
| 1:45 | agent (armed) `propose` — in (a) this is **two txs**: `attestPQ` (12.95M gas, proved verifier) then `propose` | `PQAttested` then `AgentProposed` + `PQCommitted` | **tx #1, tx #2** |
| 2:15 | **Injection**: `hermes run --context ./evil-pool-meta.json …` | `E_SCHEMA` / pool not allowlisted; nothing reaches chain | `evil-run.log` |
| 2:35 | **Bypass**: `everfleet debug force-propose --recipient 0xEvil` | on-chain revert `EnvelopeViolation()` | **tx #3 (failed)** |
| 2:50 | **PQ negative**: `everfleet debug force-propose --flip-pq-bit` | (a) `attestPQ` returns false, then `propose` reverts `NotAttested`; (b)/(c) `everfleet verify` FAIL + label | **tx #4 (failed)** in (a); log in (b)/(c) |
| 3:05 | (cut to after W) `everfleet execute <id>` from a random EOA | `IncreaseLiquidity`, NFT minted to DAO | **tx #5**, tokenId |
| 3:40 | `everfleet pause --as guardian1` → `hermes run …` stops at Step 0 | `Paused(guardian1)` | **tx #6** |
| 3:55 | `everfleet veto <id2> --as guardian2` on a second proposal | `Vetoed`; later `execute` reverts | **tx #7, #8 (failed)** |
| 4:15 | humanSPP proposal from `up`: Multisig 2-of-3 approval → timelock → execute | humans signed the envelope | links |
| 4:35 | ENS app page of `homie.$PARENT`, 8004 entry, repos | — | — |

### 7.3 `everfleet up` internals (dry-run unless `--arm`)

```
everfleet up <name> --parent $PARENT --venice-key-file F [--arm] [--tee snp|sev|none]
 1 preflight     chain=11155111, op balance, config/sepolia.json, ssh -Q kex has mlkem, aleph CLI
 2 aleph         POST /instances (signed message, REST) with image hash, size, ssh_key; confidential flag if G2 allows → vm id, ipv6
 3 attest        nonce=rand32 → report → VCEK chain + measurement → REPORT_DATA (SNP) | label (SEV/none)
 4 ssh (PQ KEX)  host key pinned from attestation-bound value; bootstrap (Hermes@commit, skills@commit, keyd)
 5 keygen        keyd init → {addr_ae, pk_apq (alg per G1), pk_host, report}; sig_ae = EIP-712 setAgentWallet consent
 6 secrets       Venice key → /run/keyd/venice (tmpfs) over the PQ-KEX session
 7 identity      8004.register(agentURI) by op → safeTransferFrom(op, DAO, id)    # transfer BEFORE wallet-set
 8 governance    humanSPP.createProposal([setAgentWallet, AgentSeat.setAgentKeys, ENS setSubnodeRecord + setAddr
                   + setText×N (incl. ENSIP-25), GuardianRelay grant PAUSE to addr_ae, meter.setBudget]) → Multisig 2-of-3 approval
 9 fund          send gas float to addr_ae
10 dry-run loop  until AgentSeat.agentId==id && pqPkHash==keccak(pk_apq) && !paused  (armed = chain fact)
```

---

## 8. Judge narrative (three sentences)

1. **(Uniswap)** *An AI agent holds a real seat in a live DeFi DAO and manages Uniswap v3 liquidity: Uniswap's own `liquidity-planner` skill now emits governance calldata instead of a deep link, and every position it mints has passed an on-chain condition that reads the pool's own TWAP and refuses anything outside limits the model can't change.*
2. **(ENS)** *The agent is `homie.$PARENT`, a name owned by the DAO rather than the agent, linked both ways to its ERC-8004 identity via ENSIP-25, and the place anyone finds its post-quantum public key, SSH host key and TEE attestation, so revoking or rotating the agent is one governance action that updates its name, keys and permissions together.*
3. **(Both)** *One command takes an operator from a funded wallet to a hosted agent that signs its proposals with a post-quantum key and can propose LP moves; any human guardian can veto or brake it, and every claim in this demo is a transaction or record you can verify yourself.*

---

## 9. Open questions (remaining; ranked, with defaults)

Resolved since r1: ENSIP-25 format (fact 7), SPP empty params (fact 2), OSx on Sepolia (fact 5), Uniswap Sepolia addresses (fact 6), -44 vs -65 (§3.4), 8004 default (§4.4), ENS name (§4.1).

| # | Question | Default if unanswered |
|---|---|---|
| Q1 | Can the Everstrat v3 strategy contracts be redeployed to Sepolia under DAO ownership, and what is the rebalance ABI? | **No.** Demo uses NPM directly; strategy adapter fork-tested only, [STUB]. |
| Q2 | Sepolia guardians for the demo? | New OSx Multisig plugin, 2-of-3, three team keys, labelled "demo guardians". No Safe. Mainnet 3-of-5 Safe untouched (it is what migration replaces). |
| Q3 | Demo timings W = 5 min, timelock = 10 min? | **Yes.** Mainnet values documented beside them. |
| Q4 | Mainnet ENS mirror? | Only if done by H+20; 4 records (ENSIP-25, `agent.dao`, `agent.pq.pkhash`, `url`). |
| Q5 | Envelope numbers and gas float? | §2.5 demo column; 0.05 ETH gas float. |
| Q6 | Team list for the submission form? | Operator fills; `SUBMISSION.md` leaves it `TBD`. |

---

## Appendix: H0 gate checklist (single list)

1. **G1** — verifier candidates, licence, SHAKE vs keccak variant, ctx support, noble vectors; Base Sepolia `eth_call` with ≥170M gas cap. → `artifacts/pq-branch.json`.
2. **G2** — Aleph confidential flags, SNP vs SEV, boot time; SSH preflight accepts `mlkem768x25519` **or** `sntrup761x25519` (host has 9.2, no mlkem). → `artifacts/tee-kind.json`.
3. **G3** — done 05.12 except 8004 and the upstream pin: pools `0x3289…eff1` / `0x6ce0…9b50` both answer `observe`, ENSv2 `isAvailable` true for all labels, DAOFactory matches `0xB815…8e`. Remaining: ERC-8004 Sepolia canonical address or self-deploy (labelled), `uniswap-ai` commit to pin. → `config/sepolia.json`, `artifacts/g2-g3.json`.

Ordered tickets: `BUILD-TICKETS.md`.
