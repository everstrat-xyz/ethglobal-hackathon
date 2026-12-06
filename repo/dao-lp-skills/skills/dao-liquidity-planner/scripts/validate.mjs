#!/usr/bin/env node
// Validate a ProposalIntent v1 before anything is signed.
// LP mints: V1–V6, with V3 asking the real EnvelopeCondition over eth_call.
// Strategy changes: V7–V9, reading StrategyManager state — a remove that has not been drained is
// the common way these proposals fail, so it is an error, not a note.
import { readFileSync } from "node:fs";
import { compile } from "./compile.mjs";

const EXECUTE_ID = "0xbf04b4486c9663d805744005c3da000eda93de6e3308a4a7a812eb565327b78d"; // keccak("EXECUTE_PERMISSION")
const SPACING = { 100: 1, 500: 10, 3000: 60, 10000: 200 };
const SEL_REGISTERED = "0xed204607"; // isStrategyRegistered(address)
const SEL_NAV = "0xa491d1f1"; // navInETH()
const SEL_PAUSED = "0x5c975abb"; // paused()
const MAX_NAV_RESIDUE = 10n; // removeStrategy requires navInETH() <= 10 wei
const KINDS = ["lp-mint", "strategy-add", "strategy-remove", "strategy-force-remove"];

const out = [];
const err = (code, msg) => out.push({ ok: false, code, msg });
const ok = (code, msg) => out.push({ ok: true, code, msg });
const failed = () => out.some((r) => !r.ok);

const isAddr = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
const isNum = (v) => typeof v === "string" && /^[0-9]+$/.test(v);
const pad = (h) => h.replace(/^0x/, "").padStart(64, "0");
const word = (n) => BigInt(n).toString(16).padStart(64, "0");

function v1(intent) {
  if (intent.schema !== "everstrat/proposal-intent/v1") return err("E_SCHEMA", "schema id wrong");
  if (!KINDS.includes(intent.kind)) return err("E_KIND", `kind must be one of ${KINDS.join(", ")}`);
  if (!Number.isInteger(intent.chainId)) return err("E_SCHEMA", "chainId not an integer");
  if (!intent.metadata?.summary) return err("E_SCHEMA", "metadata.summary missing");
  if (intent.kind === "lp-mint") {
    for (const k of ["tickLower", "tickUpper"]) if (!Number.isInteger(intent.range?.[k])) return err("E_SCHEMA", `range.${k} not an integer`);
    if (!isAddr(intent.pool?.token0) || !isAddr(intent.pool?.token1)) return err("E_SCHEMA", "pool tokens not addresses");
    if (!(intent.pool?.fee in SPACING)) return err("E_SCHEMA", "fee not an allowlisted tier");
    if (!isNum(intent.amounts?.amount0) || !isNum(intent.amounts?.amount1)) return err("E_SCHEMA", "amounts must be decimal strings");
    if (!isNum(intent.notionalWeth)) return err("E_SCHEMA", "notionalWeth must be a decimal string");
    if (!isAddr(intent.recipient)) return err("E_SCHEMA", "recipient not an address");
    if (!Number.isInteger(intent.deadline)) return err("E_SCHEMA", "deadline not an integer");
    return ok("V1", "schema holds");
  }
  if (!isAddr(intent.strategy?.address)) return err("E_SCHEMA", "strategy.address missing or malformed");
  if (intent.kind === "strategy-add") {
    const { depositWeight: d, withdrawalWeight: w } = intent.strategy;
    if (!Number.isInteger(d) || d < 1 || d > 100) return err("E_WEIGHTS", "depositWeight must be 1..100");
    if (w !== undefined && (!Number.isInteger(w) || w < 0 || w > 100)) return err("E_WEIGHTS", "withdrawalWeight must be 0..100");
  }
  return ok("V1", "schema holds");
}

function v2(intent, cfg) {
  if (intent.chainId !== cfg.chainId) err("E_CHAIN", `intent chainId ${intent.chainId} != dao.json ${cfg.chainId}`);
  if (intent.recipient.toLowerCase() !== cfg.dao.toLowerCase()) err("E_RECIPIENT", "recipient must be the DAO");
  const weth = cfg.weth.toLowerCase();
  const t0 = intent.pool.token0.toLowerCase(), t1 = intent.pool.token1.toLowerCase();
  if (t0 !== weth && t1 !== weth) err("E_POOL", "pool has no WETH leg");
  if (t0 === t1) err("E_POOL", "token0 == token1");
  if (failed()) return;
  ok("V2", "chain, recipient and pool shape hold");
}

function v4(intent) {
  const width = intent.range.tickUpper - intent.range.tickLower;
  if (width <= 0) return err("E_TICKS", "tickUpper <= tickLower");
  const s = SPACING[intent.pool.fee];
  if (intent.range.tickLower % s !== 0 || intent.range.tickUpper % s !== 0) return err("E_TICKS", `ticks not aligned to spacing ${s}`);
  if (Math.abs(intent.range.tickLower) > 887272 || Math.abs(intent.range.tickUpper) > 887272) return err("E_TICKS", "tick out of range");
  ok("V4", "tick shape holds");
}

function v6(intent, cfg) {
  const weth = cfg.weth.toLowerCase();
  const wethSide = intent.pool.token0.toLowerCase() === weth ? intent.amounts.amount0 : intent.amounts.amount1;
  if (wethSide !== intent.notionalWeth) return err("E_NOTIONAL", `declared ${intent.notionalWeth} != WETH side ${wethSide}`);
  ok("V6", "declared notional equals the WETH side");
}

async function rpc(url, to, data) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] })
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return BigInt(body.result);
}

async function v3(cfg, calldata, url) {
  const call =
    "0x" + "2675fdd0" +
    pad(cfg.dao) + pad(cfg.spp) + EXECUTE_ID.slice(2).padEnd(64, "0") +
    word(0x80) + word(calldata.length / 2 - 1) +
    calldata.slice(2).padEnd(Math.ceil((calldata.length - 2) / 64) * 64, "0");
  try {
    (await rpc(url, cfg.envelope, call)) === 1n ? ok("V3", "on-chain envelope says yes") : err("E_ENVELOPE", "on-chain envelope says no");
  } catch (e) {
    err("E_ENVELOPE", `eth_call failed: ${e.message}`);
  }
}

/// V7: the target is in the state the intent claims (and addStrategy is not blocked by a pause).
async function v7(intent, cfg, url) {
  if (!cfg.manager) return err("E_MANAGER", "dao.json has no manager address");
  let registered;
  try {
    registered = (await rpc(url, cfg.manager, SEL_REGISTERED + pad(intent.strategy.address))) === 1n;
  } catch (e) {
    return err("E_MANAGER", `isStrategyRegistered failed: ${e.message}`);
  }
  if (intent.kind === "strategy-add" && registered) return err("E_STRATEGY", "already registered");
  if (intent.kind !== "strategy-add" && !registered) return err("E_STRATEGY", "not registered");
  if (intent.kind === "strategy-add") {
    try {
      if (!!(await rpc(url, cfg.manager, SEL_PAUSED))) return err("E_PAUSED", "StrategyManager is paused; addStrategy is whenNotPaused");
    } catch (e) {
      return err("E_MANAGER", `paused failed: ${e.message}`);
    }
  }
  ok("V7", "target state holds");
}

/// V8: removeStrategy requires the strategy itself drained to <= 10 wei. forceRemoveStrategy does not.
async function v8(intent, cfg, url) {
  if (intent.kind !== "strategy-remove") return ok("V8", "not a plain remove");
  try {
    const nav = await rpc(url, intent.strategy.address, SEL_NAV);
    if (nav > MAX_NAV_RESIDUE) return err("E_NAV_RESIDUE", `NAV ${nav} wei left; drain first, or use forceRemoveStrategy`);
  } catch (e) {
    return err("E_NAV_RESIDUE", `strategy navInETH failed: ${e.message}`);
  }
  ok("V8", "strategy is drained");
}

export async function validate(intent, cfg, opts = {}) {
  out.length = 0;
  v1(intent);
  if (failed()) return out;
  if (intent.kind === "lp-mint") {
    v2(intent, cfg);
    if (failed()) return out;
    v4(intent);
    v6(intent, cfg);
    if (intent.deadline < Math.floor(Date.now() / 1000)) err("E_EXPIRED", "deadline already passed");
    else ok("V5", "deadline in the future");
  } else {
    if (intent.chainId !== cfg.chainId) err("E_CHAIN", `intent chainId ${intent.chainId} != dao.json ${cfg.chainId}`);
    if (!opts.rpc) { err("E_RPC", "strategy checks need --rpc"); return out; }
  }
  if (opts.rpc && !failed()) {
    const { executeCalldata, pipeline } = compile(intent, cfg);
    if (intent.kind === "lp-mint") await v3(cfg, executeCalldata, opts.rpc);
    else {
      await v7(intent, cfg, opts.rpc);
      if (!failed()) await v8(intent, cfg, opts.rpc);
      if (!failed()) ok("V9", `runs on the ${pipeline} pipeline: no envelope, no meter`);
    }
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith("validate.mjs")) {
  const [intentPath, configPath, flag, url] = process.argv.slice(2);
  if (!intentPath || !configPath) {
    console.error("usage: node validate.mjs <intent.json> <dao.json> [--rpc URL]");
    process.exit(2);
  }
  const results = await validate(
    JSON.parse(readFileSync(intentPath, "utf8")),
    JSON.parse(readFileSync(configPath, "utf8")),
    { rpc: flag === "--rpc" ? url : undefined }
  );
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.code} ${r.msg}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
