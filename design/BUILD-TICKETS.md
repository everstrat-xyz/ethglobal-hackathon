# BUILD TICKETS — 24h plan (contract: `DESIGN.md`)

Owners: **A** = contracts/chain · **B** = skill/CLI/infra · **C** = docs/evidence (shared; whoever is unblocked).
Repos: `agent-seat` (contracts, everfleet, keyd) and `dao-lp-skills` (skills, validator).
Rule: a ticket is done when its acceptance check passes **and** its artifact is committed. "Dep" = hard dependency; nothing starts before its deps are done.

## H0 gates — run first; each can change scope

| # | Ticket | Owner | Window | Acceptance check | Dep | If it fails |
|---|---|---|---|---|---|---|
| **G1** | **PQ verifier gate.** Find an ML-DSA-44 EVM verifier (Fireblocks, then ZKNoX; **resolved 05.12: `eth-act/ml-dsa-fv`**); check licence, FIPS-204 SHAKE (not keccak variant), ctx. Generate noble vectors (`keyd/scripts/gen-vectors.ts`). Run `Vectors.t.sol` on a Sepolia fork. In parallel probe Base Sepolia `0xe42C6eF5b71834930faC33780bE730F7112a3a6B` with `ml_dsa65` vectors by `eth_call`. | A (B writes vector script) | H0–H5 | `artifacts/pq-branch.json` = `{branch: a\|b\|c, alg, verifier, chainId, evidence[]}`. (a) needs 3 vectors pass + bit-flip fail + wrong-ctx fail + gas logged. (b) needs the Base call to return true on 3 vectors and false on bit-flip. | — | Branch (c), label "PQ: logged, not enforced" (DESIGN §3.4) |
| **G2** | **Aleph + PQ SSH gate.** `POST /instances` (confidential if offered) → boot → `ssh -o KexAlgorithms=mlkem768x25519-sha256` → fetch attestation report with our nonce. | B | H0–H8 | `artifacts/tee-kind.json` ∈ {`aleph:sev-snp`, `aleph:sev`, `none`} with report or reason; SSH session log shows `kex: mlkem768x25519-sha256` | — | SEV → "image measured, keys unbound"; no confidential → `tee: none`; no Aleph → any VPS, `tee: none` |
| **G3** | **Sepolia chain facts.** `scripts/gen-config.ts` from `@aragon/osx-commons-configs@1.4.6` + `config/uniswap.sepolia.json`; pick WETH/stable pool via `factory.getPool`, run `observe([600,0])`; register ENS 2LD `$PARENT` (first free of `everstrat-agents.eth`, `everstrat-dao.eth`, `evst-agents.eth`); find canonical ERC-8004 Sepolia registry; pin upstream `uniswap-ai` commit. | A | H0–H2 | `config/sepolia.json` exists, DAOFactory = `0xB815791c233807D39b7430127975244B36C19C8e`; `observe` succeeds; `ENS.owner(namehash($PARENT))` (or wrapper owner) = deployer; `artifacts/g2-g3.json` has `registry`, `canonical: bool`, `upstreamCommit` | — | Pool: cardinality 64 + spaced swaps, else 0.3% tier. 8004: self-deploy (T09). ENS: next label. |

## Build

| # | Ticket | Owner | Acceptance check | Dep |
|---|---|---|---|---|
| T01 | Evidence skeleton: `artifacts/`, `scripts/txtable.ts` (Foundry broadcast JSON → markdown tx table), README skeleton with real/simulated table and §3.7 residual-risk text with branch slots | C | `pnpm txtable` renders a table from a dummy broadcast file | — |
| T02 | `ISPPMin` + `ExecMeter` + `GuardianRelay` (state pre-checks, veto-only) + `MultisigMemberCondition` (live membership, fails closed, constructor shape-check) + unit tests | A | `forge test`: selector `0x35ade049` asserted; veto on executed/canceled proposals reverts, veto on an active or advanceable one reports; meter cooldown/budget/window reset; condition true for member, false for outsider, false when the membership read reverts | — |
| T03 | `EnvelopeCondition` + NPM adapter + negative suite (wrong pool, recipient ≠ DAO, failMap ≠ 0, meter not action[0], off-centre, not calm, width, multicall, value ≠ 0, paused) | A | all negatives return false; happy batch true on a Sepolia fork with the G3 pool | G3 |
| T04 | `AgentSeat` with `pqMode` (a/b/c), rate limit, nonce, epoch; exact `createProposal(metadata, actions, uint128(0), uint64(0), new bytes[][](0))` | A | fork tests: happy propose; wrong wallet, not-DAO-owned, wrong pk hash, bad sig length, expired, paused, out-of-envelope all revert; in (a) a bit-flipped signature attests false and `propose` then reverts `NotAttested`, a signature over another digest reverts `BadPqSig` | G1, T02, T03 |
| T05 | `AgentSeatSetup` returning the §2.6 matrix (incl. revoke plain EXECUTE + conditional regrant, revoke `ANY_ADDR` CREATE_PROPOSAL) | A | fork install via PSP succeeds; permission ops equal §2.6 rows 1–12 | T04 |
| T06 | `keyd`: secp256k1 + ML-DSA (44/65 per G1) keygen in tmpfs, digest builder (byte-identical to `AgentSeat`), EIP-712 `setAgentWallet` consent; (b) calls `pq-attest` for `verifiedOn` | B | digest matches Solidity for 3 fixtures; sig verifies with noble; consent sig accepted by registry on fork | G1 |
| T07 | Lean skill repo: vendor `liquidity-planner` + `swap-planner` at pinned commit, `LICENSE`/`NOTICE`, `upstream` remote, `sync-upstream.sh`, CI vendor-pin check | B | CI green; `sync-upstream.sh` reports zero drift | G3 |
| T08 | `ProposalIntent v1` schema + `compile.ts` + validator V1–V2 + fixtures | B | 6 fixtures give the expected PASS / `E_*` codes | T07 |
| T09 | ERC-8004: use canonical registry, or deploy reference impl labelled "self-deployed registry, canonical ABI"; registration JSON pinned to IPFS | A | `register` → `safeTransferFrom(op, DAO)` on fork leaves `getAgentWallet == 0`; JSON CID recorded | G3 |
| T10 | `DeployDao.s.sol`: Admin bootstrap → prepare ×4 (humanSPP, Multisig, agentSPP, AgentSeatSetup) → batch (ROOT to PSP, apply ×4, both `updateStages`, humanSPP CREATE_PROPOSAL → MultisigMemberCondition, VETO/PAUSE → same condition, MANAGE_MEMBERSHIP → DAO, revoke PSP ROOT) → uninstall Admin | A | fork run completes; reads `config/sepolia.json` + `pq-branch.json`; CI address-grep on `src/` clean | T05, T09 |
| T11 | `audit-permissions.ts` with every §2.6 row + invariant, including `getCurrentConfigIndex() > 0` and stage shape on both SPPs, random-address CREATE_PROPOSAL false | A | green on fork deploy; **red** on a deliberately broken deploy that skips `updateStages` | T10 |
| T12 | Sepolia deploy + verify on Etherscan; pool warm-up if G3 needed it; fund treasury | A | `audit-permissions` green on Sepolia; `artifacts/permissions.json` + sha256 committed | T10, T11 |
| T13 | Validator V3–V6 against deployed contracts; diff renderer (all numbers from chain/sim) | B | valid fixture: V3 true, V4 decodes `IncreaseLiquidity`; recipient fixture: `E_SCHEMA` | T08, T12 |
| T14 | `dao-liquidity-planner/SKILL.md` Steps 0–9' + references | B | a dry-run in Hermes produces an intent that passes T13 | T13 |
| T15 | Identity + governance wiring on Sepolia: 8004 register → transfer → humanSPP batch (`setAgentWallet`, `setAgentKeys`, ENS `setSubnodeRecord` + `setAddr` + text records incl. ENSIP-25, PAUSE grant, budget) → Multisig 2-of-3 approval → timelock → execute | B (A reviews batch) | `AgentSeat.isMember(addr_ae) == true`; Universal Resolver returns ENSIP-25 record = `"1"` and `agent.pq.pkhash == AgentSeat.pqPkHash` | T06, T12, G3 |
| T16 | `everfleet up / status / verify / pause` (dry-run default, `--arm`) on top of G2 | B | `verify homie.$PARENT` prints all PASS on Sepolia; `status` shows tee/kex/pq labels from artifacts | G2, T15 |
| T17 | Hermes integration: `propose` tool (dry-run / armed), skill installed at pinned commit in VM | B | Hermes produces a bundle in dry-run; armed mode sends `AgentSeat.propose` | T14, T16 |
| T18 | **E2E happy path on Sepolia**: propose → W → execute from random EOA → NFT owned by DAO | A | tx #5 and #6 in the tx table; `NPM.ownerOf(tokenId) == DAO` | T12, T15, T17 |
| T19 | **Negative txs on Sepolia**: bypass (`EnvelopeViolation`), PQ bit-flip (branch a revert, else verify FAIL log), veto + failed execute, tighten envelope → in-flight execute fails, pause | A | each has a tx or log in `artifacts/`; tx table rows 7–10 filled | T18 |
| T20 | `Migrate.s.sol` mainnet-fork rehearsal (not broadcast) | A | `artifacts/migrate-fork.log` shows Safe+Timelock → DAO ownership on fork | T10 |

### ━━━━━━━━ H+16 FEATURE FREEZE ━━━━━━━━
After this line: fixes, labels, docs and evidence only. Any of T01–T20 not done by H+16 is cut or labelled, not finished. T20 is the first to cut.

| # | Ticket | Owner | Acceptance check | Dep |
|---|---|---|---|---|
| T21 | README final: real/simulated table, residual-risk paragraph with the G1 branch sentence, gate artifacts linked, permissions sha256 | C | every row links a tx, address or artifact; no number without a source; grep for "quantum-proof" returns only the disclaimer | T18, T19 |
| T22 | Judge-run check: follow `SUBMISSION.md` setup steps on a clean machine/container | C | all four steps succeed as written; fixes go back into the doc | T16, T21 |
| T23 | Demo rehearsal ×2 + recording (DESIGN §7.2), pre-staged segments linked | C (A+B on keys) | ≤5 min video; every on-screen tx in the tx table | T19, T22 |
| T24 | `SUBMISSION.md` fill: tx table, branch lines, team; delete non-shipped branch lines; optional mainnet ENS mirror only if done by H+20 | C | no `{…}` placeholder left except `Team` if operator hasn't supplied it; form submitted | T23 |

## Timeline view

| Hours | A | B | C |
|---|---|---|---|
| H0–2 | **G3**, G1 search | G1 vector script, **G2** start | T01 |
| H2–5 | **G1** decision, T02, T03 | G2, T07 | — |
| H5–9 | T04, T05, T09 | **G2 decision by H+8**, T06, T08 | ENS/8004 JSON drafts |
| H9–13 | T10, T11, T12 | T13, T14, T15 | — |
| H13–16 | T18, T19, T20 | T16, T17 | — |
| **H16** | **freeze** | **freeze** | |
| H16–24 | fixes | fixes | T21–T24 |
