import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../scripts/validate.mjs";
import { compile } from "../scripts/compile.mjs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const cfg = read("../test/dao.json");
const STRAT = "0x5E12FFD5f7Bc1D3A8f6b7a4d2c9e1f0a3b8c7d6e";
const RPC = "http://stub";

let registered = false;
let paused = false;
let nav = 0n;
let lastTo = "";
const realFetch = globalThis.fetch;

before(() => {
  globalThis.fetch = async (_url, opts) => {
    const req = JSON.parse(opts.body).params[0];
    const data = req.data;
    lastTo = req.to.toLowerCase();
    const sel = data.slice(0, 10);
    let result = "0x" + "0".repeat(64);
    if (sel === "0xed204607") result = "0x" + (registered ? "1" : "0").padStart(64, "0");
    if (sel === "0x5c975abb") result = "0x" + (paused ? "1" : "0").padStart(64, "0");
    if (sel === "0xa491d1f1") result = "0x" + nav.toString(16).padStart(64, "0");
    return { json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  };
});

after(() => { globalThis.fetch = realFetch; });

const base = (kind, strategy = STRAT) => ({
  schema: "everstrat/proposal-intent/v1",
  kind,
  chainId: cfg.chainId,
  strategy: { address: strategy, depositWeight: 10, withdrawalWeight: 10 },
  metadata: { summary: "s" }
});

function reset({ reg = false, pz = false, n = 0n } = {}) {
  registered = reg; paused = pz; nav = n;
}

test("add compiles to a single addStrategy call on the human pipeline", () => {
  const { actions, pipeline } = compile(base("strategy-add"), cfg);
  assert.equal(pipeline, "human");
  assert.equal(actions.length, 1);
  assert.equal(actions[0].to.toLowerCase(), cfg.manager.toLowerCase());
  assert.equal(actions[0].data.slice(0, 10), "0xdca0c48f");
});

test("add passes when the strategy is new and the manager is live", async () => {
  reset();
  const r = await validate(base("strategy-add"), cfg, { rpc: RPC });
  assert.deepEqual(r.filter((x) => !x.ok), []);
});

test("add fails when already registered", async () => {
  reset({ reg: true });
  const r = await validate(base("strategy-add"), cfg, { rpc: RPC });
  assert.equal(r.find((x) => !x.ok)?.code, "E_STRATEGY");
});

test("add fails while StrategyManager is paused", async () => {
  reset({ pz: true });
  const r = await validate(base("strategy-add"), cfg, { rpc: RPC });
  assert.equal(r.find((x) => !x.ok)?.code, "E_PAUSED");
});

test("weights out of range fail before any RPC", async () => {
  for (const d of [0, 101]) {
    const i = base("strategy-add");
    i.strategy.depositWeight = d;
    const r = await validate(i, cfg, { rpc: RPC });
    assert.equal(r.find((x) => !x.ok)?.code, "E_WEIGHTS", `weight ${d}`);
  }
});

test("remove passes only when the strategy is drained", async () => {
  reset({ reg: true, n: 5n });
  const r = await validate(base("strategy-remove"), cfg, { rpc: RPC });
  assert.deepEqual(r.filter((x) => !x.ok), []);
});

test("the residue check reads the strategy, not the manager", async () => {
  reset({ reg: true, n: 5n });
  await validate(base("strategy-remove"), cfg, { rpc: RPC });
  assert.equal(lastTo, STRAT.toLowerCase());
});

test("remove with NAV left points at forceRemoveStrategy", async () => {
  reset({ reg: true, n: 1000n });
  const r = await validate(base("strategy-remove"), cfg, { rpc: RPC });
  const bad = r.find((x) => !x.ok);
  assert.equal(bad.code, "E_NAV_RESIDUE");
  assert.match(bad.msg, /forceRemoveStrategy/);
});

test("force-remove ignores the NAV residue", async () => {
  reset({ reg: true, n: 1000n });
  const r = await validate(base("strategy-force-remove"), cfg, { rpc: RPC });
  assert.deepEqual(r.filter((x) => !x.ok), []);
});

test("remove fails when the strategy is not registered", async () => {
  reset({ reg: false });
  const r = await validate(base("strategy-remove"), cfg, { rpc: RPC });
  assert.equal(r.find((x) => !x.ok)?.code, "E_STRATEGY");
});

test("strategy checks refuse to run without an RPC", async () => {
  const r = await validate(base("strategy-add"), cfg);
  assert.equal(r.find((x) => !x.ok)?.code, "E_RPC");
});

test("unknown kind fails", async () => {
  const r = await validate({ ...base("strategy-add"), kind: "strategy-rename" }, cfg, { rpc: RPC });
  assert.equal(r.find((x) => !x.ok)?.code, "E_KIND");
});
