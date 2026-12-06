#!/usr/bin/env node
// everfleet: verify / status / up / pause / audit-permissions for an AgentSeat agent.
// Read-only unless a command says otherwise. No dependencies beyond Node ≥ 20 (and `cast` for --send).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  client, DEFAULT_RPC, keccak256, namehash, dnsEncode, erc7930, encodeStatic, encodeDynamic,
  decodeAddress, decodeWord, decodeUint, decodeBytesAt, decodeString, sameAddr, selector, strip,
} from "./chain.mjs";
import { audit } from "./audit.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const DEPLOYMENT = resolve(ROOT, "design/artifacts/deployment.json");
const VERIFIER_HEX = resolve(HERE, "../../contracts/src/pq/MlDsa44.hex");

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      opt[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

const loadDeployment = (p) => JSON.parse(readFileSync(p ?? DEPLOYMENT, "utf8"));
const rpcUrl = (opt) => opt.rpc ?? process.env.SEPOLIA_RPC ?? DEFAULT_RPC;

// ── verify ──────────────────────────────────────────────────────────────────
async function verify(name, opt) {
  const d = loadDeployment(opt.deployment);
  const c = client(rpcUrl(opt));
  const results = [];
  const link = (id, pass, detail) => {
    results.push({ id, pass: !!pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"}  ${id.padEnd(34)} ${detail}`);
  };
  const tryCall = async (to, data) => { try { return await c.call(to, data); } catch (e) { return { error: e.message }; } };
  const node = namehash(name);
  const dns = dnsEncode(name);

  // ENS via the Universal Resolver: resolve(bytes name, bytes data) → (bytes result, address resolver)
  const ur = async (inner) => {
    const r = await tryCall(d.universalResolver, encodeDynamic("resolve(bytes,bytes)", dns, inner));
    if (r.error) return r;
    return { result: decodeBytesAt(r, 0), resolver: decodeAddress(r, 1) };
  };
  const text = async (key) => {
    const r = await ur(encodeTextCall(node, key));
    return r.error ? r : { value: decodeString(r.result, 0), resolver: r.resolver };
  };

  const addr = await ur(encodeStatic("addr(bytes32)", node));
  const ensAddr = addr.error ? null : decodeAddress(addr.result, 0);
  link("ens: name resolves (UR addr)", !addr.error, addr.error ? `Universal Resolver: ${addr.error}` : `${name} → ${ensAddr} (resolver ${addr.resolver})`);
  link("ens: addr == agentWallet", sameAddr(ensAddr, d.agentWallet), `ens ${ensAddr ?? "-"} vs ${d.agentWallet}`);

  const regKey = `agent-registration[${erc7930(d.chainId, d.identityRegistry)}][${d.agentId}]`;
  const reg = await text(regKey);
  link("ens: ENSIP-25 registration record", !reg.error && reg.value === "1", `${regKey} = ${reg.error ? reg.error : JSON.stringify(reg.value)}`);
  for (const [k, want] of [["agent.seat", d.agentSeat], ["agent.envelope", d.envelope]]) {
    const t = await text(k);
    const v = t.error ? null : t.value;
    link(`ens: ${k}`, v && v.toLowerCase() === `eip155:${d.chainId}:${want}`.toLowerCase(), t.error ? t.error : `${JSON.stringify(v)} want eip155:${d.chainId}:${want}`);
  }

  // ERC-8004
  const owner = decodeAddress(await c.call(d.identityRegistry, encodeStatic("ownerOf(uint256)", BigInt(d.agentId))));
  link("8004: ownerOf(agentId) == DAO", sameAddr(owner, d.dao), `agentId ${d.agentId} owner ${owner}`);
  const wallet = decodeAddress(await c.call(d.identityRegistry, encodeStatic("getAgentWallet(uint256)", BigInt(d.agentId))));
  link("8004: getAgentWallet == agentWallet", sameAddr(wallet, d.agentWallet), `${wallet} vs ${d.agentWallet}`);

  // AgentSeat immutables and keys
  const seat = d.agentSeat;
  const rd = async (sig) => c.call(seat, selector(sig));
  const imm = { dao: d.dao, spp: d.agentSpp, identity: d.identityRegistry, envelope: d.envelope, guard: d.guardianRelay, verifier: d.verifier };
  const bad = [];
  for (const [k, want] of Object.entries(imm)) {
    const got = decodeAddress(await rd(`${k}()`));
    if (!sameAddr(got, want)) bad.push(`${k}=${got}≠${want}`);
  }
  link("seat: immutables match deployment", bad.length === 0, bad.length ? bad.join(" ") : `seat ${seat}: dao spp identity envelope guard verifier`);
  const runtime = "0x" + readFileSync(VERIFIER_HEX, "utf8").trim().replace(/^0x/, "");
  const vcode = await c.code(d.verifier);
  link("seat: verifier code == MlDsa44.hex", keccak256(vcode) === keccak256(runtime), `${d.verifier} ${(vcode.length - 2) / 2} bytes`);
  const pqMode = Number(decodeUint(await rd("pqMode()")));
  link("seat: pqMode Enforced (a)", pqMode === 0, `pqMode ${pqMode}`);
  const seatAgentId = decodeUint(await rd("agentId()"));
  const seatPk = decodeWord(await rd("pqPkHash()"));
  const epoch = decodeUint(await rd("keyEpoch()"));
  link("seat: agentId / pqPkHash / epoch", seatAgentId === BigInt(d.agentId) && seatPk === d.pqPkHash.toLowerCase() && epoch >= 1n,
    `agentId ${seatAgentId} pqPkHash ${seatPk} epoch ${epoch}`);
  const seatNode = decodeWord(await rd("ensNode()"));
  link("seat: ensNode == namehash(name)", seatNode === node, `${seatNode} vs ${node}`);
  const cp = keccak256("CREATE_PROPOSAL_PERMISSION");
  const canPropose = decodeUint(await c.call(d.dao, encodeStatic("hasPermission(address,address,bytes32,bytes)", d.agentSpp, seat, cp, 0x80n, 0n))) === 1n;
  link("dao: seat holds CREATE_PROPOSAL on agentSPP", canPropose, `${seat}`);
  const relayWallet = decodeAddress(await c.call(d.guardianRelay, selector("agentWallet()")));
  link("relay: agentWallet (self-pause)", sameAddr(relayWallet, d.agentWallet), relayWallet);

  // ENS PQ key ↔ seat
  const pk = await text("agent.pq.pk");
  let pkHash = null;
  if (!pk.error && pk.value.startsWith("base64:")) pkHash = keccak256(Buffer.from(pk.value.slice(7), "base64"));
  link("ens: keccak(agent.pq.pk) == seat.pqPkHash", pkHash && pkHash === seatPk, pk.error ? pk.error : `${pkHash ?? "no base64 pk"} vs ${seatPk}`);

  // Events
  const from = "0x" + (d.agentSeatDeployedBlock ?? d.daoCreatedBlock).toString(16);
  const keysSet = await c.logs({ address: seat, fromBlock: from, toBlock: "latest", topics: [keccak256("KeysSet(uint256,bytes32,uint64)"), "0x" + BigInt(d.agentId).toString(16).padStart(64, "0")] });
  const matching = keysSet.filter((l) => decodeWord(l.data, 0) === seatPk);
  link("events: KeysSet(agentId, pqPkHash)", matching.length > 0, `${keysSet.length} KeysSet log(s), ${matching.length} for the current key${matching[0] ? `, tx ${matching[0].transactionHash}` : ""}`);
  const attested = await c.logs({ address: seat, fromBlock: from, toBlock: "latest", topics: [keccak256("PQAttested(address,bytes32,bytes32)"), "0x" + strip(d.agentWallet).toLowerCase().padStart(64, "0")] });
  link("events: PQAttested by agentWallet", attested.length > 0, `${attested.length} log(s)${attested[0] ? `, first tx ${attested[0].transactionHash}` : ""}`);

  const paused = decodeUint(await c.call(d.guardianRelay, selector("paused()"))) === 1n;
  console.log(`info  relay.paused = ${paused}`);
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} links PASS`);
  return failed.length ? 1 : 0;
}

function encodeTextCall(node, key) {
  // text(bytes32,string): node (static) + offset + string
  const k = Buffer.from(key, "utf8");
  const body = k.toString("hex").padEnd(Math.ceil(k.length / 32) * 64, "0");
  return selector("text(bytes32,string)") + strip(node) + (64n).toString(16).padStart(64, "0") + BigInt(k.length).toString(16).padStart(64, "0") + body;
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

// ── up ──────────────────────────────────────────────────────────────────────
function up(opt) {
  const creds = process.env.ALEPH_PRIVATE_KEY || process.env.ALEPH_ACCOUNT;
  const cli = sh("which", ["aleph"]).code === 0;
  if (!creds || !cli || opt["dry-run"]) {
    console.log(`everfleet up: dry-run (aleph CLI ${cli ? "found" : "missing"}, Aleph credentials ${creds ? "set" : "missing"})`);
    console.log("Remaining steps (DESIGN §7.3):");
    [
      "1 preflight   chain 11155111, operator balance, ssh -Q kex lists mlkem768x25519-sha256, aleph CLI present",
      "2 aleph       create instance (signed message) with image hash, size, ssh key → vm id, ipv6",
      "3 attest      nonce → report → VCEK chain + measurement (SEV-SNP) or label sev/none",
      "4 ssh         KexAlgorithms=mlkem768x25519-sha256, host key pinned from attestation; bootstrap Hermes + skills + keyd",
      "5 keygen      keyd init on the VM → agent wallet, ML-DSA-44 pk, host key; EIP-712 setAgentWallet consent",
      "6 secrets     Venice key → tmpfs over the PQ-KEX session",
      "7 identity    already done on Sepolia: agentId 11998 owned by the DAO",
      "8 governance  humanSPP batch (scripts/ops/governance.sh identity) → Multisig 2-of-3 → timelock → execute",
      "9 fund        gas float to the agent wallet",
      "10 arm        wait until AgentSeat.agentId == 11998 && pqPkHash == keccak(pk) && !paused",
    ].forEach((s) => console.log("  " + s));
    return 0;
  }
  console.error("everfleet up --arm is not implemented in this build; run without --arm for the step list");
  return 2;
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
  if (cmd === "verify") code = await verify(pos[1] ?? loadDeployment(opt.deployment).ensName, opt);
  else if (cmd === "status") code = await status(opt);
  else if (cmd === "up") code = up(opt);
  else if (cmd === "pause") code = await pause(opt);
  else if (cmd === "audit-permissions") {
    const d = loadDeployment(opt.deployment);
    if (opt.dao && !sameAddr(opt.dao, d.dao)) { console.error(`--dao ${opt.dao} is not the DAO in ${DEPLOYMENT}`); process.exit(2); }
    const out = opt.out ?? resolve(ROOT, "design/artifacts/permissions.json");
    const { body, sha256 } = await audit({ rpc: rpcUrl(opt), deployment: d, out });
    for (const ch of body.checks) console.log(`${ch.pass ? "PASS" : "FAIL"}  ${ch.id}${ch.detail ? "  [" + ch.detail + "]" : ""}`);
    for (const n of body.notes) console.log(`note  ${n}`);
    console.log(`\n${body.grants} grants, last permission change at block ${body.lastPermissionChangeBlock}`);
    console.log(`wrote ${out}\nsha256 ${sha256}`);
    code = body.checks.every((c) => c.pass) ? 0 : 1;
  } else {
    console.error("usage: everfleet <verify [name] | status [--host h] | up [--dry-run] | pause --as <guardian> [--send --key-file f] | audit-permissions [--dao 0x…]> [--rpc URL]");
  }
} catch (e) {
  console.error(`everfleet: ${e.message}`);
  code = 1;
}
process.exit(code);
