// The `everfleet up` pipeline. Every step is idempotent: `done()` reads the truth (chain, VM or state file)
// and a finished step is skipped, so `up` can be re-run after any failure or after humans approve a proposal.
//
//   preflight → vm → tee label → ssh (PQ KEX) → bootstrap → keygen → venice key
//     → identity check → fund → governance proposal → on-chain PQ attestation → verify
//
// A step returns nothing on success, or throws. `pending(msg)` stops the run cleanly (exit 3) when the next
// move belongs to humans (the DAO proposal), not to this tool.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { keccak256, encodeStatic, selector, decodeAddress, decodeUint, decodeWord, sameAddr, strip, word } from "../chain.mjs";
import { KEX_MLKEM, pickKex, remote, ok } from "./ssh.mjs";

import { ensureOperatorWallet, getVeniceKey, veniceKeyWorks, keyPathFor } from "./secrets.mjs";
export class Pending extends Error {}
export const pending = (msg) => { throw new Pending(msg); };

const HERE = import.meta.dirname;
const VM_DIR = resolve(HERE, "../../vm");
const GOVERNANCE = resolve(HERE, "../../ops/governance.sh");
const SKILL_DIR = resolve(HERE, "../../../skill");
export const ARM_CHECK_DIGEST = keccak256("everfleet arm-check v1");

const ethToWei = (s) => BigInt(Math.round(Number(s) * 1e9)) * 10n ** 9n;
const fmtEth = (wei) => (Number(wei) / 1e18).toFixed(4);

/** Foundry key file (`.data[0].private_key`) or a bare 0x hex file. Returns Uint8Array. */
export function readKey(path) {
  const raw = readFileSync(path, "utf8").trim();
  const hex = raw.startsWith("{") ? JSON.parse(raw).data[0].private_key : raw;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) throw new Error(`${path}: not a 32-byte hex private key`);
  return Uint8Array.from(Buffer.from(hex.slice(2), "hex"));
}

function keyFileProblem(path, what) {
  if (!path) return `${what} not given`;
  if (!existsSync(path)) return `${what} ${path} does not exist`;
  const st = statSync(path);
  if (st.size === 0) return `${what} ${path} is empty`;
  if (st.mode & 0o077) return `${what} ${path} is readable by group/other (chmod 600)`;
  return null;
}

const rd = (ctx, to, sig, ...a) => ctx.c.call(to, encodeStatic(sig, ...a));
const balanceOf = async (ctx, a) => BigInt(await ctx.c.rpc("eth_getBalance", [a, "latest"]));
const IPV6 = /\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){2,6}(?::[0-9a-f]{1,4}){1,5}\b/i;
/** Child env for `aleph`: the operator key reaches it through the environment, never argv. */
export const alephEnv = (ctx) => ({ ...process.env, ALEPH_PRIVATE_KEY: "0x" + Buffer.from(ctx.operatorKey).toString("hex") });
const hasVm = (ctx) => !!ctx.state.host;
const target = (ctx) => ctx.state.host;
const R = (ctx, cmd, o) => remote(ctx, target(ctx), cmd, o);

/** keccak of the on-chain seat's published pk vs what the VM generated: the arm condition. */
async function seatBound(ctx) {
  const seat = ctx.d.agentSeat;
  const agentId = decodeUint(await rd(ctx, seat, "agentId()"));
  const pkHash = decodeWord(await rd(ctx, seat, "pqPkHash()"));
  const wallet = decodeAddress(await rd(ctx, ctx.d.identityRegistry, "getAgentWallet(uint256)", BigInt(ctx.d.agentId)));
  const a = ctx.state.agent;
  return !!a && agentId === BigInt(ctx.d.agentId) && pkHash === a.pqPkHash.toLowerCase() && sameAddr(wallet, a.agentWallet);
}

export const steps = [
  {
    id: "preflight", title: "preflight: chain, funded operator wallet, PQ-capable ssh, Venice key file", always: true,
    async run(ctx) {
      const { opt, d } = ctx, fails = [];
      const check = (name, pass, detail) => { ctx.log(`    ${pass ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); if (!pass) fails.push(name); };

      const chainId = Number(BigInt(await ctx.c.rpc("eth_chainId", [])));
      check("rpc chain id", chainId === d.chainId, `${chainId}, deployment says ${d.chainId}`);

      // The operator wallet is throwaway and per-agent unless the caller explicitly points at their own key.
      let wallet = { path: keyPathFor(opt, ctx.dir), created: false };
      if (!opt["operator-key-file"]) { try { wallet = ensureOperatorWallet(ctx.dir); } catch (e) { check("operator wallet", false, e.message); } }
      const keyProblem = keyFileProblem(wallet.path, "operator key");
      check("operator wallet", !keyProblem, keyProblem ?? `${opt["operator-key-file"] ? "supplied" : wallet.created ? "generated" : "reusing generated"} ${wallet.path}`);
      let short = null;
      if (!keyProblem) {
        ctx.operatorKeyPath = wallet.path;
        ctx.operatorKey = readKey(wallet.path);
        const { addressOf } = await ctx.keydLib();
        ctx.operator = addressOf(ctx.operatorKey);
        const bal = await balanceOf(ctx, ctx.operator);
        ctx.need = ctx.floatWei + ethToWei("0.005");
        if (bal < ctx.need) short = { have: bal, need: ctx.need };
        ctx.log(`    ${short ? "WAIT" : "ok  "} operator funded — ${ctx.operator} holds ${fmtEth(bal)} ETH, needs ≥ ${fmtEth(ctx.need)} (gas float ${fmtEth(ctx.floatWei)} + fees)`);
      }

      const q = ctx.spawn("ssh", ["-Q", "kex"]);
      const kex = pickKex(q.stdout, { kex: opt.kex, allowSntrup: !!opt["allow-sntrup"] });
      check("ssh hybrid KEX", !!kex, kex ? `${kex} (client ${ctx.spawn("ssh", ["-V"]).stderr.trim().split(",")[0]})`
        : `client lacks ${opt.kex ?? KEX_MLKEM}; needs OpenSSH ≥ 9.9, or pass --allow-sntrup to accept sntrup761x25519 (hybrid, not ML-KEM)`);
      if (kex) ctx.ssh.kex = kex;

      const vk = await getVeniceKey(opt, { interactive: ctx.arm && !ctx.veniceKey, ...(ctx.secrets ?? {}) });
      if (vk.key) {
        ctx.veniceKey = vk.key;
        if (ctx.arm) { const w = await veniceKeyWorks(vk.key, ctx.fetch); check("venice key", w.ok, w.ok ? `accepted (from ${vk.source})` : w.why); }
        else check("venice key", true, `available from ${vk.source}; not tested in a dry-run`);
      } else if (ctx.arm || vk.explicit) check("venice key", false, vk.problem);
      else ctx.log(`    note venice key — ${vk.problem} (you will be prompted on --arm in a terminal)`);

      const aleph = ctx.spawn("which", ["aleph"]).code === 0;
      check("vm source", !!opt.host || hasVm(ctx) || aleph, opt.host ? `existing VM ${opt.host} (--host)` : hasVm(ctx) ? `VM ${target(ctx)} from state` : aleph ? "aleph CLI found" : "no --host and no aleph CLI: nothing can create a VM");

      const owner = decodeAddress(await rd(ctx, d.identityRegistry, "ownerOf(uint256)", BigInt(d.agentId)));
      check("8004 identity owned by DAO", sameAddr(owner, d.dao), `agentId ${d.agentId} owner ${owner}`);
      if (fails.length) throw new Error(`preflight failed: ${fails.join("; ")}`);
      if (short) pending(`fund the throwaway operator wallet, then rerun the same command.
        Send to ${ctx.operator}:
          • ${fmtEth(short.need - short.have)} Sepolia ETH or more (gas and the agent wallet's float; any Sepolia faucet)
          • ALEPH tokens or credits on Ethereum, for the VM (price it first: \`aleph instance price --size ${opt.size ?? "1vcpu-2gb"}\`). Not checkable from here.
        Key: ${ctx.operatorKeyPath} (keep it until you have run \`everfleet down ${ctx.name}\` and recovered leftovers)`);
    },
  },
  {
    id: "vm", title: "agent VM (Aleph instance, or --host for an existing one)",
    async done(ctx) { return hasVm(ctx) ? `host ${target(ctx)}` : false; },
    async run(ctx) {
      mkdirSync(ctx.dir, { recursive: true, mode: 0o700 });
      if (!existsSync(ctx.ssh.identity)) ok(ctx.spawn("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `everfleet-${ctx.name}`, "-f", ctx.ssh.identity]), "ssh-keygen");
      const pub = `${ctx.ssh.identity}.pub`;
      if (ctx.opt.host) { ctx.state.host = ctx.opt.host; ctx.log(`    using existing VM ${ctx.state.host}; authorize ${pub} on it if you have not`); return; }
      const aleph = (args, o = {}) => ctx.spawn("aleph", args, { env: alephEnv(ctx), timeout: 300000, ...o });

      if (!ctx.state.vmId) {
        const price = aleph(["instance", "price", "--size", ctx.opt.size ?? "1vcpu-2gb"]);
        if (price.code === 0) ctx.log(`    price: ${price.stdout.trim().split("\n").join(" | ").slice(0, 300)}`);
        // This is where money is committed: the instance bills until `everfleet down` (or `aleph instance delete`).
        const made = ok(aleph(["instance", "create", ctx.name, "--image", ctx.opt.image ?? "ubuntu26", "--size", ctx.opt.size ?? "1vcpu-2gb",
          "--ssh-pubkey-file", pub, "--chain", "ETH", "--json"]), "aleph instance create");
        const id = `${made.stdout}\n${made.stderr}`.match(/\b[0-9a-f]{64}\b/i)?.[0];
        if (!id) throw new Error(`aleph created an instance but printed no item hash: ${made.stdout.slice(-300)}`);
        ctx.state.vmId = id.toLowerCase();
        ctx.log(`    instance ${ctx.state.vmId} created (billing until \`everfleet down ${ctx.name}\`)`);
      }
      const started = aleph(["instance", "start", ctx.state.vmId, "--json"]);
      if (started.code !== 0) ctx.log(`    start: ${(started.stderr || started.stdout).trim().slice(0, 200)} (may already be allocated)`);
      // The CRN needs a while to boot the VM and report its IPv6.
      for (let i = 0; i < (ctx.opt["vm-wait"] ?? 60); i++) {
        const shown = aleph(["instance", "show", ctx.state.vmId, "--verbose", "--json"]);
        const ip = shown.stdout.match(IPV6)?.[0];
        if (ip) { ctx.state.host = `root@${ip}`; ctx.log(`    VM address ${ip}`); return; }
        await ctx.sleep(10000);
      }
      throw new Error(`instance ${ctx.state.vmId} has no IPv6 yet; rerun \`everfleet up ${ctx.name}\` to keep waiting`);
    },
  },
  {
    id: "tee", title: "TEE attestation (labelled: none)",
    async done(ctx) { return ctx.state.tee ? `tee: ${ctx.state.tee.kind}` : false; },
    async run(ctx) {
      if (ctx.opt.tee && ctx.opt.tee !== "none") throw new Error(`--tee ${ctx.opt.tee}: SEV/SNP report verification is not implemented`);
      ctx.state.tee = { kind: "none", note: "no confidential VM: host operator can read the VM's memory, keys and Venice key" };
    },
  },
  {
    id: "ssh", title: "ssh over the pinned hybrid KEX, host key pinned", always: true, needsVm: true,
    async run(ctx) {
      const host = target(ctx).split("@").pop().replace(/^\[|\]$/g, "");
      const want = ctx.opt["host-key-fingerprint"] ?? ctx.state.hostKeyFingerprint;
      if (!existsSync(ctx.ssh.knownHosts)) {
        const scan = ok(ctx.spawn("ssh-keyscan", ["-T", "15", "-t", "ed25519", ...(ctx.ssh.port ? ["-p", String(ctx.ssh.port)] : []), host]), "ssh-keyscan");
        if (!scan.stdout.trim()) throw new Error(`no ed25519 host key from ${host}`);
        writeFileSync(ctx.ssh.knownHosts, scan.stdout, { mode: 0o600 });
      }
      const fp = ok(ctx.spawn("ssh-keygen", ["-lf", ctx.ssh.knownHosts]), "ssh-keygen -lf").stdout.trim().split(/\s+/)[1];
      if (want && fp !== want) throw new Error(`host key ${fp} != pinned ${want}`);
      if (!want) ctx.log(`    host key first seen: ${fp} (trust-on-first-use: no attestation binds it; compare with the VM console)`);
      ctx.state.hostKeyFingerprint = fp;
      const r = ok(R(ctx, "true"), "ssh probe");
      ctx.state.kex = r.kex;
      ctx.log(`    negotiated ${r.kex}`);
    },
  },
  {
    id: "bootstrap", title: "bootstrap VM: pinned Node, keyd, Hermes (pinned commit) with the Everhomie persona and skill", needsVm: true,
    async done(ctx) { return R(ctx, "test -x /usr/local/bin/keyd && test -x /usr/local/bin/hermes-run && test -x \"$(command -v hermes)\"").code === 0 ? "keyd + hermes present" : false; },
    async run(ctx) {
      const tar = ok(ctx.spawn("sh", ["-c", `tar -czf - -C '${VM_DIR}' keyd.mjs package.json package-lock.json hermes -C '${SKILL_DIR}/skills' dao-liquidity-planner -C '${SKILL_DIR}/examples' dao.sepolia.json | base64 -w0`]), "tar keyd");
      ok(R(ctx, "mkdir -p /opt/keyd && base64 -d | tar -xzf - -C /opt/keyd", { input: tar.stdout }), "unpack keyd");
      const r = ok(R(ctx, "bash -s", { input: readFileSync(join(VM_DIR, "bootstrap.sh"), "utf8"), timeout: 900000 }), "bootstrap.sh");
      r.stdout.trim().split("\n").slice(-4).forEach((l) => ctx.log(`    vm: ${l}`));
    },
  },
  {
    id: "keygen", title: "keyd init: agent wallet + ML-DSA-44 key generated in the VM", always: true, needsVm: true,
    async run(ctx) {
      const a = JSON.parse(ok(R(ctx, "KEYD_DIR=/run/keyd keyd init"), "keyd init").stdout);
      if (!/^0x[0-9a-fA-F]{40}$/.test(a.agentWallet) || !/^0x[0-9a-f]{64}$/.test(a.pqPkHash)) throw new Error("keyd init returned malformed output");
      if (keccak256(a.pqPk) !== a.pqPkHash) throw new Error("keyd pqPkHash != keccak(pqPk)");
      if ((a.pqPk.length - 2) / 2 !== 1312) throw new Error("ML-DSA-44 public key must be 1312 bytes");
      ctx.state.agent = a;
      ctx.log(`    agentWallet ${a.agentWallet}  pqPkHash ${a.pqPkHash}`);
    },
  },
  {
    id: "venice", title: "Venice key → /run/keyd/venice (tmpfs) over the PQ session", needsVm: true,
    async done(ctx) { return R(ctx, "test -s /run/keyd/venice").code === 0 ? "key present on VM" : false; },
    async run(ctx) {
      const key = ctx.veniceKey;
      if (!key) throw new Error("no Venice key in memory (preflight did not obtain one)");
      // stdin only; the key never appears in argv, the state file or a log.
      ok(R(ctx, "umask 077 && cat > /run/keyd/venice", { input: key }), "push venice key");
      const probe = ok(R(ctx, "curl -s -o /dev/null -w '%{http_code}' -H \"Authorization: Bearer $(cat /run/keyd/venice)\" https://api.venice.ai/api/v1/models"), "venice probe");
      if (probe.stdout.trim() !== "200") throw new Error(`Venice rejected the key (HTTP ${probe.stdout.trim()})`);
    },
  },
  {
    id: "agent", title: "Hermes answers on the VM through Venice and sees the skill", needsVm: true, always: true,
    async run(ctx) {
      const r = ok(R(ctx, "hermes-run chat -q 'Reply with exactly the word READY and nothing else.' --oneshot -Q -t skills", { timeout: 300000 }), "hermes smoke test");
      if (!/\bREADY\b/.test(r.stdout)) throw new Error(`Hermes did not answer READY: ${r.stdout.slice(-300)}`);
      ok(R(ctx, "test -f /opt/hermes-home/skills/dao-liquidity-planner/SKILL.md && test -f /opt/hermes-home/skills/dao-liquidity-planner/dao.json"), "skill installed");
      ctx.log("    hermes: READY via Venice; dao-liquidity-planner installed");
    },
  },
  {
    id: "identity", title: "ERC-8004 identity is owned by the DAO", always: true, readOnly: true,
    async run(ctx) {
      const owner = decodeAddress(await rd(ctx, ctx.d.identityRegistry, "ownerOf(uint256)", BigInt(ctx.d.agentId)));
      if (!sameAddr(owner, ctx.d.dao)) throw new Error(`agentId ${ctx.d.agentId} is owned by ${owner}, not the DAO. Registering a new identity is not automated (see cli/ops/ens.sh for the ENS side)`);
      ctx.log(`    agentId ${ctx.d.agentId} owner = DAO; ENS name ${ctx.d.ensName}; its key records are rewritten by the governance proposal below`);
    },
  },
  {
    id: "fund", title: "gas float to the agent wallet", needsAgent: true,
    async done(ctx) { const b = await balanceOf(ctx, ctx.state.agent.agentWallet); return b >= ctx.floatWei ? `${fmtEth(b)} ETH` : false; },
    async run(ctx) {
      const { sendWith } = await ctx.keydLib();
      const to = ctx.state.agent.agentWallet;
      const res = await sendWith(ctx.operatorKey, to, "0x", ctx.rpc, ctx.floatWei - (await balanceOf(ctx, to)));
      if (res.status !== "success") throw new Error(`funding tx ${res.hash} ${res.status}`);
      ctx.log(`    funded ${to} ${fmtEth(ctx.floatWei)} ETH, tx ${res.hash}`);
    },
  },
  {
    id: "governance", title: "envelope grant proposal (humanSPP): wallet, seat, keys, ENS records", needsAgent: true,
    async done(ctx) { return (await seatBound(ctx)) ? "seat is bound to the VM's keys" : false; },
    async run(ctx) {
      if (ctx.state.proposal) return pending(`proposal ${JSON.stringify(ctx.state.proposal)} was created: 2 of 3 guardians approve the Multisig sub-proposal (cli/ops/governance.sh approve-sub), then advance after the timelock. Rerun \`everfleet up\` after it executes.`);
      const a = ctx.state.agent;
      if (!ctx.opt["guardian-key-file"]) return pending(`creating the grant proposal needs a guardian (a Multisig member); the throwaway operator ${ctx.operator} is not one. Rerun with --guardian-key-file <a guardian's key file>, or have a guardian run cli/ops/governance.sh identity with NEW_SEAT=${ctx.d.agentSeat} AGENT_ADDRESS=${a.agentWallet} AGENT_PQ_PK=<state.json agent.pqPk> AGENT_CONSENT_CMD=${join(ctx.dir, "consent.sh")} (the consent script is written on the first run).`);
      const consent = join(ctx.dir, "consent.sh");
      // The wallet's EIP-712 consent is signed inside the VM; only the typed-data file crosses the wire.
      writeFileSync(consent, `#!/usr/bin/env bash\nexec ssh ${ctx.spawnArgsForShell()} ${JSON.stringify(target(ctx))} 'KEYD_DIR=/run/keyd keyd consent /dev/stdin' < "$1"\n`, { mode: 0o700 });
      chmodSync(consent, 0o700);
      const env = { ...process.env, RPC: ctx.rpc, NEW_SEAT: ctx.d.agentSeat, AGENT_ADDRESS: a.agentWallet, AGENT_PQ_PK: a.pqPk, AGENT_CONSENT_CMD: consent, DEPLOYER_KEY_FILE: ctx.opt["guardian-key-file"], ENS_NAME: ctx.d.ensName };
      const r = ctx.spawn("bash", [GOVERNANCE, "identity"], { env, timeout: 300000 });
      ctx.log(r.stdout.trim().split("\n").map((l) => `    gov: ${l}`).join("\n"));
      ok(r, "governance.sh identity");
      const h1 = r.stdout.match(/H1 humanSPP id (\d+)/)?.[1], sub = r.stdout.match(/H1 multisig sub-proposal id (\d+)/)?.[1];
      if (!h1) throw new Error("governance.sh did not report a proposal id");
      ctx.state.proposal = { humanSppId: h1, multisigSubId: sub };
      pending(`proposal created (humanSPP ${h1}, Multisig sub-proposal ${sub}). The wallet signature is only valid in the last 5 min before its deadline, so execute inside that window (see "execute window" above).`);
    },
  },
  {
    id: "relay", title: "GuardianRelay: agent wallet may self-pause (guardian tx)", needsAgent: true,
    async done(ctx) {
      const cur = decodeAddress(await ctx.c.call(ctx.d.guardianRelay, selector("agentWallet()")));
      return sameAddr(cur, ctx.state.agent.agentWallet) ? `relay.agentWallet = ${cur}` : false;
    },
    async run(ctx) {
      const data = encodeStatic("setAgentWallet(address)", ctx.state.agent.agentWallet);
      // Only a guardian passes the relay's condition (the DAO cannot call it), so a guardian key is needed.
      if (!ctx.opt["guardian-key-file"]) return pending(`a guardian must call GuardianRelay(${ctx.d.guardianRelay}).setAgentWallet(${ctx.state.agent.agentWallet}); or rerun with --guardian-key-file`);
      const gKey = readKey(ctx.opt["guardian-key-file"]);
      const { sendWith, addressOf } = await ctx.keydLib();
      try { await ctx.c.call(ctx.d.guardianRelay, data, addressOf(gKey)); }
      catch (e) { return pending(`${addressOf(gKey)} is not a guardian (${e.message})`); }
      const res = await sendWith(gKey, ctx.d.guardianRelay, data, ctx.rpc);
      if (res.status !== "success") throw new Error(`setAgentWallet tx ${res.hash} ${res.status}`);
      ctx.log(`    relay.setAgentWallet tx ${res.hash}`);
    },
  },
  {
    id: "attest", title: "first attestPQ from the VM: the arm condition", needsAgent: true,
    async done(ctx) {
      const logs = await ctx.c.logs({ address: ctx.d.agentSeat, fromBlock: "0x" + (ctx.d.agentSeatDeployedBlock ?? 0).toString(16), toBlock: "latest",
        topics: [keccak256("PQAttested(address,bytes32,bytes32)"), "0x" + strip(ctx.state.agent.agentWallet).toLowerCase().padStart(64, "0")] });
      return logs.length ? `${logs.length} PQAttested log(s)` : false;
    },
    async run(ctx) {
      if (!(await seatBound(ctx))) return pending("AgentSeat is not yet bound to the VM's keys: the governance proposal has not executed");
      if (decodeUint(await rd(ctx, ctx.d.guardianRelay, "paused()")) === 1n) throw new Error("GuardianRelay is paused");
      const a = ctx.state.agent;
      const sig = JSON.parse(ok(R(ctx, `KEYD_DIR=/run/keyd keyd pq-sign ${ARM_CHECK_DIGEST}`), "keyd pq-sign").stdout);
      const msg = Buffer.from(strip(sig.pkSigMsg), "hex");
      const chainNow = parseInt((await ctx.c.rpc("eth_getBlockByNumber", ["latest", false])).timestamp, 16); // chain time, not wall clock
      const deadline = chainNow + 600;
      const data = selector("attestPQ(bytes32,bytes,uint64)") + strip(ARM_CHECK_DIGEST) + word(96) + word(deadline) + word(msg.length)
        + msg.toString("hex").padEnd(Math.ceil(msg.length / 32) * 64, "0");
      const sim = decodeUint(await ctx.c.call(ctx.d.agentSeat, data, a.agentWallet));
      if (sim !== 1n) throw new Error("attestPQ would return false: the on-chain verifier rejects the VM's signature");
      const res = JSON.parse(ok(R(ctx, `KEYD_DIR=/run/keyd keyd send ${ctx.d.agentSeat} ${data} ${ctx.rpc}`, { timeout: 300000 }), "keyd send").stdout);
      if (res.status !== "success") throw new Error(`attestPQ tx ${res.hash} ${res.status}`);
      ctx.log(`    attestPQ tx ${res.hash}, gas ${res.gasUsed}`);
    },
  },
];

export { ethToWei, fmtEth };
