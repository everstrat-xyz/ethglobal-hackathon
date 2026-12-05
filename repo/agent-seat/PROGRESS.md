# agent-seat — build progress

Started 2026-12-05 against `design/DESIGN.md`. Deadline 2026-12-06.

## Done

- Foundry 1.10 available (`~/.foundry/bin`, not on PATH by default).
- Vendored the G1 verifier: `contracts/src/pq/MlDsa44.hex` from `eth-act/ml-dsa-fv` (Apache-2.0, Lean-proved), with `UPSTREAM.md` pin and licence copy.
- **G1 branch (a) proven locally:** `contracts/test/MlDsa44VerifierProbe.t.sol` etches the bytecode and runs 46 ACVP fixtures — 14 valid return `1`, 32 negatives (20 bit-flips, truncations, hint/norm cases) return `0`, 0 mismatches. Gas 13.06M, under the EIP-7825 16.78M per-tx cap. Result: `design/artifacts/pq-branch.json`.
- Repository of the results is in the vault at `Topics/agentic-markets-design/artifacts/`.

- `EnvelopeCondition` + `ExecMeter` written with 14 tests: valid mint passes, and recipient, width, centre, calm (spot vs TWAP), cap, undeclared notional, pause, selector-deny, wrong-pipeline all fail closed; meter counts, caps, enforces cooldown and DAO-only. All five selectors (`mint`, `decreaseLiquidity`, `collect`, `burn`, `approve`) checked against `cast sig` — exact match. Full suite 17/17 green.

- `GuardianRelay` (veto + pause/unpause, guardian condition consulted directly, stage-active pre-check) — 7 tests.
- `MultisigMemberCondition` (Aragon-native guardian gate: live membership on the DAO's Multisig plugin, fails closed, constructor shape-check) — 7 tests. Safe is gone from the demo DAO; it survives only as the advisory `safe-batch` output.
- `AgentSeat` with the two-tx `attestPQ` → `propose` pair — 15 tests: happy path, no-attest, single-use approval, expiry, wrong caller, identity not DAO-owned, wrong pk, bad sig length, paused, expired deadline, envelope violation, failed attest, rate limit, stale epoch, DAO-only keys. 46/46 across 5 suites.

## Not done

- Deploy the verifier to Sepolia; wire `attestPQ` → `propose`.
- AgentSeatSetup, deploy script, permission audit, fork test against real Sepolia NPM/pools.
- Permission audit, ENSv2 registration, ERC-8004, CLI, skill repo.

## Commands

```bash
export PATH=$PATH:/root/.foundry/bin
cd contracts && forge test -vv
```
