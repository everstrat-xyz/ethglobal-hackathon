# Round 2 — decision-complete consolidation

r1 is accepted as the spine. Do **not** rewrite it. Produce `design/DESIGN.md`: r1 merged with the verified facts and corrections below, decision-complete, plus the submission pack. Keep tables/code, drop hedging language, keep the honest labels.

## Verified since r1 — treat as fact, cite the source line

1. **SPP optimistic stage is real and documented** (`aragon-docs-full.md` §"the three stage shapes"): bodies = Veto, `approvalThreshold = 0`, `vetoThreshold > 0`, `voteDuration` = the veto window; effective floor = `max(minAdvance, voteDuration)`. A single veto body with `vetoThreshold = 1` is an absolute veto and vetoes trump approvals. Your §2.2/§2.6 design holds.
2. **SPP `createProposal` real signature** (`spp.sol:366`): `createProposal(bytes metadata, Action[] actions, uint128 allowFailureMap, uint64 startDate, bytes[][] proposalParams)`. Empty `bytes[][]` is accepted and falls back to empty params (`spp.sol:429`). Fix the sketch in §2.4 — it currently uses the shorthand `(metadata, actions, 0, 0, new bytes[][](0))` without types; make it exact.
3. **`reportProposalResult` is not auth-gated** (`spp.sol:277`): it reverts if the proposal is missing or the stage is not yet active, and *ignores* reports from any address that is not a configured body of that stage. So `GuardianRelay` must be the configured body, and the `SafeOwnerCondition` on `relay.veto` is what restricts who may pull the trigger. Add the stage-active check to the relay (`agentSpp.getProposalState(id)` or equivalent) so a veto before the stage opens reverts cleanly instead of being swallowed.
4. **SPP reverts `StageCountZero` if stages were never set** (`spp.sol:376-379`). The zero-stage install → `updateStages` ordering in §2.7 is mandatory; assert it in `audit-permissions.ts` as a post-condition (`getCurrentConfigIndex() > 0`), not just a comment.
5. **Aragon OSx v1.4.0 is deployed on Sepolia**, including `StagedProposalProcessor{,Setup,Repo}`, `Multisig{,Setup,Repo}`, `ConditionFactory` path, `DAOFactory = 0xB815791c233807D39b7430127975244B36C19C8e`. Addresses come from `just switch sepolia` / `@aragon/osx-commons-configs@1.4.6/dist/deployments/json/sepolia.json` — never hard-code them in source.
6. **Uniswap v3 Sepolia**: factory `0x0227628f3F023bb0B980b67D528571c95c6DaC1c`, NPM `0x1238536071E1c677A632429e3655c799b22cDA52`, UniversalRouter `0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b`, WETH `0xfff9976782d46cc05630d1f6ebab18b2324d6b14`.
7. **PQ gas reality**: full ML-DSA-65 verification is ~163M gas in pure Solidity (above the 36M L1 block limit); ML-DSA-44 is the only benchmarked usable on-chain target (~1.23M gas, Fireblocks). The live Base Sepolia `MLDSAVerifier` is **ML-DSA-65** at 163M and cannot run on an L1 single tx. ENSIP-25 exact key confirmed: `agent-registration[<ERC-7930 registry>][<agentId>]`, value `"1"`.

## Corrections to make

- Replace §3.4's "verify H0–H3" hand-wave with a **decision tree and a file plan**: (a) if an open-source ML-DSA-44 verifier with FIPS-204 SHAKE + ctx is found and its vectors match `@noble/post-quantum`, deploy it to Sepolia and enforce on-chain; (b) if only the -65 verifier is available, run the PQ check **on Base Sepolia** (live contract above) and commit `{sigHash, pkHash, verifiedOn}` into the Sepolia event — the guarding envelope is unchanged; (c) if neither interoperates by H+5, commit the sig and verify off-chain, label **"PQ: logged, not enforced"**. Say exactly which claim each branch supports.
- Demo ENS: we may not control `everstrat.eth` on Sepolia. Default to the **OSx DAO ENS subdomain registrar** (`DAOENSSubdomainRegistrar`, deployed on Sepolia) so the DAO owns `homie.<dao-subdomain>`; keep the mainnet mirror optional. Do not assume a name we hold.
- ERC-8004 on Sepolia is unconfirmed. Default: canonical deployment if one exists, otherwise deploy the reference implementation and label **"self-deployed registry, canonical ABI"**. List the exact functions used (`register`, `setAgentWallet`, `getAgentWallet`, `ownerOf`, `giveFeedback`) and note that a transfer clears the wallet — so wallet-set must come after transfer.
- Skill repo: prefer a **lean new repo** that vendors the two upstream skills with attribution, plus an `upstream` remote, over forking the whole monorepo (bun CI, evals, docs). Judges want a usable artifact, not a 400-file diff. Justify in one line.

## Also produce in `design/`

`SUBMISSION.md` — ETHGlobal form fields: project name, one-line tagline, 250-word description, track = Ship a Feature, sponsor answers for Uniswap and ENS (each ≤120 words, each naming its own prize without sounding bolted on), "what is real / what is simulated" table, setup steps a judge can run, tx table placeholder, team, and the 3-sentence narrative from §8. No invented numbers; every figure either on-chain or marked `TBD`.

`BUILD-TICKETS.md` — the §Appendix A plan rewritten as ~24 ordered tickets, each with: an owner (A = contracts/chain, B = skill/CLI/infra, C = docs/evidence), acceptance check, and hard dependency. Mark the H+16 freeze. Put the three H0 gates first (verifier, Aleph/SSH, Sepolia pool + OSx addresses) because they can invalidate scope.

## Still answer

Short section "**What r1 got wrong**" at the top of DESIGN.md — the SPP call typing, the ENS name assumption, the verifier hand-wave, and anything else you now see. Then the merged body. Keep it tight; this file is the build contract.
