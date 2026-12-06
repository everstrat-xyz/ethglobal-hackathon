// Homie chat gateway: encoders against Solidity and viem reference values, the model-reply parser, the
// intent builder, and the HTTP service with Hermes, keyd and the chain stubbed. Needs `npm ci` in cli/vm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const P = await import("./proposal.mjs").catch((e) => { console.warn(`skipping homie-chat tests: ${e.message} (run npm ci in cli/vm)`); return null; });
const G = P && (await import("./gateway.mjs"));
const skip = !P;

const cfg = JSON.parse(readFileSync(new URL("../../../skill/examples/dao.sepolia.json", import.meta.url), "utf8"));
const SEAT = "0x440222fF586178f5C531b08907CA926000fce620";
const WALLET = "0x5932268e9e042b18886732e82a052f9901d5592c";
const USDC = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
const SQRT = 366624961081184520502624276807549n; // Sepolia WETH/USDC 0.05%, tick 168803

test("digest matches the AgentSeat Foundry fixtures", { skip }, () => {
  const consume = P.selector("consume(uint256,bytes32)") + P.word(1) + P.word(1);
  const actions = [{ to: "0x000000000000000000000000000000000000beef", value: 0, data: consume }, { to: "0x000000000000000000000000000000000000beef", value: 0, data: "0x" }];
  const base = { chainId: 31337, seat: "0xc7183455a4c133ae270771860664b6b7ec320bb1", spp: "0x5991a2df15a8f6a256d3ec51e99254cd3fb576a9", agentId: 1, keyEpoch: 1, nonce: 0, actions, deadline: 1900000000 };
  assert.equal(P.proposalDigest({ ...base, metadata: P.utf8Hex("ipfs://agent-proposal") }), "0xebf92f9dc5915f0379101c210097d7f10d7753f0120e79e814837603f6203aab");
  assert.equal(P.proposalDigest({ ...base, metadata: P.utf8Hex("ipfs://another-proposal") }), "0xc9c79c18fffb490503b3bf625b8ee2f5586d824d15330df6272de810f386808e");
});

test("propose and attestPQ calldata are byte-identical to viem encodeFunctionData", { skip }, () => {
  const consume = P.selector("consume(uint256,bytes32)") + P.word(1) + P.word(1);
  const actions = [
    { to: "0x000000000000000000000000000000000000beef", value: "0", data: consume },
    { to: "0x1238536071e1c677a632429e3655c799b22cda52", value: "7", data: "0x" + "ab".repeat(37) },
    { to: "0x000000000000000000000000000000000000beef", value: "0", data: "0x" },
  ];
  const pk = "0x" + "11".repeat(1312), sig = "0x" + "22".repeat(2420);
  const propose = P.proposeCalldata({ actions, metadata: P.utf8Hex('{"intent":{"summary":"x"}}'), deadline: 1900000000, pk, sig });
  assert.equal(propose.length, 9546);
  assert.equal(P.keccak(propose), "0x73eee8f0f552a590e1bb523bfefe7e798f62b1a6f2927433f040e438a46750fb");
  const digest = "0x" + "cd".repeat(32);
  const attest = P.attestCalldata(digest, pk + sig.slice(2) + digest.slice(2), 1900000600);
  assert.equal(attest.length, 7818);
  assert.equal(P.keccak(attest), "0x03587d0bc658b0349cc59342ce9792bc6f73c0d667dca1b28cb34c9f896e6812");
  assert.deepEqual(P.splitPkSigMsg(pk + sig.slice(2) + digest.slice(2), digest), { pk, sig });
  assert.throws(() => P.splitPkSigMsg(pk + sig.slice(2) + "ee".repeat(32), digest), /different digest/);
});

test("the model reply parser accepts only the strict block", { skip }, () => {
  const block = (o) => "Numbers first.\n```homie-intent\n" + JSON.stringify(o) + "\n```\n";
  assert.deepEqual(P.parseModelReply("Hello there.\n\nsession_id: abc"), { reply: "Hello there.", request: null });
  const ok = P.parseModelReply(block({ action: "open-position", wethAmount: "0.002", widthTicks: 600 }));
  assert.equal(ok.reply, "Numbers first.");
  assert.deepEqual(ok.request, { wethWei: 2000000000000000n, widthTicks: 600 });
  assert.match(P.parseModelReply(block({ action: "open-position", wethAmount: "0.002", widthTicks: 600, recipient: "0xdead" })).error, /unexpected fields/);
  assert.match(P.parseModelReply(block({ action: "withdraw", wethAmount: "1", widthTicks: 600 })).error, /unexpected fields/);
  assert.match(P.parseModelReply(block({ action: "open-position", wethAmount: "-1", widthTicks: 600 })).error, /invalid amount/);
  assert.match(P.parseModelReply(block({ action: "open-position", wethAmount: "0.1", widthTicks: 60.5 })).error, /invalid amount/);
  assert.match(P.parseModelReply("```homie-intent\nnot json\n```").error, /not valid JSON/);
  assert.equal(P.parseWeth("1e18"), null);
  assert.equal(P.parseWeth("0"), null);
  assert.equal(P.formatWeth(1500000000000000n), "0.0015");
});

test("the intent is centred on the TWAP, aligned to spacing, and pays the DAO", { skip }, () => {
  const pool = { token0: USDC, token1: cfg.weth, fee: 500 };
  const intent = P.buildMintIntent({ cfg, pool, twapTick: 168802, sqrtPriceX96: SQRT, wethWei: 10n ** 15n, widthTicks: 604, now: 1800000000, deadlineSeconds: 3600 });
  assert.deepEqual(intent.range, { tickLower: 168500, tickUpper: 169100 });
  assert.equal(intent.recipient, cfg.dao);
  assert.equal(intent.amounts.amount1, "1000000000000000");
  assert.equal(intent.notionalWeth, "1000000000000000");
  assert.ok(Number(intent.amounts.amount0) > 40e6 && Number(intent.amounts.amount0) < 50e6);
  assert.equal(intent.deadline, 1800003600);
  assert.throws(() => P.buildMintIntent({ cfg, pool, twapTick: 170000, sqrtPriceX96: SQRT, wethWei: 1n, widthTicks: 200, now: 0, deadlineSeconds: 1 }), /outside the range/);
});

test("the sliding window limits per key and reports when to retry", { skip }, () => {
  const w = new G.Window(2, 1000);
  assert.ok(w.take("a", 0).ok);
  assert.ok(w.take("a", 10).ok);
  assert.deepEqual(w.take("a", 20), { ok: false, retryAfter: 1 });
  assert.ok(w.take("b", 20).ok);
  assert.ok(w.take("a", 1001).ok);
  assert.equal(w.left("a", 1001), 0);
});

// ── the HTTP service ──────────────────────────────────────────────────────────
const TOKEN = "t".repeat(40);
const PQ_ATTESTED = P && P.keccakText("PQAttested(address,bytes32,bytes32)");
const AGENT_PROPOSED = P && P.keccakText("AgentProposed(uint256,uint256,uint64,uint256,bytes32,bytes32)");

function harness({ blocker = null, reply = "", hermesDelay = 0, spotTick = 168803, envelopeSays, ...overrides } = {}) {
  const calls = [];
  const state = {
    seat: { agentId: 11998n, pqPkHash: "0x" + "aa".repeat(32), keyEpoch: 1n, nonce: 4n, spp: cfg.spp, dao: cfg.dao },
    pool: { address: "0x3289680dd4d6c10bb19b899729cda5eef58aeff1", token0: USDC, token1: cfg.weth, fee: 500, sqrtPriceX96: SQRT, spotTick, twapTick: 168802, twapWindow: 600 },
    rule: { allowed: true, minWidth: 200, maxWidth: 4000, maxCenterDev: 600, maxAmountWeth: 10n ** 17n },
    calmTicks: 50, meterRemaining: 10n ** 17n, blocker,
  };
  const hashes = { attest: "0x" + "a1".repeat(32), propose: "0x" + "b2".repeat(32) };
  let digest;
  const client = {
    eth: async (to, data) => { calls.push(["eth_call", data.slice(0, 10)]); return "0x"; },
    rpc: async (method, params) => {
      calls.push([method]);
      if (method === "eth_getBalance") return "0xde0b6b3a7640000";
      if (method === "eth_getBlockByNumber") return { timestamp: "0x6b49d200" };
      if (method === "eth_chainId") return "0xaa36a7";
      if (method === "eth_call") return "0x" + P.word(1);
      if (method === "eth_getTransactionReceipt" && params[0] === hashes.attest) {
        return { logs: [{ address: SEAT, topics: [PQ_ATTESTED, "0x" + P.strip(WALLET).padStart(64, "0"), digest] }] };
      }
      if (method === "eth_getTransactionReceipt" && params[0] === hashes.propose) {
        return { logs: [{ address: SEAT, topics: [AGENT_PROPOSED, "0x" + P.word(42), "0x" + P.word(11998)] }] };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const keyd = async (args) => {
    calls.push(["keyd", args[0], args[0] === "send" ? args[2].slice(0, 10) : undefined, args[4]]);
    if (args[0] === "pubkeys") return JSON.stringify({ agentWallet: WALLET, pqPkHash: state.seat.pqPkHash });
    if (args[0] === "pq-sign") { digest = args[1]; return JSON.stringify({ pkSigMsg: "0x" + "11".repeat(1312) + "22".repeat(2420) + args[1].slice(2) }); }
    if (args[0] === "send") return JSON.stringify({ hash: args[2].startsWith(P.SEL_ATTEST) ? hashes.attest : hashes.propose, status: "success" });
    throw new Error("unexpected keyd call");
  };
  const s = {
    ...G.settings(), token: TOKEN, rpc: "http://rpc.invalid", seat: SEAT, propose: true,
    maxMessage: 600, clientLimit: 10, clientWindowMs: 60_000, globalLimit: 100, globalWindowMs: 60_000,
    proposalsPerHour: 1, proposalsPerDay: 5, maxWethWei: 10n ** 16n, ...overrides,
  };
  const skillDir = new URL("../../../skill/skills/dao-liquidity-planner/scripts/", import.meta.url);
  const skill = Promise.all([import(new URL("compile.mjs", skillDir)), import(new URL("validate.mjs", skillDir))])
    .then(([c, v]) => ({
      compile: c.compile,
      validate: async (intent, conf) => [...(await v.validate(intent, conf, {})), ...(envelopeSays === undefined ? []
        : [envelopeSays ? { ok: true, code: "V3", msg: "on-chain envelope says yes" } : { ok: false, code: "E_ENVELOPE", msg: "on-chain envelope says no" }])],
    }));
  const gw = G.createGateway(s, {
    client, cfg, skill, keyd, readState: async () => state,
    hermes: async (prompt) => { calls.push(["hermes", prompt.length]); await new Promise((r) => setTimeout(r, hermesDelay)); return reply; },
  });
  return { gw, calls, hashes, state };
}

async function serve(gw, fn) {
  await new Promise((r) => gw.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${gw.server.address().port}`;
  const req = (path, body, token = TOKEN) => fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  try { await fn(req); } finally { await new Promise((r) => gw.server.close(r)); }
}

const ASK = "Sure. 0.002 WETH, 600 ticks around the TWAP.\n```homie-intent\n{\"action\":\"open-position\",\"wethAmount\":\"0.002\",\"widthTicks\":600}\n```";

test("refuses requests without the token and messages over the cap", { skip }, async () => {
  const { gw, calls } = harness({ reply: "hi" });
  await serve(gw, async (req) => {
    assert.equal((await req("/chat", { message: "hi" }, "wrong")).status, 401);
    assert.equal((await req("/health", undefined, "")).status, 401);
    assert.equal((await req("/chat", { message: "x".repeat(601) })).status, 413);
    assert.equal((await req("/chat", { message: "   " })).status, 400);
  });
  assert.equal(calls.filter((c) => c[0] === "hermes").length, 0);
});

test("a plain question gets a reply and no proposal", { skip }, async () => {
  const { gw, calls } = harness({ reply: "The envelope allows 200 to 4000 ticks.\nsession_id: 1" });
  await serve(gw, async (req) => {
    const body = await (await req("/chat", { message: "what can you do?", client: "ab".repeat(16) })).json();
    assert.deepEqual(body, { reply: "The envelope allows 200 to 4000 ticks." });
  });
  assert.equal(calls.filter((c) => c[0] === "keyd" && c[1] !== "pubkeys").length, 0);
});

test("a position request is validated, attested, proposed, and then the hourly cap holds", { skip }, async () => {
  const { gw, calls, hashes } = harness({ reply: ASK });
  await serve(gw, async (req) => {
    const first = await (await req("/chat", { message: "open 0.002 WETH" })).json();
    assert.equal(first.draft.ok, true, JSON.stringify(first.draft));
    assert.equal(first.draft.envelope, false);
    assert.equal(first.draft.wethAmount, "0.002");
    assert.equal(first.proposal.status, "submitting");
    await gw.settled();
    const job = await (await req(`/jobs/${first.proposal.jobId}`)).json();
    assert.deepEqual(job, { id: first.proposal.jobId, status: "done", attestTx: hashes.attest, proposeTx: hashes.propose, proposalId: "42" });

    const second = await (await req("/chat", { message: "and another" })).json();
    assert.equal(second.proposal.status, "not_submitted");
    assert.match(second.proposal.reason, /hourly proposal cap/);
    const health = await (await req("/health")).json();
    assert.deepEqual(health.proposalsLeft, { hour: 0, day: 4 });
  });
  const sends = calls.filter((c) => c[0] === "keyd" && c[1] === "send");
  assert.equal(sends.length, 2);
  assert.equal(sends[0][3], "16000000");
  assert.equal(sends[0][2], P.SEL_ATTEST);
  assert.equal(sends[1][2], P.SEL_PROPOSE);
});

test("nothing is signed while the seat is not armed, or above the web chat's WETH cap", { skip }, async () => {
  const blocked = harness({ reply: ASK, blocker: "the DAO has not bound the seat to an agent yet" });
  await serve(blocked.gw, async (req) => {
    const body = await (await req("/chat", { message: "open a position" })).json();
    assert.equal(body.draft.ok, true);
    assert.deepEqual(body.proposal, { status: "not_submitted", reason: "the DAO has not bound the seat to an agent yet" });
    assert.equal((await (await req("/health")).json()).armed, false);
  });
  const big = harness({ reply: ASK.replaceAll("0.002", "0.05") });
  await serve(big.gw, async (req) => {
    const body = await (await req("/chat", { message: "open a big one" })).json();
    assert.equal(body.draft.ok, false);
    assert.match(body.draft.problems[0], /at most 0.01 WETH/);
    assert.equal(body.proposal, undefined);
  });
  for (const h of [blocked, big]) assert.equal(h.calls.filter((c) => c[0] === "keyd" && c[1] !== "pubkeys").length, 0);
});

test("per-client limits and one model run at a time", { skip }, async () => {
  const { gw } = harness({ reply: "ok", clientLimit: 2, hermesDelay: 50 });
  await serve(gw, async (req) => {
    const client = "cd".repeat(16);
    const [a, b] = await Promise.all([req("/chat", { message: "one", client }), req("/chat", { message: "two", client })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 503]);
    assert.equal((await req("/chat", { message: "three", client })).status, 200);
    const limited = await req("/chat", { message: "four", client });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await req("/chat", { message: "five", client: "ef".repeat(16) })).status, 200);
  });
});

test("a live envelope refusal while the pool moves is explained in plain words", { skip }, async () => {
  const { gw, calls } = harness({ reply: ASK, spotTick: 168900, envelopeSays: false });
  await serve(gw, async (req) => {
    const body = await (await req("/chat", { message: "open a position" })).json();
    assert.equal(body.draft.ok, false);
    assert.equal(body.draft.envelope, false);
    assert.deepEqual(body.draft.problems, [
      "E_ENVELOPE: on-chain envelope says no",
      "The pool is moving: spot is 98 ticks from the 10-minute TWAP and the envelope allows 50. Try again when it settles.",
    ]);
    assert.equal(body.proposal, undefined);
  });
  assert.equal(calls.filter((c) => c[0] === "keyd" && c[1] !== "pubkeys").length, 0);
  const ok = harness({ reply: ASK, envelopeSays: true, propose: false });
  await serve(ok.gw, async (req) => {
    const body = await (await req("/chat", { message: "open a position" })).json();
    assert.equal(body.draft.envelope, true);
    assert.deepEqual(body.proposal, { status: "not_submitted", reason: "proposal submission is switched off on this gateway" });
  });
});
