#!/usr/bin/env node
// Compile a ProposalIntent v1 into Aragon SPP actions plus the exact `execute` calldata the
// envelope condition reads. Pure Node, no dependencies: assembly of the two ABI shapes is done
// by hand so the output is byte-identical to what `abi.encodeCall` produces on-chain.
import { readFileSync, writeFileSync } from "node:fs";

const SIG_EXECUTE = "0xc71bf324"; // execute(bytes32,(address,uint256,bytes)[],uint256)
const SIG_CONSUME = "0xe283bfbf"; // consume(uint256,bytes32)
const SIG_APPROVE = "0x095ea7b3"; // approve(address,uint256)
const SIG_MINT = "0x88316456"; // mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))
const SIG_ADD = "0xdca0c48f"; // addStrategy(address,uint8,uint8)
const SIG_REMOVE = "0x175188e8"; // removeStrategy(address)
const SIG_FORCE_REMOVE = "0x428ea195"; // forceRemoveStrategy(address)

const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const int256 = (n) => word(BigInt(n) < 0n ? (1n << 256n) + BigInt(n) : BigInt(n));
const addr = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const sum32 = (hex) => (hex.match(/.{1,64}/g) || []).join("\n");

/// keccak-ish tag for the meter: pool + range, so a batch is attributable. keccak is not
/// available without a dependency, so the tag is the sha256 of the same fields (the meter only
/// needs a stable 32-byte label, not keccak).
import { createHash } from "node:crypto";
const tag = (intent) =>
  createHash("sha256")
    .update(`${intent.pool.token0}${intent.pool.token1}${intent.pool.fee}:${intent.range.tickLower}:${intent.range.tickUpper}`)
    .digest("hex");

export function mintCalldata(intent, npm) {
  const i = intent;
  return (
    "0x" + SIG_MINT.slice(2) +
    [
      addr(i.pool.token0), addr(i.pool.token1), word(i.pool.fee),
      int256(i.range.tickLower), int256(i.range.tickUpper),
      word(i.amounts.amount0), word(i.amounts.amount1),
      word(i.amountsMin?.amount0Min ?? 0), word(i.amountsMin?.amount1Min ?? 0),
      addr(i.recipient), word(i.deadline)
    ].join("")
  ).toLowerCase();
}

/// ABI-encode `execute(bytes32,(address,uint256,bytes)[],uint256)`.
/// A `T[]` of dynamic tuples is encoded as: length, one offset per element (relative to the end of
/// the offset block), then each tuple body `(to, value, offset 0x60, length, data)`.
export function executeCalldata(actions) {
  const n = actions.length;
  const bodies = actions.map((a) => {
    const data = a.data.replace(/^0x/, "");
    const bytes = data.length / 2;
    return addr(a.to) + word(a.value) + word(0x60) + word(bytes) + data.padEnd(Math.ceil(bytes / 32) * 64, "0");
  });
  const offs = [];
  let acc = 32 * n;
  for (const b of bodies) {
    offs.push(acc);
    acc += b.length / 2;
  }
  const head = word(0) + word(0x60) + word(0);
  const array = word(n) + offs.map(word).join("") + bodies.join("");
  return (SIG_EXECUTE + head + array).toLowerCase();
}

export function compile(intent, config) {
  const kind = intent.kind ?? "lp-mint";
  if (kind !== "lp-mint") return compileStrategy(intent, config, kind);

  const tagHex = tag(intent);
  const actions = [
    { to: config.meter, value: "0", data: "0x" + SIG_CONSUME.slice(2) + word(intent.notionalWeth) + tagHex },
  ];
  const weth = config.weth.toLowerCase();
  const t0 = intent.pool.token0.toLowerCase();
  const t1 = intent.pool.token1.toLowerCase();
  const wethAmount = t0 === weth ? intent.amounts.amount0 : t1 === weth ? intent.amounts.amount1 : "0";
  if (wethAmount !== "0") actions.push({ to: weth, value: "0", data: "0x" + SIG_APPROVE.slice(2) + addr(config.npm) + word(wethAmount) });
  actions.push({ to: config.npm, value: "0", data: mintCalldata(intent, config.npm) });

  return {
    actions,
    executeCalldata: executeCalldata(actions),
    pipeline: "agent",
    metadata: JSON.stringify({ intent: intent.metadata, tag: `0x${tagHex}` })
  };
}

/// Strategy changes go through the human pipeline: one call to StrategyManager, no meter, no
/// envelope (the agent envelope does not allowlist StrategyManager yet).
export function compileStrategy(intent, config, kind) {
  if (!config.manager) throw new Error("dao.json has no manager address");
  const s = intent.strategy;
  const data =
    kind === "strategy-add"
      ? SIG_ADD + addr(s.address) + word(s.depositWeight) + word(s.withdrawalWeight ?? s.depositWeight)
      : kind === "strategy-remove"
        ? SIG_REMOVE + addr(s.address)
        : SIG_FORCE_REMOVE + addr(s.address);

  const actions = [{ to: config.manager, value: "0", data }];
  return {
    actions,
    executeCalldata: executeCalldata(actions),
    pipeline: "human",
    metadata: JSON.stringify({ intent: intent.metadata })
  };
}

if (process.argv[1] && process.argv[1].endsWith("compile.mjs")) {
  const [intentPath, configPath, outPath] = process.argv.slice(2);
  if (!intentPath || !configPath) {
    console.error("usage: node compile.mjs <intent.json> <dao.json> [out.json]");
    process.exit(2);
  }
  const out = compile(JSON.parse(readFileSync(intentPath, "utf8")), JSON.parse(readFileSync(configPath, "utf8")));
  if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 2));
  else console.log(JSON.stringify(out, null, 2));
}
