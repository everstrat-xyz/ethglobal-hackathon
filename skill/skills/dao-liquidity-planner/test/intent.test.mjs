import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { executeCalldata, compile } from "../scripts/compile.mjs";
import { validate } from "../scripts/validate.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const cfg = read("../test/dao.json");
const good = read("../test/intent.json");

test("execute calldata is byte-identical to solc", () => {
  const g = read("../test/encoding.golden.json");
  assert.equal(executeCalldata(g.actions), g.calldata);
});

test("compiled batch meters the mint and approves the exact amount of each nonzero token", () => {
  const amount1 = "2500000";
  const { actions } = compile({ ...good, amounts: { ...good.amounts, amount1 } }, cfg);
  assert.equal(actions[0].to.toLowerCase(), cfg.meter.toLowerCase());
  assert.equal(actions[0].data.slice(0, 10), "0xe283bfbf");
  assert.deepEqual(actions.slice(1, -1).map(({ to, data }) => [
    to, data.slice(0, 10), data.slice(34, 74), BigInt("0x" + data.slice(74)).toString(),
  ]), [
    [good.pool.token0, "0x095ea7b3", cfg.npm.slice(2).toLowerCase(), good.amounts.amount0],
    [good.pool.token1, "0x095ea7b3", cfg.npm.slice(2).toLowerCase(), amount1],
  ]);
  assert.equal(actions.at(-1).to.toLowerCase(), cfg.npm.toLowerCase());
  assert.equal(actions.at(-1).data.slice(0, 10), "0x88316456");
  assert.deepEqual(compile(good, cfg).actions.slice(1, -1), [actions[1]]);
});

test("valid intent passes every static check", async () => {
  const r = await validate(good, cfg);
  assert.deepEqual(r.filter((x) => !x.ok), []);
});

test("recipient must be the DAO", async () => {
  const r = await validate({ ...good, recipient: "0x000000000000000000000000000000000000dEaD" }, cfg);
  assert.equal(r.find((x) => !x.ok)?.code, "E_RECIPIENT");
});

test("ticks must be aligned and ordered", async () => {
  const bad = await validate({ ...good, range: { tickLower: -197401, tickUpper: -196800 } }, cfg);
  assert.equal(bad.find((x) => !x.ok)?.code, "E_TICKS");
  const flipped = await validate({ ...good, range: { tickLower: -196800, tickUpper: -197400 } }, cfg);
  assert.equal(flipped.find((x) => !x.ok)?.code, "E_TICKS");
});

test("declared notional must equal the WETH side", async () => {
  const r = await validate({ ...good, notionalWeth: "1" }, cfg);
  assert.equal(r.find((x) => !x.ok)?.code, "E_NOTIONAL");
});

test("pool must keep a WETH leg", async () => {
  const r = await validate(
    { ...good, pool: { ...good.pool, token0: "0x0000000000000000000000000000000000000001", token1: "0x0000000000000000000000000000000000000002" } },
    cfg
  );
  assert.equal(r.find((x) => !x.ok)?.code, "E_POOL");
});

test("expired deadline fails", async () => {
  const r = await validate({ ...good, deadline: 1 }, cfg);
  assert.equal(r.find((x) => !x.ok)?.code, "E_EXPIRED");
});

test("a non-object or wrong schema id fails V1", async () => {
  const r = await validate({ ...good, schema: "nope" }, cfg);
  assert.equal(r[0].code, "E_SCHEMA");
});
