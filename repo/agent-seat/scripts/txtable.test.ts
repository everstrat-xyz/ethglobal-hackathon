import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { render, rowsFrom } from "./txtable.ts";

const dummy = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "broadcast-dummy.json"), "utf8"));

test("one row per transaction, with status from the receipts", () => {
  const rows = rowsFrom(dummy);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.status), ["ok", "ok", "failed"]);
  assert.equal(rows[0].what, "deploy `EnvelopeCondition`");
  assert.equal(rows[1].what, "`AgentSeat.propose`");
  assert.equal(rows[2].what, "`0x0000…99a1.execute`");
  assert.equal(rows[0].network, "Sepolia");
  assert.equal(rows[1].gas, "1,200,000");
  assert.equal(rows[2].block, String(0xbb5002));
});

test("links go to the network's explorer", () => {
  const [deploy] = rowsFrom(dummy);
  assert.match(deploy.tx, /\(https:\/\/sepolia\.etherscan\.io\/tx\/0x1{64}\)/);
  assert.match(deploy.address, /\(https:\/\/sepolia\.etherscan\.io\/address\/0x0{35}e0e01\)/);
});

test("renders a markdown table", () => {
  const lines = render(rowsFrom(dummy)).split("\n");
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith("| # | What | Network | Tx |"));
  assert.ok(lines[4].startsWith("| 3 |"));
});

test("unsent and unknown-chain transactions still render", () => {
  const rows = rowsFrom({ chain: 999, transactions: [{ ...dummy.transactions[1], hash: null }] });
  assert.equal(rows[0].status, "not sent");
  assert.equal(rows[0].network, "chain 999");
  assert.equal(rows[0].tx, "");
});
