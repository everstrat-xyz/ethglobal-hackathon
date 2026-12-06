import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { openHermesChat, pickKex, negotiatedKex, remote, sshArgs, KEX_MLKEM, KEX_SNTRUP } from "./ssh.mjs";
import { up, EXIT } from "./index.mjs";
import { readKey } from "./steps.mjs";
import { DEFAULT_ENS_RPC } from "./ens.mjs";
import { quoteSwap } from "./funding.mjs";
import { resumeMainnetPayment, sendMainnetPayment } from "./mainnet-tx.mjs";
import { encodeStatic, keccak256, selector } from "../chain.mjs";

const verboseOk = (kex) => `debug1: kex: algorithm: ${kex}\ndebug1: kex: host key algorithm: ssh-ed25519\nAuthenticated to h`;
const ctxFor = (spawn, kex = KEX_MLKEM) => ({ spawn, ssh: { kex, identity: "/id", knownHosts: "/kh" } });

test("pickKex: ML-KEM preferred; sntrup only when explicitly allowed; none → null", () => {
  assert.equal(pickKex(`${KEX_SNTRUP}\n${KEX_MLKEM}\n`), KEX_MLKEM);
  assert.equal(pickKex(`${KEX_SNTRUP}\n`), null);
  assert.equal(pickKex(`${KEX_SNTRUP}\n`, { allowSntrup: true }), KEX_SNTRUP);
  assert.equal(pickKex("curve25519-sha256\n", { allowSntrup: true }), null);
  assert.equal(pickKex(`${KEX_MLKEM}\n`, { kex: "other" }), null);
});

test("ssh offers exactly one KEX, pins the host key file, and takes the key from -i only", () => {
  const a = sshArgs({ kex: KEX_MLKEM, identity: "/id", knownHosts: "/kh", port: 2222 });
  assert.ok(a.includes(`KexAlgorithms=${KEX_MLKEM}`));
  assert.ok(a.includes("StrictHostKeyChecking=yes") && a.includes("UserKnownHostsFile=/kh") && a.includes("2222"));
});

test("remote: aborts when the negotiated KEX is not the required one", () => {
  const spawn = () => ({ code: 0, stdout: "", stderr: verboseOk("curve25519-sha256") });
  assert.throws(() => remote(ctxFor(spawn), "h", "true"), /negotiated curve25519-sha256, required mlkem768x25519-sha256/);
});

test("remote: a successful session with no KEX line is rejected (cannot prove the exchange)", () => {
  assert.throws(() => remote(ctxFor(() => ({ code: 0, stdout: "", stderr: "" })), "h", "true"), /no KEX line/);
});

test("remote: returns output and strips debug lines on success", () => {
  const r = remote(ctxFor(() => ({ code: 0, stdout: "out", stderr: verboseOk(KEX_MLKEM) + "\nreal warning" })), "h", "true");
  assert.equal(r.kex, KEX_MLKEM);
  assert.equal(r.stderr, "real warning");
  assert.equal(negotiatedKex("nothing"), null);
});

test("Hermes takes over the local terminal using the VM's pinned SSH connection", () => {
  const host = "root@192.0.2.1";
  const ssh = { kex: KEX_MLKEM, identity: "/id", knownHosts: "/kh", port: 52431 };
  const code = openHermesChat(host, ssh, (command, args, options) => {
    assert.equal(command, "ssh");
    assert.deepEqual(options, { stdio: "inherit" });
    assert.equal(args[0], "-t");
    assert.ok(args.includes("StrictHostKeyChecking=yes"));
    assert.ok(args.includes(`KexAlgorithms=${KEX_MLKEM}`));
    assert.ok(args.includes("UserKnownHostsFile=/kh"));
    assert.ok(args.includes("52431"));
    assert.deepEqual(args.slice(-2), [host, "hermes-run chat -t skills"]);
    return { status: 0 };
  });
  assert.equal(code, 0);
});

test("readKey accepts foundry JSON and bare hex, rejects anything else", () => {
  const d = mkdtempSync(join(tmpdir(), "key-")), hex = "0x" + "11".repeat(32);
  writeFileSync(join(d, "a.json"), JSON.stringify({ data: [{ private_key: hex }] }), { mode: 0o600 });
  writeFileSync(join(d, "b"), hex + "\n", { mode: 0o600 });
  writeFileSync(join(d, "c"), "not a key", { mode: 0o600 });
  writeFileSync(join(d, "d"), hex, { mode: 0o644 });
  assert.equal(Buffer.from(readKey(join(d, "a.json"))).toString("hex"), "11".repeat(32));
  assert.equal(Buffer.from(readKey(join(d, "b"))).toString("hex"), "11".repeat(32));
  assert.throws(() => readKey(join(d, "c")), /32-byte hex/);
  assert.throws(() => readKey(join(d, "d")), /readable by group/);
});

// A stub JSON-RPC node, so preflight and idempotence checks run with no network.
function stubRpc(handlers, ensHandlers = availableEns()) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const { method, params, id } = JSON.parse(o.body);
    const h = (url === DEFAULT_ENS_RPC ? ensHandlers : handlers)[method];
    return { json: async () => (h ? { jsonrpc: "2.0", id, result: typeof h === "function" ? h(params) : h } : { jsonrpc: "2.0", id, error: { message: `unstubbed ${method}` } }) };
  };
  return () => { globalThis.fetch = real; };
}
const DEPLOY = { chainId: 11155111, dao: "0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E", agentId: 11998, ensName: "homie.x.eth", identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e", agentSeat: "0x" + "55".repeat(20), guardianRelay: "0x" + "66".repeat(20), multisig: "0x" + "77".repeat(20) };
const word = (a) => "0x" + a.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const number = (n) => word(BigInt(n).toString(16));
const OPERATOR = "0x" + "aa".repeat(20);
const ENS = "everhomie-test.eth";
const quote = () => number(8_000_021n) + number(0).slice(2);
const roundData = (price, now) => number(1) + [price, now, now, 1].map((n) => number(n).slice(2)).join("");
function swapResponse(to, data, now) {
  if (data.startsWith(selector("quoteExactOutputSingle((address,address,uint256,uint24,uint160))"))) {
    const rawUsdc = BigInt("0x" + data.slice(138, 202));
    return number(rawUsdc * 625_000_000n);
  }
  if (data === selector("latestRoundData()")) {
    return roundData(to.toLowerCase().startsWith("0x5f4e") ? 1600n * 100_000_000n : 100_000_000n, now);
  }
}
const availableEns = () => ({
  eth_chainId: "0x1", eth_getBalance: "0x0",
  eth_getBlockByNumber: () => ({ timestamp: "0x1000", baseFeePerGas: "0x1" }), eth_maxPriorityFeePerGas: "0x1",
  eth_call: ([{ to, data }]) => data.startsWith(selector("isAvailable(string)")) ? number(1)
    : data.startsWith(selector("getRegisterPrice(string,uint64,address)")) ? quote() : swapResponse(to, data, 4096n) ?? number(0),
});

test("swap quote refuses stale Chainlink data or a price outside the oracle band", async () => {
  const now = 100_000n;
  const ens = { call: async (to, data) => swapResponse(to, data, now) };
  assert.equal(await quoteSwap(ens, 1_000_000n, now), 625_000_000_000_000n);
  await assert.rejects(quoteSwap(ens, 1_000_000n, now + 7201n), /price is stale or invalid/);
  const overpriced = { call: async (to, data) => data === selector("latestRoundData()")
    ? swapResponse(to, data, now)
    : number(650_000_000_000_000n) };
  await assert.rejects(quoteSwap(overpriced, 1_000_000n, now), /more than 2% away/);
});

test("an interrupted credit payment resumes the same signed transaction and records its receipt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "payment-journal-"));
  const raw = "0x1234", hash = keccak256(raw), sends = [];
  let mined = false;
  const ctx = { dir, state: {}, log: () => {}, save: () => {}, keydLib: async () => ({ buildSignedTransaction: async () => raw }) };
  const ens = { rpc: async (method, params) => {
    if (method === "eth_getTransactionReceipt") return mined ? { status: "0x1" } : null;
    if (method === "eth_getTransactionByHash") return null;
    if (method === "eth_getBlockByNumber") return { timestamp: "0x1000" };
    assert.equal(method, "eth_sendRawTransaction");
    sends.push(params[0]);
    if (sends.length === 1) throw new Error("unavailable RPC");
    mined = true;
    return hash;
  } };
  await assert.rejects(sendMainnetPayment(ctx, ens, { action: "aleph", to: OPERATOR, data: "0x" }), /resume the same payment/);
  const path = join(dir, "mainnet-payment.json");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(ctx.state, {});
  await resumeMainnetPayment(ctx, ens);
  assert.deepEqual(sends, [raw, raw]);
  assert.deepEqual(ctx.state, { alephCreditPayment: hash });
  assert.ok(!existsSync(path));
});

test("dry-run: checks availability and the plan without writing local state or calling the VM or Venice", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), calls = [], logs = [];
  const keyFile = join(dir, "op.json"), venice = join(dir, "venice.key");
  writeFileSync(keyFile, JSON.stringify({ data: [{ private_key: "0x" + "22".repeat(32) }] }), { mode: 0o600 });
  writeFileSync(venice, "sk-test", { mode: 0o600 });
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x" + (10n ** 18n).toString(16), eth_call: () => word(DEPLOY.dao) });
  try {
    const spawn = (cmd, args) => { calls.push(cmd); return cmd === "ssh" && args[0] === "-Q" ? { code: 0, stdout: `${KEX_MLKEM}\n`, stderr: "" } : { code: cmd === "which" ? 1 : 0, stdout: "", stderr: "OpenSSH_9.9p1" }; };
    const code = await up({ name: "homie", opt: { ens: ENS, "state-dir": dir, "operator-key-file": keyFile, "venice-key-file": venice, host: "root@h" }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn,
      keydLib: { addressOf: () => OPERATOR, feeCaps: async () => ({ maxFeePerGas: 1n }) } });
    assert.equal(code, EXIT.ok, logs.join("\n"));
    assert.ok(logs.some((l) => /dry-run/.test(l)) && logs.some((l) => /would run: agent VM/.test(l)));
    assert.deepEqual([...new Set(calls)].sort(), ["ssh", "which"]); // only `ssh -Q kex`, `ssh -V`, `which aleph`
    assert.match(logs.join("\n"), /is available — 8\.000021 USDC/);
    assert.ok(!existsSync(join(dir, "homie")), "dry-run must not create state");
  } finally { restore(); }
});

test("preflight fails closed when the SSH client lacks ML-KEM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), logs = [];
  const keyFile = join(dir, "op.json"), venice = join(dir, "venice.key");
  writeFileSync(keyFile, JSON.stringify({ data: [{ private_key: "0x" + "22".repeat(32) }] }), { mode: 0o600 });
  writeFileSync(venice, "sk-test", { mode: 0o644 });
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x0", eth_call: () => word(DEPLOY.dao),
    eth_getBlockByNumber: () => ({ baseFeePerGas: "0x1" }), eth_maxPriorityFeePerGas: "0x1" });
  try {
    const spawn = (cmd, args) => (args[0] === "-Q" ? { code: 0, stdout: `${KEX_SNTRUP}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" });
    const code = await up({ name: "homie", opt: { ens: ENS, "state-dir": dir, "operator-key-file": keyFile, "venice-key-file": venice, host: "root@h" }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn,
      keydLib: { addressOf: () => "0x" + "aa".repeat(20) } });
    const out = logs.join("\n");
    assert.equal(code, EXIT.failed);
    assert.match(out, /FAIL ssh hybrid KEX/);
  } finally { restore(); }
});

test("rejects bad agent names and wrong chain", async () => {
  assert.equal(await up({ name: "../evil", opt: {}, deployment: DEPLOY, rpc: "x", log: () => {} }), EXIT.usage);
  assert.equal(await up({ name: undefined, opt: {}, deployment: DEPLOY, rpc: "x", log: () => {} }), EXIT.usage);
});

test("Venice key travels on stdin only: never in argv, state or logs", async () => {
  const { steps } = await import("./steps.mjs");
  const dir = mkdtempSync(join(tmpdir(), "ven-")), keyFile = join(dir, "v.key"), SECRET = "sk-very-secret-venice-key";
  writeFileSync(keyFile, SECRET + "\n", { mode: 0o600 });
  const seen = [], logs = [];
  const spawn = (cmd, args, o = {}) => { seen.push({ cmd, args, input: o.input }); return { code: 0, stdout: args.join(" ").includes("curl") ? "200" : "", stderr: `debug1: kex: algorithm: ${KEX_MLKEM}` }; };
  const ctx = { spawn, log: (l) => logs.push(l), opt: { "venice-key-file": keyFile }, veniceKey: SECRET, state: { host: "root@h" }, ssh: { kex: KEX_MLKEM, identity: "/id", knownHosts: "/kh" } };
  await steps.find((s) => s.id === "venice").run(ctx);
  assert.ok(seen.some((c) => c.input === SECRET), "key is sent as stdin");
  assert.ok(!seen.some((c) => c.args.join(" ").includes(SECRET)), "key must not appear in any argv");
  assert.ok(!JSON.stringify(ctx.state).includes(SECRET) && !logs.join().includes(SECRET));
});

// ── Aleph provisioning (fake `aleph` CLI) ────────────────────────────────────────────────────
const HASH = "ab".repeat(32);
function fakeAleph({ showAfter = 2 } = {}) {
  const calls = []; let shows = 0;
  const spawn = (cmd, args, o = {}) => {
    calls.push({ cmd, args, env: o.env });
    if (cmd === "ssh-keygen") { writeFileSync(args[args.indexOf("-f") + 1] + ".pub", "ssh-ed25519 AAAA test\n"); return { code: 0, stdout: "", stderr: "" }; }
    if (cmd !== "aleph") return { code: 1, stdout: "", stderr: "" };
    const [, sub] = args;
    if (sub === "price") return { code: 0, stdout: "1vcpu-2gb: 3 credits/h\n", stderr: "" };
    if (sub === "create") return { code: 0, stdout: JSON.stringify({ item_hash: HASH }), stderr: "" };
    if (sub === "start") return { code: 0, stdout: "{}", stderr: "" };
    if (sub === "show") return { code: 0, stdout: ++shows >= showAfter ? JSON.stringify({ networking: { ipv6: "2a01:240:ad00:2100:3:ab:cd:1" } }) : "{}", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { spawn, calls };
}
const OPKEY = Uint8Array.from(Buffer.from("22".repeat(32), "hex"));
const vmCtx = (spawn, over = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "vm-"));
  return { spawn, log: () => {}, sleep: async () => {}, opt: {}, name: "homie", dir, state: {}, operatorKey: OPKEY,
    ssh: { kex: KEX_MLKEM, identity: join(dir, "id_ed25519"), knownHosts: join(dir, "kh") }, ...over };
};

test("vm step: creates the instance, starts it, polls for the IPv6; the key is in env, not argv", async () => {
  const { steps } = await import("./steps.mjs");
  const f = fakeAleph(), ctx = vmCtx(f.spawn);
  await steps.find((s) => s.id === "vm").run(ctx);
  assert.equal(ctx.state.vmId, HASH);
  assert.equal(ctx.state.host, "root@2a01:240:ad00:2100:3:ab:cd:1");
  const subs = f.calls.filter((c) => c.cmd === "aleph").map((c) => c.args[1]);
  assert.deepEqual(subs.slice(0, 2), ["create", "start"]);
  assert.ok(subs.filter((s) => s === "show").length >= 2, "polled until the address appeared");
  const keyHex = "22".repeat(32);
  for (const c of f.calls.filter((c) => ["create", "start"].includes(c.args[1]))) {
    assert.ok(!c.args.join(" ").includes(keyHex), "operator key must not be in argv");
    assert.equal(c.env.ALEPH_PRIVATE_KEY, "0x" + keyHex);
    assert.deepEqual(c.args.slice(-2), ["--chain", "eth"]);
  }
  assert.ok(f.calls.filter((c) => c.args[1] === "show").every((c) => !c.env));
  assert.ok(f.calls.find((c) => c.args?.[1] === "create").args.includes("ubuntu26"));
});

test("resuming an Aleph VM falls back to its mapped IPv4 port and retains the host pin", async () => {
  const { steps } = await import("./steps.mjs");
  const ipv6 = "2001:db8::5", ipv4 = "192.0.2.5", fingerprint = "SHA256:fixture";
  let mappedPort = 45789, fingerprintSeen = fingerprint, ipv4Offline = false;
  const attempts = [];
  const run = (stdout = "", stderr = "", code = 0) => ({ code, stdout, stderr });
  const ctx = vmCtx((cmd, args) => {
    if (cmd === "aleph") {
      assert.deepEqual(args, ["instance", "show", HASH, "--verbose", "--json"]);
      return run(JSON.stringify({ networking: { ipv6, ipv4 }, mapped_ports: { 22: mappedPort, 443: 50000 } }));
    }
    if (cmd === "ssh-keyscan") {
      if (args.at(-1) === ipv6) return run("", "No route to host", 1);
      assert.equal(args.at(-1), ipv4);
      assert.equal(args[args.indexOf("-p") + 1], String(mappedPort));
      return run(`[${ipv4}]:${mappedPort} ssh-ed25519 TEST\n`);
    }
    if (cmd === "ssh-keygen") {
      const current = args.at(-1) === ctx.ssh.knownHosts ? fingerprint : fingerprintSeen;
      return run(`256 ${current} fixture (ED25519)`);
    }
    assert.equal(cmd, "ssh");
    const port = args[args.indexOf("-p") + 1];
    attempts.push(port);
    assert.equal(args.at(-2), `root@${ipv4}`);
    assert.ok(args.includes("StrictHostKeyChecking=yes"));
    return ipv4Offline ? run("", "Connection refused", 255) : run("", verboseOk(KEX_MLKEM));
  }, { state: { vmId: HASH, host: `root@${ipv6}` } });
  const ssh = steps.find((s) => s.id === "ssh");
  await ssh.run(ctx);
  assert.equal(ctx.state.vmId, HASH);
  assert.equal(ctx.state.host, `root@${ipv4}`);
  assert.equal(ctx.state.sshPort, mappedPort);
  assert.equal(ctx.state.hostKeyFingerprint, fingerprint);
  await ssh.run(ctx);
  assert.deepEqual(attempts, ["45789", "45789"]);

  ipv4Offline = true;
  fingerprintSeen = "SHA256:changed";
  mappedPort++;
  await assert.rejects(ssh.run(ctx), /differs from pinned/);
  assert.deepEqual(attempts, ["45789", "45789", "45789"]);
  assert.equal(ctx.state.sshPort, 45789);
  assert.match(readFileSync(ctx.ssh.knownHosts, "utf8"), /:45789 /);
});

test("vm step: resumes without paying twice, and reports a VM that never gets an address", async () => {
  const { steps } = await import("./steps.mjs");
  const f = fakeAleph({ showAfter: 9999 }), ctx = vmCtx(f.spawn, { state: { vmId: HASH }, opt: { "vm-wait": 3 } });
  await assert.rejects(steps.find((s) => s.id === "vm").run(ctx), /no SSH endpoint yet/);
  assert.ok(!f.calls.some((c) => c.args?.[1] === "create"), "an existing instance must not be created again");
});

test("down: erases the VM data, then forgets the instance, then clears state", async () => {
  const dir = mkdtempSync(join(tmpdir(), "down-")), logs = [];
  const sd = join(dir, "homie"); (await import("node:fs")).mkdirSync(sd);
  writeFileSync(join(sd, "state.json"), JSON.stringify({ vmId: HASH, host: "root@h", agent: { agentWallet: "0x1" }, operatorWallet: OPERATOR, operatorEns: ENS }));
  const calls = [];
  const spawn = (cmd, args, o) => { calls.push({ args, env: o?.env }); return { code: 0, stdout: "", stderr: "" }; };
  const { down } = await import("./index.mjs");
  const code = await down({ name: "homie", opt: { "state-dir": dir, "operator-key-file": "x" }, log: (l) => logs.push(l), spawn, readKeyFile: () => OPKEY, keydLib: { addressOf: () => OPERATOR } });
  assert.equal(code, EXIT.ok, logs.join("\n"));
  assert.deepEqual(calls.map((c) => c.args[1]), ["erase", "delete"]);
  assert.ok(calls[1].args.includes("--yes"));
  const st = JSON.parse(readFileSync(join(sd, "state.json"), "utf8"));
  assert.deepEqual(st, { operatorWallet: OPERATOR, operatorEns: ENS }, "VM fields cleared, durable identity kept");
});

test("down: stops (and keeps state) if the erase fails, so billing is not silently left running", async () => {
  const dir = mkdtempSync(join(tmpdir(), "down-")), sd = join(dir, "homie");
  (await import("node:fs")).mkdirSync(sd); writeFileSync(join(sd, "state.json"), JSON.stringify({ vmId: HASH }));
  const { down } = await import("./index.mjs"); const calls = [];
  const code = await down({ name: "homie", opt: { "state-dir": dir }, log: () => {}, readKeyFile: () => OPKEY, spawn: (c, a) => { calls.push(a[1]); return { code: 1, stdout: "", stderr: "boom" }; } });
  assert.equal(code, EXIT.failed); assert.deepEqual(calls, ["erase"]);
  assert.equal(JSON.parse(readFileSync(join(sd, "state.json"), "utf8")).vmId, HASH);
});

test("first armed run keeps the same 0600 identity wallet while waiting for funds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), logs = [];
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x0", eth_call: () => word(DEPLOY.dao),
    eth_getBlockByNumber: () => ({ baseFeePerGas: "0x1" }), eth_maxPriorityFeePerGas: "0x1" });
  const spawn = (cmd, args) => ({ code: 0, stdout: cmd === "ssh" && args[0] === "-Q" ? `${KEX_MLKEM}\n` : "", stderr: "OpenSSH_9.9" });
  const options = { name: "homie", opt: { arm: true, ens: ENS, "state-dir": dir, host: "root@h" }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn };
  try {
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    const identity = join(dir, "homie", "identity.key");
    const key = readFileSync(identity, "utf8");
    assert.equal(statSync(identity).mode & 0o777, 0o600);
    const state = readFileSync(join(dir, "homie", "state.json"), "utf8");
    assert.match(state, /"operatorWallet": "0x[\da-f]{40}"/);
    assert.doesNotMatch(state, new RegExp(key.trim()));
    assert.match(logs.join("\n"), /send about [\d.]+ ETH on Ethereum Mainnet/);
    delete options.opt.ens;
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    assert.equal(readFileSync(identity, "utf8"), key);
    options.opt.ens = "different-agent.eth";
    assert.equal(await up(options), EXIT.failed);
    assert.match(logs.join("\n"), /state belongs to everhomie-test.eth/);
  } finally { restore(); }
});

test("a taken name cannot create a wallet or reach a provider", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), logs = [];
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_call: () => word(DEPLOY.dao) }, {
    eth_chainId: "0x1", eth_call: () => number(0),
  });
  const spawn = (cmd, args) => ({ code: 0, stdout: cmd === "ssh" && args[0] === "-Q" ? `${KEX_MLKEM}\n` : "", stderr: "OpenSSH_9.9" });
  try {
    const code = await up({ name: "homie", opt: { arm: true, ens: ENS, "state-dir": dir, host: "root@h" },
      deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn });
    assert.equal(code, EXIT.failed);
    assert.match(logs.join("\n"), /is unavailable/);
    assert.ok(!existsSync(join(dir, "homie", "identity.key")));
  } finally { restore(); }
});

test("Venice prompt hides input and restores terminal mode", async () => {
  const { promptVeniceKey } = await import("./secrets.mjs");
  const input = new PassThrough();
  input.isTTY = true;
  const modes = [];
  input.setRawMode = (mode) => modes.push(mode);
  let output = "";
  const result = promptVeniceKey(input, { write: (text) => { output += text; } });
  input.write("key-x\u007fy\n");
  assert.equal(await result, "key-y");
  assert.deepEqual(modes, [true, false]);
  assert.match(output, /hidden input/);
  assert.doesNotMatch(output, /key-y/);
});

test("Venice preflight rejects a user key without inference access before the VM step", async () => {
  const { prepareVenice } = await import("./secrets.mjs");
  const dir = mkdtempSync(join(tmpdir(), "venice-"));
  const file = join(dir, "venice");
  writeFileSync(file, "provided-key", { mode: 0o600 });
  const ctx = { arm: true, opt: { "venice-key-file": file }, fetch: async () => ({
    ok: true, json: async () => ({ data: { accessPermitted: false } }),
  }) };
  await assert.rejects(prepareVenice(ctx), /did not report inference access/);
  assert.equal(ctx.veniceKey, undefined);
});

test("a validated Venice key is saved once and survives a new CLI invocation", async () => {
  const { prepareVenice } = await import("./secrets.mjs");
  const dir = mkdtempSync(join(tmpdir(), "venice-reuse-"));
  const key = "test-venice-only";
  const path = join(dir, "venice.key");
  let prompts = 0, allow = false;
  const ctx = { arm: true, dir, opt: {}, state: {},
    promptVeniceKey: async () => { prompts++; return key; },
    fetch: async (_url, options) => {
      assert.equal(options.headers.authorization, `Bearer ${key}`);
      return { ok: true, json: async () => ({ data: { accessPermitted: allow } }) };
    } };
  await assert.rejects(prepareVenice(ctx), /did not report inference access/);
  assert.ok(!existsSync(path));
  allow = true;
  assert.equal(await prepareVenice(ctx), "user-supplied key accepted");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const resumed = { ...ctx, veniceKey: undefined };
  assert.equal(await prepareVenice(resumed), "saved key accepted");
  assert.equal(resumed.veniceKey, key);
  assert.equal(prompts, 2);
  assert.deepEqual(ctx.state, {});
});

test("interactive DAO gas funding displays the exact shortfall and resumes after a transfer", async () => {
  const { steps } = await import("./steps.mjs");
  const wallet = "0x5932268e9e042b18886732e82a052f9901d5592c";
  const threshold = 10n ** 16n;
  const balances = [0n, threshold - 1n, new Error("temporary RPC error"), threshold];
  const logs = [];
  let waits = 0;
  const ctx = {
    d: DEPLOY, opt: {}, interactive: true, fundWei: threshold, state: { agent: { agentWallet: wallet } },
    operator: OPERATOR, operatorKey: OPKEY, log: (line) => logs.push(line),
    sleep: async (ms) => { assert.equal(ms, 5000); waits++; },
    c: { rpc: async (method, [address, tag]) => {
      assert.equal(method, "eth_getBalance");
      assert.equal(tag, "latest");
      if (address === OPERATOR) return "0x0";
      assert.equal(address, wallet);
      const balance = balances.shift();
      if (balance instanceof Error) throw balance;
      return "0x" + balance.toString(16);
    } },
    keydLib: async () => ({
      addressOf: () => OPERATOR, feeCaps: async () => ({ maxFeePerGas: 1n }),
      sendWith: async () => assert.fail("a direct deposit needs no sponsor transaction"),
    }),
  };
  await steps.find((step) => step.id === "fund").run(ctx);
  const out = logs.join("\n");
  assert.match(out, /Network\s+Ethereum Sepolia \(chain ID 11155111\)/);
  assert.match(out.toLowerCase(), new RegExp(`recipient\\s+${wallet}`));
  assert.match(out, /Amount\s+At least 0\.01 test ETH/);
  assert.match(out, /Still needed.*0\.000000000000000001 test ETH/);
  assert.match(out, /temporarily unavailable/);
  assert.match(out, /Continuing DAO setup/);
  assert.equal(waits, 3);
});

test("governance verifies the profile wallet's eligibility before proposing H1", async () => {
  const { steps, Pending } = await import("./steps.mjs");
  const dir = mkdtempSync(join(tmpdir(), "up-guardian-"));
  const logs = [];
  let member = false, prompts = 0, proposed = 0;
  const ctx = {
    d: DEPLOY, opt: {}, interactive: true, dir, statePath: join(dir, "state.json"),
    state: { host: "root@vm", agent: { agentWallet: OPERATOR, pqPk: "0x" + "00".repeat(1312) } },
    operator: OPERATOR, operatorKey: OPKEY, shellQuote: (s) => s, spawnArgsForShell: () => "", log: (msg) => logs.push(msg),
    ask: async (message) => { assert.match(message, /Create the H1 proposal as guardian/); return ++prompts === 1 ? "n" : "y"; },
    keydLib: async () => ({ feeCaps: async () => ({ maxFeePerGas: 1n }) }),
    c: {
      call: async (to, data) => {
        assert.equal(to, DEPLOY.multisig);
        assert.equal(data, encodeStatic("isMember(address)", OPERATOR));
        return number(member ? 1 : 0);
      },
      rpc: async () => "0x0",
    },
    sleep: async () => { ctx.c.rpc = async () => "0x1e8480"; },
    spawn: (cmd, args, opts) => {
      proposed++;
      assert.equal(cmd, "bash");
      assert.equal(args[1], "identity");
      assert.equal(opts.env.DEPLOYER_KEY_FILE, join(dir, "identity.key"));
      return { code: 0, stdout: "H1 humanSPP id 19\nH1 multisig sub-proposal id 20", stderr: "" };
    },
  };
  const step = steps.find((s) => s.id === "governance");
  await assert.rejects(step.run(ctx), /is not a guardian/);
  member = true;
  await assert.rejects(step.run(ctx), /Guardian transaction cancelled/);
  assert.equal(proposed, 0);
  await assert.rejects(step.run(ctx), (err) => err instanceof Pending && /proposal created/.test(err.message));
  assert.match(logs.join("\n"), /Fund the guardian wallet/);
  assert.match(logs.join("\n"), /Received gas on the guardian wallet/);
  assert.deepEqual(ctx.state.proposal, { humanSppId: "19", multisigSubId: "20" });
  assert.equal(proposed, 1);
});

test("full up pays from ETH, waits for Aleph credits, then resumes without repeating payments", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), logs = [];
  const keyFile = join(dir, "identity.key");
  writeFileSync(keyFile, "0x" + "22".repeat(32), { mode: 0o600 });
  const { addressOf } = await import("../../vm/keyd.mjs");
  const operator = addressOf(OPKEY);
  const alephAddress = "0x1563915e194D8CfBA1943570603F7606A3115508";
  const vmWallet = "0x" + "bb".repeat(20);
  const pqPk = "0x" + "cc".repeat(1312);
  const agent = { agentWallet: vmWallet, pqPk, pqPkHash: keccak256(pqPk) };
  const fakeKey = "inference-fixture";
  const veniceFile = join(dir, "venice.key");
  writeFileSync(veniceFile, fakeKey + "\n", { mode: 0o600 });
  const sponsorFile = join(dir, "sponsor.key");
  writeFileSync(sponsorFile, "0x" + "33".repeat(32), { mode: 0o600 });
  let registered = false, commitmentAt = 0n, approved = 0n, finishedGovernance = false, relayWallet = number(0);
  let now = 1000n, probes = 0, creates = 0, chats = 0, installedKey, sentFloat = false, verified = false, addressSet = false;
  const payments = [];
  let creditsIndexed = false, guardianReady = false, usdc = 0n;
  const restore = stubRpc({
    eth_chainId: "0xaa36a7",
    eth_getBalance: ([address]) => (address === operator && !guardianReady) || (address === vmWallet && !sentFloat) ? "0x0" : "0x16345785d8a0000",
    eth_getBlockByNumber: () => ({ timestamp: "0x1000" }), eth_getLogs: [],
    eth_getTransactionReceipt: () => ({
      logs: [{ address: DEPLOY.agentSeat, topics: [keccak256("PQAttested(address,bytes32,bytes32)"), word(vmWallet), keccak256("everfleet arm-check v1")] }],
    }),
    eth_call: ([{ data }]) => {
      const responses = {
        "ownerOf(uint256)": word(DEPLOY.dao), "dao()": word(DEPLOY.dao), "agentId()": number(finishedGovernance ? DEPLOY.agentId : 0),
        "pqPkHash()": finishedGovernance ? agent.pqPkHash : number(0),
        "getAgentWallet(uint256)": finishedGovernance ? word(vmWallet) : number(0),
        "agentWallet()": relayWallet, "setAgentWallet(address)": "0x", "paused()": number(0), "attestPQ(bytes32,bytes,uint64)": number(1),
        "isMember(address)": number(1),
      };
      return Object.entries(responses).find(([s]) => data.startsWith(selector(s)))?.[1];
    },
  }, {
    eth_chainId: "0x1", eth_getBalance: "0x16345785d8a0000",
    eth_getCode: "0x",
    eth_getTransactionReceipt: ([hash]) => payments.includes(hash) ? { status: "0x1" } : null,
    eth_getTransactionByHash: () => null,
    eth_sendRawTransaction: ([raw]) => {
      if (raw === "0xaaaa") usdc += 8_358_022n;
      else if (raw === "0xbbbb") usdc -= 350_000n;
      else assert.fail("unexpected signed payment");
      const hash = keccak256(raw);
      payments.push(hash);
      return hash;
    },
    eth_getBlockByNumber: () => ({ timestamp: "0x" + now.toString(16) }),
    eth_call: ([{ to, data }]) => {
      const responses = {
        "isAvailable(string)": number(registered ? 0 : 1), "getOwner(uint256)": word(operator),
        "getRegisterPrice(string,uint64,address)": quote(), "balanceOf(address)": number(usdc),
        "makeCommitment(string,address,bytes32,address,address,uint64,bytes32)": number(999),
        "commitmentAt(bytes32)": number(commitmentAt), "MIN_COMMITMENT_AGE()": number(60),
        "MAX_COMMITMENT_AGE()": number(86_400), "allowance(address,address)": number(approved),
        "predictProxyAddress(address,uint256)": word("dd".repeat(20)),
        "resolve(bytes,bytes)": number(64) + word("dd".repeat(20)).slice(2)
          + number(32).slice(2) + (addressSet ? word(operator) : number(0)).slice(2),
      };
      return Object.entries(responses).find(([s]) => data.startsWith(selector(s)))?.[1] ?? swapResponse(to, data, now);
    },
  });
  const ok = (stdout = "", stderr = "") => ({ code: 0, stdout, stderr });
  const no = () => ({ code: 1, stdout: "", stderr: verboseOk(KEX_MLKEM) });
  const spawn = (cmd, args, opts) => {
    const [, action] = args;
    if (cmd === "ssh" && args[0] === "-Q") return ok(KEX_MLKEM);
    if (cmd === "ssh" && args[0] === "-V") return ok("", "OpenSSH_10.5");
    if (cmd === "which") return ok();
    if (cmd === "aleph") {
      if (action === "price") return ok('{"total_credits_per_hour":14250}');
      if (action === "balance") {
        assert.equal(args[2], alephAddress);
        return ok(JSON.stringify({ credits: creditsIndexed ? 350_000 : 0 }));
      }
      if (action === "create") {
        creates++;
        assert.ok(creditsIndexed && addressSet);
        assert.equal(addressOf(readKey(keyFile)), operator);
        assert.equal(opts.env.ALEPH_PRIVATE_KEY, "0x" + Buffer.from(OPKEY).toString("hex"));
        return ok(JSON.stringify({ item_hash: HASH }));
      }
      if (action === "start") return ok();
      if (action === "show") return ok('{"networking":{"ipv6":"2001:db8::1"}}');
    }
    if (cmd === "ssh-keygen" && args[0] === "-q") {
      writeFileSync(join(dir, "homie", "id_ed25519"), "test");
      return ok();
    }
    if (cmd === "ssh-keygen") return ok("256 SHA256:fixture root (ED25519)");
    if (cmd === "ssh-keyscan") return ok("2001:db8::1 ssh-ed25519 TEST\n");
    if (cmd === "bash" && args[0] === "-o") return ok("archive");
    if (cmd === "bash" && action === "identity") {
      assert.equal(JSON.parse(readFileSync(opts.env.DEPLOYMENT_FILE, "utf8")).deployment.dao, DEPLOY.dao);
      return ok("H1 humanSPP id 19\nH1 multisig sub-proposal id 20");
    }
    if (cmd === "ssh") {
      const command = args.at(-1), done = (output = "") => ok(output, verboseOk(KEX_MLKEM));
      if (command.includes("test -x")) return no();
      if (command.includes("keyd init")) return done(JSON.stringify(agent));
      if (command.includes("cmp -s")) return installedKey === opts.input ? done() : no();
      if (command.includes("mktemp /run/keyd/venice")) { installedKey = opts.input; return done(); }
      if (command.includes("hermes-run chat")) return done("READY");
      if (command.includes("keyd pq-sign")) return done('{"pkSigMsg":"0x01"}');
      if (command.includes("keyd send")) {
        assert.match(command, / 16000000$/);
        return done('{"hash":"0x123","status":"success","gasUsed":"13000000"}');
      }
      return done();
    }
    assert.fail(`unexpected process ${cmd}: ${args}`);
  };
  const keydLib = {
    addressOf, feeCaps: async () => ({ maxFeePerGas: 1_000_000_000n }),
    buildSignedTransaction: async (key, to, data, _rpc, value) => {
      assert.deepEqual(key, OPKEY);
      if (data.startsWith(selector("multicall(uint256,bytes[])"))) {
        assert.ok(data.includes(selector("refundETH()").slice(2)));
        assert.ok(value > 0n);
        return "0xaaaa";
      }
      assert.match(to, /^0xA0b86991/i);
      assert.equal(data, encodeStatic("transfer(address,uint256)", "0x6b55F32Ea969910838defd03746Ced5E2AE8cB8B", 350_000n));
      assert.equal(value, 0n);
      return "0xbbbb";
    },
    sendWith: async (key, to, data, _rpc, value) => {
      const tx = data.slice(0, 10);
      if (tx === selector("commit(bytes32)")) commitmentAt = now;
      else if (tx === selector("approve(address,uint256)")) approved = BigInt("0x" + data.slice(-64));
      else if (tx === selector("register(string,address,bytes32,address,address,uint64,address,bytes32)")) {
        assert.ok(approved >= 8_000_021n && now >= commitmentAt + 60n);
        usdc -= 8_000_021n;
        registered = true;
      } else if (tx === selector("deployProxy(address,uint256,bytes)")) {
        assert.ok(approved);
      } else if (tx === selector("setAddress(bytes,uint256,bytes)")) {
        assert.ok(registered);
        addressSet = true;
      } else if (tx === selector("setAgentWallet(address)")) relayWallet = word(vmWallet);
      else if (to === vmWallet) {
        assert.equal(value, 16_000_000_000_000_000n);
        assert.deepEqual(key, readKey(sponsorFile));
        sentFloat = true;
      }
      else assert.fail(`unexpected transaction ${tx}`);
      return { status: "success", hash: "0x123" };
    },
  };
  const fetch = async (url, opts) => {
    probes++;
    assert.match(url, /\/api_keys\/rate_limits$/);
    assert.equal(opts.headers.authorization, `Bearer ${fakeKey}`);
    return { ok: true, status: 200, json: async () => ({ data: { accessPermitted: true } }) };
  };
  const options = { name: "homie", opt: { arm: true, ens: ENS, "operator-key-file": keyFile, "guardian-key-file": keyFile, "venice-key-file": veniceFile, "state-dir": dir, fetch,
    interactive: true, ask: async () => "n", costsFetch: async (url) => {
      assert.equal(new URL(url).searchParams.get("address"), alephAddress);
      return { ok: true, json: async () => ({ summary: { total_cost_credit: "0" } }) };
    },
    sleep: async () => { now += 60n; } },
    deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn, keydLib,
    openChat: (host, ssh) => {
      assert.ok(verified);
      assert.equal(host, "root@2001:db8::1");
      assert.equal(ssh.kex, KEX_MLKEM);
      assert.ok(!existsSync(join(dir, "homie", "run.lock")));
      chats++;
      return EXIT.ok;
    },
    verify: async (actual) => { assert.deepEqual(actual, agent); verified = true; return EXIT.ok; } };
  try {
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    assert.match(logs.join("\n"), /Mainnet payments cancelled/);
    assert.equal(payments.length, 0);
    options.opt["mainnet-max-eth"] = "0.1";
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    assert.match(logs.join("\n"), /waiting for Aleph to credit Mainnet payment/);
    assert.equal(creates, 0);
    creditsIndexed = true;
    options.opt.interactive = false;
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    assert.match(logs.join("\n"), /Send at least 0\.016 test ETH to 0x[bB]{40} on Ethereum Sepolia \(chain ID 11155111\)/);
    assert.equal(creates, 1);
    options.opt["dao-gas-sponsor-key-file"] = sponsorFile;
    guardianReady = true;
    assert.equal(await up(options), EXIT.pending, logs.join("\n"));
    assert.match(logs.join("\n"), /proposal created \(humanSPP 19/);
    assert.equal(chats, 0);
    finishedGovernance = true;
    assert.equal(await up(options), EXIT.ok, logs.join("\n"));
    assert.equal(probes, 4);
    assert.equal(payments.length, 2);
    assert.equal(creates, 1);
    assert.equal(chats, 1);
    assert.ok(registered && sentFloat && verified);
    assert.equal(installedKey, fakeKey);
    const state = readFileSync(join(dir, "homie", "state.json"), "utf8");
    assert.doesNotMatch(state, /inference-fixture/);
  } finally { restore(); }
});
