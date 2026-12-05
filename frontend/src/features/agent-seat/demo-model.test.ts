import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyAction,
  canAct,
  getBudget,
  getProposalCopy,
  initialDemoState,
} from "./demo-model";

test("public execution waits for review and charges the budget once", () => {
  assert.equal(applyAction(initialDemoState, "execute"), initialDemoState);
  const ready = applyAction(initialDemoState, "fast-forward");
  assert.equal(canAct(ready).execute, true);

  const executed = applyAction(ready, "execute");
  assert.equal(executed.proposal, "executed");
  assert.deepEqual(getBudget(executed), {
    used: 60,
    remaining: 40,
    executions: 2,
  });
  assert.equal(applyAction(executed, "execute"), executed);
});

test("guardian veto closes a ready proposal without spending the budget", () => {
  const ready = applyAction(initialDemoState, "fast-forward");
  assert.equal(applyAction(ready, "veto"), ready);
  const vetoed = applyAction({ ...ready, role: "guardian" }, "veto");

  assert.equal(vetoed.proposal, "vetoed");
  assert.equal(canAct(vetoed).execute, false);
  assert.deepEqual(getBudget(vetoed), getBudget(ready));
});

test("collecting fees uses an execution but does not reduce WETH budget", () => {
  const ready = applyAction(
    { ...initialDemoState, operation: "collect" },
    "fast-forward",
  );
  const executed = applyAction(ready, "execute");
  assert.equal(getBudget(executed).used, getBudget(ready).used);
  assert.equal(getBudget(executed).executions, getBudget(ready).executions + 1);
  assert.match(getProposalCopy(executed).heading, /Fees from position/);
});

test("invalid intents and rejected signatures never enter review", () => {
  for (const proposal of ["invalid", "unattested"] as const) {
    const draft = { ...initialDemoState, proposal };
    assert.equal(applyAction(draft, "submit"), draft);
    assert.equal(applyAction(draft, "execute"), draft);
  }
});

test("the WETH cap and execution-count cap are distinct", () => {
  const budgetBlocked = {
    ...initialDemoState,
    proposal: "budgetBlocked" as const,
  };
  const countBlocked = {
    ...initialDemoState,
    proposal: "executionLimit" as const,
  };
  assert.equal(getBudget(budgetBlocked).remaining, 10);
  assert.equal(getBudget(countBlocked).executions, 3);
  assert.equal(canAct(budgetBlocked).execute, false);
  assert.equal(canAct(countBlocked).execute, false);
});

test("pause blocks execution even when the review window passes", () => {
  assert.equal(applyAction(initialDemoState, "pause"), initialDemoState);
  const paused = applyAction(
    { ...initialDemoState, role: "guardian" },
    "pause",
  );
  const ready = applyAction(paused, "fast-forward");

  assert.equal(getProposalCopy(ready).label, "Blocked by pause");
  assert.equal(applyAction(ready, "execute"), ready);
  assert.equal(canAct(ready).veto, true);
});
