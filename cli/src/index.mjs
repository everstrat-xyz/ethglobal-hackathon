#!/usr/bin/env node
// everfleet: verify / status / up / pause / audit-permissions for an AgentSeat agent.
// Read-only unless a command says otherwise (`up --arm` and `pause --send` write). No dependencies beyond Node ≥ 20 (and `cast` for --send).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  client, DEFAULT_RPC, keccak256, namehash, dnsEncode, erc7930, encodeStatic, encodeDynamic,
  decodeAddress, decodeWord, decodeUint, decodeBytesAt, decodeString, sameAddr, selector, strip,
} from "./chain.mjs";
import { audit } from "./audit.mjs";
import { verify as verifyLinks } from "./verify.mjs";
import { up, down } from "./up/index.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const DEPLOYMENT = resolve(ROOT, "deployments/sepolia.json");
const IDENTITY_DEPLOYMENT = resolve(ROOT, "deployments/sepolia-original.json");
const VERIFIER_HEX = resolve(ROOT, "contracts/src/pq/MlDsa44.hex");

const FLAGS = new Set(["arm", "dry-run", "send", "allow-sntrup"]);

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
  if (cmd === "verify") {
    // The committed deployment lists the agent keys it was deployed with; an agent brought up by `everfleet up`
    // has its own, so they can be overridden.
    const d = { ...loadDeployment(opt.deployment ?? IDENTITY_DEPLOYMENT), ...(opt["agent-wallet"] && { agentWallet: opt["agent-wallet"] }), ...(opt["pq-pk-hash"] && { pqPkHash: opt["pq-pk-hash"] }) };
    code = await verifyLinks(pos[1] ?? d.ensName, d, rpcUrl(opt), VERIFIER_HEX);
  }
  else if (cmd === "status") code = await status(opt);
  else if (cmd === "up") {
    const d = loadDeployment(opt.deployment ?? IDENTITY_DEPLOYMENT);
    const rpc = rpcUrl(opt);
    code = await up({ name: pos[1], opt, deployment: d, rpc, verify: (agent) => verifyLinks(d.ensName, { ...d, agentWallet: agent.agentWallet, pqPkHash: agent.pqPkHash }, rpc, VERIFIER_HEX) });
  }
  else if (cmd === "down") code = await down({ name: pos[1], opt });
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
    console.error("usage: everfleet <verify [name] | status [--host h] | up <name> [--ens name.eth] [--arm] | down <name> | pause --as <guardian> [--send --key-file f] | audit-permissions [--dao 0x…]> [--rpc URL]");
  }
} catch (e) {
  console.error(`everfleet: ${e.message}`);
  code = 1;
}
process.exit(code);
