// The `everfleet up` pipeline. Every step is idempotent: `done()` reads the truth (chain, VM or state file)
// and a finished step is skipped, so `up` can be re-run after any failure or after humans approve a proposal.
//
//   preflight → vm → tee label → ssh (PQ KEX) → bootstrap → keygen → venice key
//     → identity check → fund → governance proposal → on-chain PQ attestation → verify
//
// A step returns nothing on success, or throws. `pending(msg)` stops the run cleanly (exit 3) when the next
// move belongs to humans (the DAO proposal), not to this tool.
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { checksumAddress, keccak256, encodeStatic, selector, decodeAddress, decodeUint, decodeWord, sameAddr, strip, word } from "../chain.mjs";
import { KEX_MLKEM, pickKex, remote, ok, hostFingerprint, probeSsh } from "./ssh.mjs";

import { readKey, VENICE_KEY_PROBE } from "./secrets.mjs";
import { planEns } from "./ens.mjs";
import { formatEth as fmtEth, prepareProviders } from "./funding.mjs";
import { promptLine } from "./prompts.mjs";
export { readKey } from "./secrets.mjs";
export class Pending extends Error {}
export const pending = (msg) => { throw new Pending(msg); };

const HERE = import.meta.dirname;
const VM_DIR = resolve(HERE, "../../vm");
const GOVERNANCE = resolve(HERE, "../../ops/governance.sh");
const SKILL_DIR = resolve(HERE, "../../../skill");
export const ARM_CHECK_DIGEST = keccak256("everfleet arm-check v1");
const ATTEST_EVENT = keccak256("PQAttested(address,bytes32,bytes32)");
const ATTEST_GAS = 16_000_000n;

const ethToWei = (s) => BigInt(Math.round(Number(s) * 1e9)) * 10n ** 9n;

const rd = (ctx, to, sig, ...a) => ctx.c.call(to, encodeStatic(sig, ...a));
const balanceOf = async (ctx, a) => BigInt(await ctx.c.rpc("eth_getBalance", [a, "latest"]));

async function waitForDaoGas(ctx, address, balance, minimum, wallet) {
  const { chainId } = ctx.d;
  const chain = chainId === 11155111 ? "Ethereum Sepolia" : chainId === 1 ? "Ethereum Mainnet" : "DAO network";
  const network = `${chain} (chain ID ${chainId})`;
  const currency = chainId === 11155111 ? "test ETH" : chainId === 1 ? "ETH" : "native gas tokens";
  const recipient = checksumAddress(address);
  const remaining = () => `${fmtEth(minimum - balance)} ${currency}`;
  if (!ctx.interactive) {
    pending(`Send at least ${remaining()} to ${recipient} on ${network}. Rerun everfleet up after it arrives.`);
  }
  ctx.log(`    Fund the ${wallet} to continue DAO setup.
    Network    ${network}
    Recipient  ${recipient}
    Amount     At least ${remaining()}`);
  if (chainId === 11155111) ctx.log("    Sepolia faucets at https://ethereum.org/developers/docs/networks/#sepolia");
  ctx.log("    Waiting for the transfer. Ctrl+C to exit and resume later.");
  let rpcUnavailable = false;
  while (balance < minimum) {
    await ctx.sleep(5000);
    let updated;
    try { updated = await balanceOf(ctx, address); }
    catch {
      if (!rpcUnavailable) ctx.log("    The DAO RPC is temporarily unavailable. Still waiting for the transfer.");
      rpcUnavailable = true;
      continue;
    }
    rpcUnavailable = false;
    const changed = updated !== balance;
    balance = updated;
    if (changed && balance < minimum) ctx.log(`    Still needed on ${network}  ${remaining()}`);
  }
  ctx.log(`    Received gas on the ${wallet}. Continuing DAO setup.`);
}

async function guardianSigner(ctx) {
  const explicit = ctx.opt["guardian-key-file"];
  const path = explicit ?? ctx.opt["operator-key-file"] ?? join(ctx.dir, "identity.key");
  const key = explicit ? readKey(path) : ctx.operatorKey;
  const { addressOf } = await ctx.keydLib();
  const address = explicit ? addressOf(key) : ctx.operator;
  const member = decodeUint(await rd(ctx, ctx.d.multisig, "isMember(address)", address)) === 1n;
  if (!member) pending(`Wallet ${checksumAddress(address)} is not a guardian of DAO ${ctx.d.dao}. Supply an active guardian with --guardian-key-file.`);
  if (!explicit && !ctx.interactive) pending(`Wallet ${checksumAddress(address)} is a guardian. Use --guardian-key-file ${ctx.shellQuote(path)} to authorize signing in a script.`);
  return { path, key, address, explicit };
}

async function confirmGuardian(ctx, guardian, action, gasReserve) {
  if (!guardian.explicit) {
    const answer = await (ctx.ask ?? promptLine)(`${action} as guardian ${checksumAddress(guardian.address)}? [y/N]: `);
    if (!/^y(?:es)?$/i.test(answer)) pending("Guardian transaction cancelled.");
  }
  const { feeCaps } = await ctx.keydLib();
  const [balance, { maxFeePerGas }] = await Promise.all([
    balanceOf(ctx, guardian.address), feeCaps(ctx.c.rpc),
  ]);
  const estimated = gasReserve * maxFeePerGas;
  if (balance < estimated) {
    await waitForDaoGas(ctx, guardian.address, balance, estimated, "guardian wallet");
  }
}

/** Child env for `aleph`: the operator key reaches it through the environment, never argv. */
export function alephSign(spawn, key, args) {
  const secret = Buffer.from(key).toString("hex");
  const r = spawn("aleph", [...args, "--chain", "eth"], {
    env: { ...process.env, ALEPH_PRIVATE_KEY: "0x" + secret }, timeout: 300000,
  });
  const redact = (s) => s.replace(new RegExp(`(?:0x)?${secret}`, "ig"), "[redacted]");
  return { ...r, stdout: redact(r.stdout), stderr: redact(r.stderr) };
}
const alephRead = (ctx, args) => ctx.spawn("aleph", args, { timeout: 20000 });
const hasVm = (ctx) => !!ctx.state.host;
const target = (ctx) => ctx.state.host;
const R = (ctx, cmd, o) => remote(ctx, target(ctx), cmd, o);

function alephSshEndpoints(info, guestPort = 22) {
  const { ipv6, ipv4 } = info?.networking ?? {};
  const port = Number(info?.mapped_ports?.[guestPort]);
  const endpoints = [];
  if (typeof ipv6 === "string" && isIP(ipv6) === 6) endpoints.push({ host: `root@${ipv6}`, port: guestPort === 22 ? undefined : guestPort });
  if (typeof ipv4 === "string" && isIP(ipv4) === 4 && Number.isInteger(port) && port > 0 && port <= 65535) {
    endpoints.push({ host: `root@${ipv4}`, port });
  }
  return endpoints;
}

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
    id: "preflight", title: "preflight: DAO, ENS identity wallet, provider funding and hybrid SSH", always: true,
    async run(ctx) {
      const { opt, d } = ctx, fails = [];
      const check = (name, pass, detail) => { ctx.log(`    ${pass ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); if (!pass) fails.push(name); };

      const chainId = Number(BigInt(await ctx.c.rpc("eth_chainId", [])));
      check("rpc chain id", chainId === d.chainId, `${chainId}, deployment says ${d.chainId}`);

      const q = ctx.spawn("ssh", ["-Q", "kex"]);
      const kex = pickKex(q.stdout, { kex: opt.kex, allowSntrup: !!opt["allow-sntrup"] });
      check("ssh hybrid KEX", !!kex, kex ? `${kex} (client ${ctx.spawn("ssh", ["-V"]).stderr.trim().split(",")[0]})`
        : `client lacks ${opt.kex ?? KEX_MLKEM}; needs OpenSSH ≥ 9.9, or pass --allow-sntrup to accept sntrup761x25519 (hybrid, not ML-KEM)`);
      if (kex) ctx.ssh.kex = kex;

      const aleph = ctx.spawn("which", ["aleph"]).code === 0;
      check("vm source", !!opt.host || hasVm(ctx) || aleph, opt.host ? `existing VM ${opt.host} (--host)` : hasVm(ctx) ? `VM ${target(ctx)} from state` : aleph ? "aleph CLI found" : "no --host and no aleph CLI: nothing can create a VM");

      const owner = decodeAddress(await rd(ctx, d.identityRegistry, "ownerOf(uint256)", BigInt(d.agentId)));
      check("8004 identity owned by DAO", sameAddr(owner, d.dao), `agentId ${d.agentId} owner ${owner}`);
      const seatDao = decodeAddress(await rd(ctx, d.agentSeat, "dao()"));
      check("AgentSeat belongs to DAO", sameAddr(seatDao, d.dao), `seat ${d.agentSeat}, DAO ${seatDao}`);
      if (fails.length) throw new Error(`preflight failed: ${fails.join(", ")}`);
      const plan = await planEns(ctx);
      const path = opt["operator-key-file"] ?? join(ctx.dir, "identity.key");
      const existing = opt["operator-key-file"] !== undefined || existsSync(path);
      if (ctx.state.operatorWallet && !existing) throw new Error(`supply the existing key for ${ctx.state.operatorWallet} with --operator-key-file`);
      if (!plan.available && !existing) throw new Error(`${plan.name} is unavailable; choose a name you can register`);
      if (ctx.state.vmId && !ctx.state.operatorWallet && !opt["operator-key-file"]) {
        throw new Error("this is a legacy Aleph instance; supply its original --operator-key-file or use a new local agent name");
      }
      if (!existing && !ctx.arm) {
        ctx.log(`    would create the permanent wallet for ${plan.name} at ${path} and register the name`);
        return;
      }
      const { addressOf, newWalletKey } = await ctx.keydLib();
      if (!existing) {
        writeFileSync(path, "0x" + Buffer.from(newWalletKey()).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
      }
      ctx.operatorKey = readKey(path);
      ctx.operator = addressOf(ctx.operatorKey);
      ctx.operatorEns = plan.name;
      if (ctx.state.operatorWallet && !sameAddr(ctx.state.operatorWallet, ctx.operator)) {
        throw new Error(`state belongs to wallet ${ctx.state.operatorWallet}; supply its original key file`);
      }
      if (!plan.available && !sameAddr(plan.owner, ctx.operator)) throw new Error(`${plan.name} is unavailable and is owned by a different wallet`);
      if (ctx.state.vmId && !ctx.state.operatorWallet) {
        const info = JSON.parse(ok(alephRead(ctx, ["instance", "show", ctx.state.vmId, "--json"]), "Aleph ownership check").stdout);
        if (!sameAddr(info.identity?.owner, ctx.operator) || !sameAddr(info.identity?.sender, ctx.operator)) {
          throw new Error(`legacy Aleph instance ${ctx.state.vmId} belongs to a different wallet`);
        }
      }
      ctx.log(`    identity wallet ${ctx.operatorEns} — ${ctx.operator}, key file ${path}`);
      if (ctx.arm) {
        ctx.state.deployment = d;
        ctx.state.operatorWallet = ctx.operator;
        ctx.state.operatorEns = ctx.operatorEns;
        ctx.save();
      }
      const waiting = await prepareProviders(ctx, plan, !opt.host && !hasVm(ctx) && !ctx.state.vmId);
      if (waiting) pending(waiting);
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
      const aleph = (args) => alephSign(ctx.spawn, ctx.operatorKey, args);

      if (!ctx.state.vmId) {
        // This is where money is committed: the instance bills until `everfleet down` (or `aleph instance delete`).
        const made = ok(aleph(["instance", "create", ctx.name, "--image", ctx.opt.image ?? "ubuntu26", "--size", ctx.opt.size ?? "1vcpu-2gb",
          "--ssh-pubkey-file", pub, "--json"]), "aleph instance create");
        const receipt = JSON.parse(made.stdout);
        const id = receipt.item_hash;
        if (typeof id !== "string" || !/^[0-9a-f]{64}$/i.test(id)) throw new Error("Aleph create returned no instance hash; check the wallet's instance list before retrying");
        if (receipt.sender && !sameAddr(receipt.sender, ctx.operator)) throw new Error(`Aleph returned a different signer for instance ${id}`);
        ctx.state.vmId = id.toLowerCase();
        delete ctx.state.alephCreditPayment;
        ctx.save?.();
        ctx.log(`    instance ${ctx.state.vmId} created (billing until \`everfleet down ${ctx.name}\`)`);
      }
      const started = aleph(["instance", "start", ctx.state.vmId, "--json"]);
      if (started.code !== 0) ctx.log(`    start: ${(started.stderr || started.stdout).trim().slice(0, 200)} (may already be allocated)`);
      // The CRN needs a while to boot the VM and report its guest IP.
      for (let i = 0; i < (ctx.opt["vm-wait"] ?? 60); i++) {
        const shown = alephRead(ctx, ["instance", "show", ctx.state.vmId, "--verbose", "--json"]);
        const info = shown.code === 0 ? JSON.parse(shown.stdout) : null;
        const [endpoint] = alephSshEndpoints(info, Number(ctx.opt.port ?? 22));
        if (endpoint) {
          ctx.state.host = endpoint.host;
          ctx.state.sshPort = ctx.ssh.port = endpoint.port;
          ctx.log(`    VM address ${endpoint.host.split("@").at(-1)}${endpoint.port ? ` (SSH port ${endpoint.port})` : ""}`);
          return;
        }
        await ctx.sleep(10000);
      }
      throw new Error(`instance ${ctx.state.vmId} has no SSH endpoint yet. Rerun \`everfleet up ${ctx.name}\` to keep waiting.`);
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
      let endpoint = { host: target(ctx), port: ctx.ssh.port };
      const saved = existsSync(ctx.ssh.knownHosts);
      const want = ctx.opt["host-key-fingerprint"] ?? ctx.state.hostKeyFingerprint
        ?? (saved ? hostFingerprint(ctx, ctx.ssh.knownHosts) : undefined);
      let result = probeSsh(ctx, endpoint, want, true);
      if (result.unreachable && ctx.state.vmId && !ctx.opt.host && ctx.opt.port === undefined) {
        const shown = JSON.parse(ok(
          alephRead(ctx, ["instance", "show", ctx.state.vmId, "--verbose", "--json"]), "Aleph SSH networking",
        ).stdout);
        const alternatives = alephSshEndpoints(shown).filter((other) => other.host !== endpoint.host || other.port !== endpoint.port);
        for (const other of alternatives) {
          ctx.log(`    trying Aleph SSH endpoint ${other.host}${other.port ? ` (port ${other.port})` : ""}`);
          result = probeSsh(ctx, other, want, false);
          if (!result.unreachable) { endpoint = other; break; }
        }
      }
      if (result.unreachable) throw new Error(`SSH endpoint unreachable (${result.unreachable}). Rerun to retry the same VM.`);
      if (!want) ctx.log(`    first SSH host fingerprint ${result.fingerprint} (trust on first use)`);
      ctx.state.host = endpoint.host;
      ctx.state.sshPort = ctx.ssh.port = endpoint.port;
      ctx.state.hostKeyFingerprint = result.fingerprint;
      ctx.state.kex = result.kex;
      ctx.log(`    negotiated ${result.kex}`);
    },
  },
  {
    id: "bootstrap", title: "bootstrap VM: pinned Node, keyd, Hermes (pinned commit) with the Everhomie persona and skill", needsVm: true,
    async done(ctx) {
      const keydHash = createHash("sha256").update(readFileSync(join(VM_DIR, "keyd.mjs"))).digest("hex");
      const r = R(ctx, 'test -x /usr/local/bin/keyd && test -x /usr/local/bin/hermes-run && PATH="$HOME/.local/bin:$PATH" command -v hermes >/dev/null && sha256sum /opt/keyd/keyd.mjs');
      return r.code === 0 && r.stdout.split(/\s/)[0] === keydHash ? "current keyd + Hermes launcher present" : false;
    },
    async run(ctx) {
      const tar = ok(ctx.spawn("bash", ["-o", "pipefail", "-c",
        'tar -czf - -C "$1" keyd.mjs package.json package-lock.json hermes -C "$2/skills" dao-liquidity-planner -C "$2/examples" dao.sepolia.json | base64',
        "bundle", VM_DIR, SKILL_DIR]), "tar keyd");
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
    async done(ctx) {
      return ctx.veniceKey && R(ctx, "cmp -s - /run/keyd/venice", { input: ctx.veniceKey }).code === 0 ? "matching key present on VM" : false;
    },
    async run(ctx) {
      const key = ctx.veniceKey;
      if (!key) throw new Error("no Venice key in memory (preflight did not obtain one)");
      // stdin only; the key never appears in argv, the state file or a log.
      ok(R(ctx, `set -eu
umask 077
tmp=$(mktemp /run/keyd/venice.XXXXXX)
trap 'rm -f "$tmp"' EXIT
cat > "$tmp"
status=$(printf 'Authorization: Bearer %s\\n' "$(cat "$tmp")" | curl -sS --max-time 20 -o /dev/null -w '%{http_code}' --header @- ${VENICE_KEY_PROBE})
[ "$status" = 200 ] || { printf 'Venice returned HTTP %s\\n' "$status" >&2; exit 1; }
mv "$tmp" /run/keyd/venice`, { input: key }), "install Venice key");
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
    async done(ctx) {
      const { feeCaps } = await ctx.keydLib();
      const [balance, { maxFeePerGas }] = await Promise.all([balanceOf(ctx, ctx.state.agent.agentWallet), feeCaps(ctx.c.rpc)]);
      const attestReserve = ATTEST_GAS * maxFeePerGas;
      ctx.fundWei = attestReserve > ctx.floatWei ? attestReserve : ctx.floatWei;
      return balance >= ctx.fundWei ? `VM wallet balance ${fmtEth(balance)}` : false;
    },
    async run(ctx) {
      const { sendWith, addressOf, feeCaps } = await ctx.keydLib();
      const to = ctx.state.agent.agentWallet;
      const balance = await balanceOf(ctx, to);
      if (balance >= ctx.fundWei) return;
      const topUp = ctx.fundWei - balance;
      const path = ctx.opt["dao-gas-sponsor-key-file"] ?? process.env.EVERFLEET_DAO_GAS_SPONSOR_KEY_FILE;
      const key = path ? readKey(path) : ctx.operatorKey;
      const from = path ? addressOf(key) : ctx.operator;
      const { maxFeePerGas } = await feeCaps(ctx.c.rpc);
      if (await balanceOf(ctx, from) < topUp + 21000n * maxFeePerGas) {
        return waitForDaoGas(ctx, to, balance, ctx.fundWei, "VM wallet");
      }
      const res = await sendWith(key, to, "0x", ctx.rpc, topUp, 21000n);
      if (res.status !== "success") throw new Error(`funding tx ${res.hash} ${res.status}`);
      ctx.log(`    funded ${to} ${fmtEth(topUp)} ETH, tx ${res.hash}`);
    },
  },
  {
    id: "governance", title: "envelope grant proposal (humanSPP): wallet, seat, keys, ENS records", needsAgent: true,
    async done(ctx) { return (await seatBound(ctx)) ? "seat is bound to the VM's keys" : false; },
    async run(ctx) {
      const gov = `DEPLOYMENT_FILE=${ctx.shellQuote(ctx.statePath)} bash ${ctx.shellQuote(GOVERNANCE)}`;
      if (ctx.state.proposal) return pending(`proposal ${JSON.stringify(ctx.state.proposal)} was created for DAO ${ctx.d.dao}. Have its guardians approve with ${gov} approve-sub ${ctx.state.proposal.humanSppId}, then advance after the timelock. Rerun \`everfleet up\` after it executes.`);
      const a = ctx.state.agent;
      const consent = join(ctx.dir, "consent.sh");
      // The wallet's EIP-712 consent is signed inside the VM; only the typed-data file crosses the wire.
      writeFileSync(consent, `#!/usr/bin/env bash\nexec ssh ${ctx.spawnArgsForShell()} ${JSON.stringify(target(ctx))} 'KEYD_DIR=/run/keyd keyd consent /dev/stdin' < "$1"\n`, { mode: 0o700 });
      chmodSync(consent, 0o700);
      const guardian = await guardianSigner(ctx);
      await confirmGuardian(ctx, guardian, "Create the H1 proposal", 2_000_000n);
      const env = { ...process.env, RPC: ctx.rpc, DEPLOYMENT_FILE: ctx.statePath, AGENT_ADDRESS: a.agentWallet, AGENT_PQ_PK: a.pqPk, AGENT_CONSENT_CMD: consent, DEPLOYER_KEY_FILE: guardian.path };
      const r = ctx.spawn("bash", [GOVERNANCE, "identity"], { env, timeout: 300000 });
      ctx.log(r.stdout.trim().split("\n").map((l) => `    gov: ${l}`).join("\n"));
      ok(r, "governance.sh identity");
      const h1 = r.stdout.match(/H1 humanSPP id (\d+)/)?.[1], sub = r.stdout.match(/H1 multisig sub-proposal id (\d+)/)?.[1];
      if (!h1) throw new Error("governance.sh did not report a proposal id");
      ctx.state.proposal = { humanSppId: h1, multisigSubId: sub };
      pending(`proposal created (humanSPP ${h1}, Multisig sub-proposal ${sub}). Guardians can run ${gov} approve-sub ${h1}. Then advance and execute during the wallet consent window shown above.`);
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
      const guardian = await guardianSigner(ctx);
      const { sendWith } = await ctx.keydLib();
      await ctx.c.call(ctx.d.guardianRelay, data, guardian.address);
      await confirmGuardian(ctx, guardian, "Set the GuardianRelay wallet", 150_000n);
      const res = await sendWith(guardian.key, ctx.d.guardianRelay, data, ctx.rpc);
      if (res.status !== "success") throw new Error(`setAgentWallet tx ${res.hash} ${res.status}`);
      ctx.log(`    relay.setAgentWallet tx ${res.hash}`);
    },
  },
  {
    id: "attest", title: "first attestPQ from the VM: the arm condition", needsAgent: true,
    async done(ctx) {
      const logs = await ctx.c.logs({ address: ctx.d.agentSeat, fromBlock: "0x" + (ctx.d.agentSeatDeployedBlock ?? 0).toString(16), toBlock: "latest",
        topics: [ATTEST_EVENT, "0x" + strip(ctx.state.agent.agentWallet).toLowerCase().padStart(64, "0")] });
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
      // The verifier runs in a low-level call, so eth_estimateGas can "succeed" after it runs out of gas and returns false.
      const sim = decodeUint(await ctx.c.rpc("eth_call", [{
        from: a.agentWallet, to: ctx.d.agentSeat, data, gas: "0x" + ATTEST_GAS.toString(16),
      }, "latest"]));
      if (sim !== 1n) throw new Error("attestPQ would return false: the on-chain verifier rejects the VM's signature");
      const res = JSON.parse(ok(R(ctx, `KEYD_DIR=/run/keyd keyd send ${ctx.d.agentSeat} ${data} ${ctx.rpc} ${ATTEST_GAS}`, { timeout: 300000 }), "keyd send").stdout);
      if (res.status !== "success") throw new Error(`attestPQ tx ${res.hash} ${res.status}`);
      const receipt = await ctx.c.rpc("eth_getTransactionReceipt", [res.hash]);
      if (!receipt?.logs?.some((entry) => sameAddr(entry.address, ctx.d.agentSeat) && entry.topics[0] === ATTEST_EVENT
        && sameAddr(decodeAddress(entry.topics[1]), a.agentWallet) && entry.topics[2] === ARM_CHECK_DIGEST)) {
        throw new Error(`attestPQ tx ${res.hash} did not emit PQAttested`);
      }
      ctx.log(`    attestPQ tx ${res.hash}, gas ${res.gasUsed}`);
    },
  },
];

export { ethToWei, fmtEth };
