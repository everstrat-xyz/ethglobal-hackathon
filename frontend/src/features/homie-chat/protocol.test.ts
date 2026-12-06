import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OFFLINE,
  readChatReply,
  readHealth,
  readJob,
  readStatus,
  SlidingWindow,
} from "./protocol";

const jobId = "0b6f3c1e-7a2d-4f5e-9c3b-2d1e0f9a8b7c";
const hash = `0x${"ab".repeat(32)}`;

test("chat replies keep only known, well-formed fields", () => {
  assert.equal(readChatReply({ error: "busy" }), null);
  assert.deepEqual(
    readChatReply({
      reply: "Done.",
      secret: "x",
      draft: {
        ok: true,
        wethAmount: "0.002",
        tickLower: 1,
        tickUpper: 2,
        problems: [3, "bad"],
      },
      proposal: { status: "submitting", jobId },
    }),
    {
      reply: "Done.",
      draft: {
        ok: true,
        envelope: false,
        summary: undefined,
        wethAmount: "0.002",
        tickLower: 1,
        tickUpper: 2,
        problems: ["bad"],
      },
      proposal: { status: "submitting", jobId },
    },
  );
  assert.deepEqual(
    readChatReply({
      reply: "x",
      proposal: { status: "submitting", jobId: "../health" },
    }),
    { reply: "x" },
  );
});

test("jobs drop malformed hashes and ids", () => {
  assert.equal(readJob({ status: "exploded" }), null);
  assert.deepEqual(
    readJob({
      status: "done",
      attestTx: hash,
      proposeTx: "0x12",
      proposalId: "42",
    }),
    {
      status: "done",
      attestTx: hash,
      proposeTx: undefined,
      proposalId: "42",
      error: undefined,
    },
  );
  assert.equal(
    readJob({ status: "done", proposalId: "1e9" })?.proposalId,
    undefined,
  );
});

test("status is offline unless the gateway says ok", () => {
  const health = {
    ok: true,
    armed: false,
    reason: "not bound",
    proposalsLeft: { hour: 2, day: 6 },
  };
  const status = {
    online: true,
    armed: false,
    reason: "not bound",
    proposalsLeft: { hour: 2, day: 6 },
  };
  assert.deepEqual(readHealth(null), OFFLINE);
  assert.deepEqual(readHealth({ ok: false, armed: true }), OFFLINE);
  assert.deepEqual(readHealth(health), status);
  assert.deepEqual(readStatus(status), status);
  assert.deepEqual(readStatus(health), OFFLINE);
});

test("the sliding window counts per key", () => {
  const window = new SlidingWindow(1, 1000);
  assert.deepEqual(window.take("a", 0), { ok: true });
  assert.deepEqual(window.take("a", 500), { ok: false, retryAfter: 1 });
  assert.deepEqual(window.take("b", 500), { ok: true });
  assert.deepEqual(window.take("a", 1000), { ok: true });
});
