#!/usr/bin/env node
// everfleet: verify / status / up / pause / audit-permissions for an AgentSeat agent.
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  client, DEFAULT_RPC, keccak256, namehash, dnsEncode, erc7930, encodeStatic, encodeDynamic,
  decodeAddress, decodeWord, decodeUint, decodeBytesAt, decodeString, sameAddr, selector, strip,
} from "./chain.mjs";
import { audit } from "./audit.mjs";
import { verify as verifyLinks } from "./verify.mjs";
import { up, down, readProfile, validName } from "./up/index.mjs";
import { selectDeployment } from "./up/deployment.mjs";
import { openHermesChat } from "./up/ssh.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const DEPLOYMENT = resolve(ROOT, "deployments/sepolia.json");
const IDENTITY_DEPLOYMENT = resolve(ROOT, "deployments/sepolia-original.json");
const VERIFIER_HEX = resolve(ROOT, "contracts/src/pq/MlDsa44.hex");
const DEFAULT_PROFILE = "homie";
const USAGE = `Usage: everfleet <command>

  up                         Set up the agent and open its Hermes chat when ready
  up [name] --dry-run        Check ENS availability and show the plan
  up [name] --arm            Apply changes (use --mainnet-max-eth to approve a budget in scripts)
  down <name>                Erase the profile's Aleph VM and stop its billing
  verify [name]              Check the DAO seat and ENS records
  status [--host user@host]  Check hybrid SSH and Venice TLS
  pause --as <guardian>      Simulate a DAO pause (add --send --key-file to submit)
  audit-permissions          Check the DAO's permissions`;

const FLAGS = new Set(["arm", "dry-run", "help", "send", "allow-sntrup"]);

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      opt[k] = !FLAGS.has(k) && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

const loadDeployment = (p) => JSON.parse(readFileSync(p ?? DEPLOYMENT, "utf8"));
const rpcUrl = (opt) => opt.rpc ?? process.env.SEPOLIA_RPC ?? DEFAULT_RPC;

function withAgentState(opt, name, useHomeByDefault = false) {
  if (opt["state-dir"] !== undefined || !name) return opt;
  const local = resolve(".everfleet");
  const home = resolve(homedir(), ".everfleet");
  const hasState = (dir) => ["state.json", "identity.key"].some((file) => existsSync(resolve(dir, name, file)));
  const existing = [local, home].find(hasState);
  return { ...opt, "state-dir": existing ?? (useHomeByDefault ? home : local) };
}

// ── status ──────────────────────────────────────────────────────────────────
function sh(cmd, args, input = "") {
  const r = spawnSync(cmd, args, { input, encoding: "utf8", timeout: 20000 });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? ""), err: r.error?.message };
}

async function status(opt) {
  const host = opt.host ?? process.env.EVERFLEET_HOST;
  const kex = sh("ssh", ["-Q", "kex"]);
  const local = kex.out.split("\n").filter((l) => /mlkem768x25519|sntrup761x25519/.test(l));
  console.log(`ssh client: ${sh("ssh", ["-V"]).out.trim()}; PQ-hybrid KEX available: ${local.join(", ") || "none"}`);
  if (!host) {
    console.log("agent host: none configured (--host user@host or EVERFLEET_HOST); no KEX negotiated");
  } else {
    const want = "mlkem768x25519-sha256";
    const r = sh("ssh", ["-v", "-o", `KexAlgorithms=${want}`, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "StrictHostKeyChecking=yes", host, "true"]);
    const m = r.out.match(/kex: algorithm: (\S+)/);
    const got = m ? m[1] : null;
    console.log(`agent host ${host}: kex ${got ?? "not negotiated"} ${got === want ? "✓" : "✗ (want " + want + ")"}`);
    if (!got) console.log(r.out.split("\n").filter((l) => /no matching|Connection|refused|timed out|Unable/.test(l)).slice(0, 3).join("\n"));
  }
  const tls = sh("openssl", ["s_client", "-groups", "X25519MLKEM768", "-connect", "api.venice.ai:443", "-servername", "api.venice.ai", "-brief"], "");
  const v = sh("openssl", ["version"]).out.trim();
  const line = tls.out.split("\n").find((l) => /Negotiated|group|error|Protocol version/i.test(l)) ?? tls.out.split("\n")[0];
  console.log(`venice TLS probe (${v}, group X25519MLKEM768): ${tls.code === 0 ? "handshake ok" : "failed"} — ${line?.trim()}`);
  console.log("venice TLS: reported only; no PQ claim");
  return 0;
}

// ── pause ───────────────────────────────────────────────────────────────────
async function pause(opt) {
  const d = loadDeployment(opt.deployment);
  const c = client(rpcUrl(opt));
  const as = opt.as;
  if (!as) { console.error("usage: everfleet pause --as <guardian address> [--send --key-file <foundry json key file>]"); return 2; }
  try {
    await c.call(d.guardianRelay, selector("pause()"), as);
    console.log(`eth_call GuardianRelay.pause() from ${as}: OK`);
  } catch (e) {
    console.log(`eth_call GuardianRelay.pause() from ${as}: reverts ${e.data ?? e.message}`);
    return 1;
  }
  if (!opt.send) { console.log(`dry-run. To send: cast send ${d.guardianRelay} 'pause()' --rpc-url $SEPOLIA_RPC --private-key <guardian key>`); return 0; }
  const key = JSON.parse(readFileSync(opt["key-file"], "utf8")).data[0].private_key;
  const r = spawnSync("cast", ["send", d.guardianRelay, "pause()", "--rpc-url", rpcUrl(opt), "--private-key", key, "--json"], { encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stderr); return 1; }
  const j = JSON.parse(r.stdout);
  console.log(`pause tx ${j.transactionHash} status ${j.status}`);
  return j.status === "0x1" ? 0 : 1;
}

// ── main ────────────────────────────────────────────────────────────────────
const { pos, opt } = parseArgs(process.argv.slice(2));
const cmd = pos[0];
let code = 2;
try {
  if (opt.help || pos.includes("-h")) {
    console.log(USAGE);
    code = 0;
  } else if (cmd === "verify") {
    // The committed deployment lists the agent keys it was deployed with; an agent brought up by `everfleet up`
    // has its own, so they can be overridden.
    const d = { ...loadDeployment(opt.deployment ?? IDENTITY_DEPLOYMENT), ...(opt["agent-wallet"] && { agentWallet: opt["agent-wallet"] }), ...(opt["pq-pk-hash"] && { pqPkHash: opt["pq-pk-hash"] }) };
    code = await verifyLinks(pos[1] ?? d.ensName, d, rpcUrl(opt), VERIFIER_HEX);
  }
  else if (cmd === "status") code = await status(opt);
  else if (cmd === "up") {
    const rpc = rpcUrl(opt);
    const name = pos[1] ?? DEFAULT_PROFILE;
    if (!validName(name)) throw new Error("use a profile name with 1–32 lowercase letters, digits or hyphens");
    const options = withAgentState(opt, name, pos[1] === undefined);
    if (pos[1] === undefined && process.stdin.isTTY && !options["dry-run"]) options.arm = true;
    const original = loadDeployment(IDENTITY_DEPLOYMENT);
    const saved = readProfile(resolve(options["state-dir"], name)).deployment;
    const d = await selectDeployment({ opt: options, saved, builtins: [loadDeployment(DEPLOYMENT), original] });
    code = await up({ name, opt: options, deployment: d, legacyDao: original.dao, rpc,
      openChat: process.stdin.isTTY && process.stdout.isTTY ? openHermesChat : undefined,
      verify: (agent) => verifyLinks(d.ensName, { ...d, agentWallet: agent.agentWallet, pqPkHash: agent.pqPkHash }, rpc, VERIFIER_HEX) });
  }
  else if (cmd === "down") code = await down({ name: pos[1], opt: withAgentState(opt, pos[1]) });
  else if (cmd === "pause") code = await pause(opt);
  else if (cmd === "audit-permissions") {
    const d = loadDeployment(opt.deployment);
    if (opt.dao && !sameAddr(opt.dao, d.dao)) { console.error(`--dao ${opt.dao} is not the DAO in ${DEPLOYMENT}`); process.exit(2); }
    const out = opt.out ?? resolve(ROOT, "docs/evidence/permissions.json");
    const { body, sha256 } = await audit({ rpc: rpcUrl(opt), deployment: d, out });
    for (const ch of body.checks) console.log(`${ch.pass ? "PASS" : "FAIL"}  ${ch.id}${ch.detail ? "  [" + ch.detail + "]" : ""}`);
    for (const n of body.notes) console.log(`note  ${n}`);
    console.log(`\n${body.grants} grants, last permission change at block ${body.lastPermissionChangeBlock}`);
    console.log(`wrote ${out}\nsha256 ${sha256}`);
    code = body.checks.every((c) => c.pass) ? 0 : 1;
  } else {
    console.error(USAGE);
  }
} catch (e) {
  console.error(`everfleet: ${e.message}`);
  code = 1;
}
process.exit(code);
