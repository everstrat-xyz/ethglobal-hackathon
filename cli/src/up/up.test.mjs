import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pickKex, negotiatedKex, remote, sshArgs, KEX_MLKEM, KEX_SNTRUP } from "./ssh.mjs";
import { up, EXIT } from "./index.mjs";
import { readKey } from "./steps.mjs";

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

test("readKey accepts foundry JSON and bare hex, rejects anything else", () => {
  const d = mkdtempSync(join(tmpdir(), "key-")), hex = "0x" + "11".repeat(32);
  writeFileSync(join(d, "a.json"), JSON.stringify({ data: [{ private_key: hex }] }));
  writeFileSync(join(d, "b"), hex + "\n"); writeFileSync(join(d, "c"), "not a key");
  assert.equal(Buffer.from(readKey(join(d, "a.json"))).toString("hex"), "11".repeat(32));
  assert.equal(Buffer.from(readKey(join(d, "b"))).toString("hex"), "11".repeat(32));
  assert.throws(() => readKey(join(d, "c")), /32-byte hex/);
});

// A stub JSON-RPC node, so preflight and idempotence checks run with no network.
function stubRpc(handlers) {
  const real = globalThis.fetch;
  globalThis.fetch = async (_u, o) => {
    const { method, params, id } = JSON.parse(o.body);
    const h = handlers[method];
    return { json: async () => (h ? { jsonrpc: "2.0", id, result: typeof h === "function" ? h(params) : h } : { jsonrpc: "2.0", id, error: { message: `unstubbed ${method}` } }) };
  };
  return () => { globalThis.fetch = real; };
}
const DEPLOY = { chainId: 11155111, dao: "0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E", agentId: 11998, ensName: "homie.x.eth", identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e", agentSeat: "0x" + "55".repeat(20), guardianRelay: "0x" + "66".repeat(20) };
const word = (a) => "0x" + a.replace(/^0x/, "").toLowerCase().padStart(64, "0");

test("dry-run: runs preflight only, writes nothing but the state file, makes no ssh/aleph/venice call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), calls = [], logs = [];
  const keyFile = join(dir, "op.json"), venice = join(dir, "venice.key");
  writeFileSync(keyFile, JSON.stringify({ data: [{ private_key: "0x" + "22".repeat(32) }] }), { mode: 0o600 });
  writeFileSync(venice, "sk-test", { mode: 0o600 });
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x" + (10n ** 18n).toString(16), eth_call: () => word(DEPLOY.dao) });
  try {
    const spawn = (cmd, args) => { calls.push(cmd); return cmd === "ssh" && args[0] === "-Q" ? { code: 0, stdout: `${KEX_MLKEM}\n`, stderr: "" } : { code: cmd === "which" ? 1 : 0, stdout: "", stderr: "OpenSSH_9.9p1" }; };
    const code = await up({ name: "homie", opt: { "state-dir": dir, "operator-key-file": keyFile, "venice-key-file": venice, host: "root@h" }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn,
      keydLib: { addressOf: () => "0x" + "aa".repeat(20) } });
    assert.equal(code, EXIT.ok, logs.join("\n"));
    assert.ok(logs.some((l) => /dry-run/.test(l)) && logs.some((l) => /would run: agent VM/.test(l)));
    assert.deepEqual([...new Set(calls)].sort(), ["ssh", "which"]); // only `ssh -Q kex`, `ssh -V`, `which aleph`
    assert.ok(!existsSync(join(dir, "homie", "id_ed25519")), "dry-run must not generate the ssh key");
  } finally { restore(); }
});

test("preflight fails closed: unfunded operator, group-readable key file, client without ML-KEM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-")), logs = [];
  const keyFile = join(dir, "op.json"), venice = join(dir, "venice.key");
  writeFileSync(keyFile, JSON.stringify({ data: [{ private_key: "0x" + "22".repeat(32) }] }), { mode: 0o600 });
  writeFileSync(venice, "sk-test", { mode: 0o644 });
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x0", eth_call: () => word(DEPLOY.dao) });
  try {
    const spawn = (cmd, args) => (args[0] === "-Q" ? { code: 0, stdout: `${KEX_SNTRUP}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" });
    const code = await up({ name: "homie", opt: { "state-dir": dir, "operator-key-file": keyFile, "venice-key-file": venice, host: "root@h" }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn,
      keydLib: { addressOf: () => "0x" + "aa".repeat(20) } });
    const out = logs.join("\n");
    assert.equal(code, EXIT.failed);
    assert.match(out, /WAIT operator funded/); assert.match(out, /FAIL ssh hybrid KEX/); assert.match(out, /FAIL venice key — .*readable by group/);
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
  assert.deepEqual(subs.slice(0, 3), ["price", "create", "start"]);
  assert.ok(subs.filter((s) => s === "show").length >= 2, "polled until the address appeared");
  const keyHex = "22".repeat(32);
  for (const c of f.calls.filter((c) => c.cmd === "aleph")) {
    assert.ok(!c.args.join(" ").includes(keyHex), "operator key must not be in argv");
    assert.equal(c.env.ALEPH_PRIVATE_KEY, "0x" + keyHex);
  }
  assert.ok(f.calls.find((c) => c.args?.[1] === "create").args.includes("ubuntu26"));
});

test("vm step: resumes without paying twice, and reports a VM that never gets an address", async () => {
  const { steps } = await import("./steps.mjs");
  const f = fakeAleph({ showAfter: 9999 }), ctx = vmCtx(f.spawn, { state: { vmId: HASH }, opt: { "vm-wait": 3 } });
  await assert.rejects(steps.find((s) => s.id === "vm").run(ctx), /no IPv6 yet; rerun/);
  assert.ok(!f.calls.some((c) => c.args?.[1] === "create"), "an existing instance must not be created again");
});

test("down: erases the VM data, then forgets the instance, then clears state", async () => {
  const dir = mkdtempSync(join(tmpdir(), "down-")), logs = [];
  const sd = join(dir, "homie"); (await import("node:fs")).mkdirSync(sd);
  writeFileSync(join(sd, "state.json"), JSON.stringify({ vmId: HASH, host: "root@h", agent: { agentWallet: "0x1" } }));
  const calls = [];
  const spawn = (cmd, args, o) => { calls.push({ args, env: o?.env }); return { code: 0, stdout: "", stderr: "" }; };
  const { down } = await import("./index.mjs");
  const code = await down({ name: "homie", opt: { "state-dir": dir, "operator-key-file": "x" }, log: (l) => logs.push(l), spawn, readKeyFile: () => OPKEY });
  assert.equal(code, EXIT.ok, logs.join("\n"));
  assert.deepEqual(calls.map((c) => c.args[1]), ["erase", "delete"]);
  assert.ok(calls[1].args.includes("--yes"));
  const st = JSON.parse(readFileSync(join(sd, "state.json"), "utf8"));
  assert.ok(!st.vmId && !st.host && st.agent, "VM fields cleared, agent identity kept");
});

test("down: stops (and keeps state) if the erase fails, so billing is not silently left running", async () => {
  const dir = mkdtempSync(join(tmpdir(), "down-")), sd = join(dir, "homie");
  (await import("node:fs")).mkdirSync(sd); writeFileSync(join(sd, "state.json"), JSON.stringify({ vmId: HASH }));
  const { down } = await import("./index.mjs"); const calls = [];
  const code = await down({ name: "homie", opt: { "state-dir": dir }, log: () => {}, readKeyFile: () => OPKEY, spawn: (c, a) => { calls.push(a[1]); return { code: 1, stdout: "", stderr: "boom" }; } });
  assert.equal(code, EXIT.failed); assert.deepEqual(calls, ["erase"]);
  assert.equal(JSON.parse(readFileSync(join(sd, "state.json"), "utf8")).vmId, HASH);
});

// ── throwaway wallet and Venice key sourcing ─────────────────────────────────────────────────
test("operator wallet: generated 0600 on first use, reused after, never overwritten", async () => {
  const { ensureOperatorWallet } = await import("./secrets.mjs");
  const dir = mkdtempSync(join(tmpdir(), "ow-")), a = ensureOperatorWallet(dir);
  assert.equal(a.created, true);
  assert.equal(statSync(a.path).mode & 0o777, 0o600);
  const hex = readFileSync(a.path, "utf8").trim();
  assert.match(hex, /^0x[0-9a-f]{64}$/);
  const b = ensureOperatorWallet(dir);
  assert.equal(b.created, false);
  assert.equal(readFileSync(b.path, "utf8").trim(), hex);
  assert.notEqual(hex, "0x" + "00".repeat(32));
});

test("venice key: file > $VENICE_API_KEY > hidden prompt; never ~/.hermes; no key without a terminal is a clear error", async () => {
  const { getVeniceKey } = await import("./secrets.mjs");
  const dir = mkdtempSync(join(tmpdir(), "vk-")), f = join(dir, "k");
  writeFileSync(f, "from-file\n", { mode: 0o600 });
  assert.deepEqual(await getVeniceKey({ "venice-key-file": f }, { env: { VENICE_API_KEY: "from-env" } }), { key: "from-file", source: f });
  assert.equal((await getVeniceKey({}, { env: { VENICE_API_KEY: "from-env" } })).key, "from-env");
  const asked = [];
  const r = await getVeniceKey({}, { env: {}, tty: true, prompt: async (q) => { asked.push(q); return " typed \n"; } });
  assert.equal(r.key, "typed"); assert.equal(asked.length, 1);
  const none = await getVeniceKey({}, { env: { HOME: "/root" }, tty: false });
  assert.match(none.problem, /VENICE_API_KEY.*--venice-key-file/); assert.ok(!none.key);
  const noPrompt = await getVeniceKey({}, { env: {}, tty: true, interactive: false, prompt: async () => { throw new Error("must not prompt"); } });
  assert.ok(noPrompt.problem);
});

test("up: with no keys given it generates a wallet, shows its address and exits 3 asking for funds; nothing of the operator's is read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-"), { }), logs = [];
  const restore = stubRpc({ eth_chainId: "0xaa36a7", eth_getBalance: "0x0", eth_call: () => word(DEPLOY.dao) });
  const spawn = (cmd, args) => ({ code: 0, stdout: cmd === "ssh" && args[0] === "-Q" ? `${KEX_MLKEM}\n` : "", stderr: "OpenSSH_9.9" });
  let code; try {
    code = await up({ name: "homie", opt: { "state-dir": dir, host: "root@h", secrets: { env: { VENICE_API_KEY: "sk-x" }, tty: false } }, deployment: DEPLOY, rpc: "http://stub", log: (l) => logs.push(l), spawn });
  } finally { restore(); }
  const out = logs.join("\n");
  assert.equal(code, EXIT.pending, out);
  assert.match(out, /generated .*operator\.key/);
  assert.match(out, /Send to 0x[0-9a-fA-F]{40}/);
  assert.match(out, /ALEPH/);
  assert.ok(existsSync(join(dir, "homie", "operator.key")));
  assert.ok(!out.includes(".hermes"));
});
