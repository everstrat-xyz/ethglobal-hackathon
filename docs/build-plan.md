# Build plan: 24h tickets (contract: `design.md`)

The tickets live as GitHub issues; this file is the index, the freeze rule and the timeline.

- Owners: **A** = contracts/chain · **B** = skill/CLI/infra · **C** = docs/evidence (shared; whoever is unblocked).
- A ticket is done when its acceptance check passes **and** its artifact is committed. "Dep" = hard dependency; nothing starts before its deps are done.
- Originally two repos (`agent-seat`, `dao-lp-skills`); now one monorepo: `contracts/`, `cli/`, `skill/`, `frontend/`.

## H0 gates — run first; each can change scope

| # | Gate | Issue |
|---|---|---|
| G1 | PQ verifier interop | #1 |
| G2 | Aleph confidential VM + PQ SSH | #2 |
| G3 | Sepolia chain facts | #3 |

## Build

| # | Ticket | Issue |
|---|---|---|
| T01 | Evidence skeleton (`evidence/`, tx table, README sections) | #4 |
| T02 | `ISPPMin` + `ExecMeter` + `GuardianRelay` + `MultisigMemberCondition` + tests | #5 |
| T03 | `EnvelopeCondition` + NPM adapter + negative suite | #6 |
| T04 | `AgentSeat` with `pqMode`, rate limit, nonce, epoch | #7 |
| T05 | `AgentSeatSetup` returning the §2.6 matrix | #8 |
| T06 | `keyd`: keygen, digest builder, EIP-712 consent | #9 |
| T07 | Lean skill repo, vendored upstream with attribution | #10 |
| T08 | `ProposalIntent v1` + compiler + validator V1–V2 | #11 |
| T09 | ERC-8004 registration (canonical or self-deployed) | #12 |
| T10 | `DeployDao.s.sol` | #13 |
| T11 | `audit-permissions.ts` | #14 |
| T12 | Sepolia deploy + verify + fund treasury | #15 |
| T13 | Validator V3–V6 + diff renderer | #16 |
| T14 | `dao-liquidity-planner` SKILL.md Steps 0–9' | #17 |
| T15 | Identity + governance wiring on Sepolia | #18 |
| T16 | `everfleet up/status/verify/pause` | #19 |
| T17 | Hermes `propose` tool + skill install | #20 |
| T18 | E2E happy path on Sepolia | #21 |
| T19 | Negative txs on Sepolia | #22 |
| T20 | `Migrate.s.sol` mainnet-fork rehearsal | #23 |
| T21 | README final | #24 |
| T22 | Judge-run check | #25 |
| T23 | Demo rehearsal ×2 + recording | #26 |
| T24 | `submission.md` fill | #27 |
| T25 | Envelope support for strategy changes | #28 |

### ━━━━━━━━ H+16 FEATURE FREEZE ━━━━━━━━

After this line: fixes, labels, docs and evidence only. Any of T01–T20 not done at H+16 is cut or labelled, not finished. T20 is the first to cut.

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
