# agent-seat — build progress

Spec: `design/DESIGN.md`. Started 2026-12-05, deadline 2026-12-06.

## Done

- Foundry 1.10 in `~/.foundry/bin` (not on PATH by default).
- G1 verifier vendored: `contracts/src/pq/MlDsa44.hex` from `eth-act/ml-dsa-fv` (Apache-2.0, Lean-proved), with `UPSTREAM.md` pin and licence copy.
- **G1 branch (a) proven locally:** `contracts/test/MlDsa44VerifierProbe.t.sol` etches the bytecode and runs 46 ACVP fixtures: 14 valid return `1`, 32 negatives (20 bit-flips, truncations, hint/norm cases) return `0`, 0 mismatches. Gas 13.06M, under the EIP-7825 16.78M per-tx cap. Result: `design/artifacts/pq-branch.json`. Artifacts are also in the vault at `Topics/agentic-markets-design/artifacts/`.
- `EnvelopeCondition` + `ExecMeter`, 14 tests. A valid mint passes; recipient, width, centre, calm (spot vs TWAP), cap, undeclared notional, pause, selector-deny and wrong-pipeline all fail closed. The meter counts, caps, enforces cooldown and is DAO-only. All five selectors (`mint`, `decreaseLiquidity`, `collect`, `burn`, `approve`) match `cast sig`.
- `GuardianRelay` (veto + pause/unpause + agent self-pause, guardian condition consulted directly, stage-active pre-check), 11 tests.
- `MultisigMemberCondition` (live membership on the DAO's Multisig plugin, fails closed, constructor shape-check), 7 tests.
- `AgentSeat` with the two-tx `attestPQ` → `propose` pair, 15 tests: happy path, no-attest, single-use approval, expiry, wrong caller, identity not DAO-owned, wrong pk, bad sig length, paused, expired deadline, envelope violation, failed attest, rate limit, stale epoch, DAO-only keys.
- Full suite: 56/56 across 5 suites.

## Not done

- Deploy the verifier to Sepolia; wire `attestPQ` → `propose`.
- AgentSeatSetup, deploy script, permission audit, fork test against real Sepolia NPM/pools.
- Permission audit, ENSv2 registration, ERC-8004, CLI, skill repo.
- Skill repo is **started, separate repo** `everstrat-xyz/dao-lp-skills`: upstream vendored verbatim at 989dbaf with pin + sync + CI, intent schema, compiler (golden-tested against `cast`), validator with `E_*` codes, 9 tests. Missing there: T08 fixture set, V3 against a deployed envelope, T14 dry-run in Hermes. Push blocked — fine-grained token is scoped to the hackathon repo only.

## Commands

```bash
export PATH=$PATH:/root/.foundry/bin
cd contracts && forge test -vv
```
