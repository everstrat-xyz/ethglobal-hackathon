// `everfleet up`: bring a new agent identity to an attested, DAO-bound seat.
// Dry-run runs preflight and read-only probes and prints what --arm would do. State lives in
// <state-dir>/<name>/state.json (public data only: host, fingerprints, public keys, proposal ids).
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { client, sameAddr } from "../chain.mjs";
import { KEX_MLKEM, sshArgs, spawn as realSpawn } from "./ssh.mjs";
import { steps, Pending, ethToWei, fmtEth, alephSign } from "./steps.mjs";
import { DEFAULT_ENS_RPC } from "./ens.mjs";
import { readKey } from "./secrets.mjs";

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export const EXIT = { ok: 0, failed: 1, usage: 2, pending: 3 };
export const validName = (name) => typeof name === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(name);

const profileSsh = (dir, opt, state) => ({
  kex: state.kex ?? opt.kex ?? KEX_MLKEM,
  identity: join(dir, "id_ed25519"),
  knownHosts: join(dir, "known_hosts"),
  port: opt.port ?? state.sshPort,
});

export function readProfile(dir) {
  const path = join(dir, "state.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

async function withLock(dir, run) {
  const lock = join(dir, "run.lock");
  try { writeFileSync(lock, `${process.pid}\n`, { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(`an everfleet run holds ${lock}; remove the lock only after confirming its PID has exited`);
  }
  const release = () => unlinkSync(lock);
  const onInterrupt = () => { release(); process.exit(130); };
  const onTerminate = () => { release(); process.exit(143); };
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);
  try { return await run(); }
  finally {
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onTerminate);
    release();
  }
}

/** @returns {Promise<number>} exit code */
export async function up(options) {
  const { name, opt, openChat, log = console.log } = options;
  if (!validName(name)) {
    log("usage: everfleet up <name> [--ens name.eth] [--arm] [--host user@host]");
    return EXIT.usage;
  }
  const arm = !!opt.arm && !opt["dry-run"];
  const dir = resolve(opt["state-dir"] ?? ".everfleet", name);
  if (!arm) return runUp(options, dir, arm);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const code = await withLock(dir, () => runUp(options, dir, arm));
  if (code !== EXIT.ok || !openChat) return code;
  const state = readProfile(dir);
  log(`\nOpening Hermes chat for ${name}. Use /exit to return to your shell.`);
  return openChat(state.host, profileSsh(dir, opt, state));
}

async function runUp({ name, opt, deployment, legacyDao, rpc, log = console.log, spawn = realSpawn, keydLib, verify }, dir, arm) {
  const statePath = join(dir, "state.json");
  const state = readProfile(dir);
  if (state.deployment && !isDeepStrictEqual(state.deployment, deployment)) {
    throw new Error(`profile is bound to DAO ${state.deployment.dao} (chain ${state.deployment.chainId}, seat ${state.deployment.agentSeat}); use its saved configuration or a new profile`);
  }
  if (!state.deployment && (state.agent || state.proposal) && legacyDao && !sameAddr(legacyDao, deployment.dao)) {
    throw new Error(`this profile already has an agent or proposal from the original DAO ${legacyDao}; use a new profile for ${deployment.dao}`);
  }
  const save = () => {
    if (!arm) return;
    writeFileSync(`${statePath}.tmp`, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
    renameSync(`${statePath}.tmp`, statePath);
  };

  const ctx = {
    name, opt, d: deployment, rpc, c: client(rpc), state, statePath, dir, spawn, log, arm,
    floatWei: ethToWei(opt.float ?? "0.01"),
    ssh: profileSsh(dir, opt, state),
    fetch: opt.fetch, costsFetch: opt.costsFetch, ask: opt.ask, save, interactive: opt.interactive ?? !!process.stdin.isTTY,
    ensRpc: opt["ens-rpc"] ?? process.env.ENS_RPC ?? DEFAULT_ENS_RPC,
    sleep: opt.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    keydLib: async () => (keydLib ??= await import("../../vm/keyd.mjs")),
  };
  ctx.shellQuote = shq;
  ctx.spawnArgsForShell = () => sshArgs(ctx.ssh).map(shq).join(" ");

  log(`everfleet up ${name}: ${arm ? "ARMED (may register ENS, provision Aleph and configure the VM)" : "dry-run (reads only; pass --arm to execute)"}`);
  log(`  deployment: ${deployment.ensName}, DAO ${deployment.dao}, chain ${deployment.chainId}`);
  let failed = null, preflightFailed = false;
  const results = [];
  let needFunds = false;
  for (const [i, step] of steps.entries()) {
    const label = `${String(i + 1).padStart(2)} ${step.id.padEnd(10)}`;
    try {
      const blocked = (step.needsVm && (!state.host || !existsSync(ctx.ssh.knownHosts))) || (step.needsAgent && !state.agent);
      if (step.id === "preflight") {
        log(`${label} ${step.title}`);
        await step.run(ctx);
        results.push([step.id, "ok"]);
        continue;
      }
      if (failed) { results.push([step.id, "not run"]); continue; }
      const done = !step.always && !blocked ? await step.done?.(ctx) : false;
      if (done) { log(`${label} done: ${done}`); results.push([step.id, "done"]); continue; }
      if (step.readOnly && !blocked) { log(`${label} ${step.title}`); await step.run(ctx); results.push([step.id, "ok"]); continue; }
      if (!arm) {
        log(`${label} would run: ${step.title}${blocked ? " (needs an earlier step first)" : ""}`);
        results.push([step.id, "planned"]);
        continue;
      }
      log(`${label} ${step.title}`);
      await step.run(ctx);
      save();
      results.push([step.id, "ok"]);
    } catch (e) {
      save();
      if (e instanceof Pending) {
        log(`${label} PENDING: ${e.message}`); results.push([step.id, "pending"]);
        if (step.id === "preflight" && !arm) needFunds = true; else failed = { pending: true };
        continue;
      }
      log(`${label} FAILED: ${e.message}`);
      results.push([step.id, "failed"]);
      if (step.id === "preflight" && !arm) preflightFailed = true; // dry-run still prints the rest of the plan
      else failed = { error: e };
    }
  }
  save();
  log("");
  log(results.map(([id, r]) => `${id}:${r}`).join("  "));
  if (failed?.pending) return EXIT.pending;
  if (failed || preflightFailed) return EXIT.failed;
  if (needFunds) return EXIT.pending;
  if (arm && verify) { log(""); return await verify(state.agent); }
  return EXIT.ok;
}

/**
 * `everfleet down <name>`: stop the money. Erases the VM's data on the CRN and forgets the INSTANCE message
 * (which ends billing). Wallet keys die with the VM's tmpfs; the DAO-side identity is not touched.
 */
export async function down({ name, opt, log = console.log, spawn = realSpawn, readKeyFile = readKey, keydLib }) {
  const dir = resolve(opt["state-dir"] ?? ".everfleet", name ?? "");
  const statePath = join(dir, "state.json");
  if (!validName(name) || !existsSync(statePath)) { log(`everfleet down: no state for "${name}" in ${dir}`); return EXIT.usage; }
  return withLock(dir, async () => {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    if (!state.vmId) { log("everfleet down: no Aleph instance recorded"); return EXIT.ok; }
    if (!/^[0-9a-f]{64}$/i.test(state.vmId)) throw new Error("state contains an invalid Aleph instance hash");
    const key = readKeyFile(opt["operator-key-file"] ?? join(dir, state.operatorWallet ? "identity.key" : "operator.key"));
    if (state.operatorWallet) {
      const { addressOf } = keydLib ?? await import("../../vm/keyd.mjs");
      if (!sameAddr(addressOf(key), state.operatorWallet)) throw new Error(`the instance belongs to ${state.operatorWallet}; supply its original key file`);
    }
    log(`everfleet down ${name}: instance ${state.vmId}`);
    for (const args of [["instance", "erase", state.vmId], ["instance", "delete", state.vmId, "--yes", "--reason", "everfleet down"]]) {
      const r = alephSign(spawn, key, args);
      log(`  aleph ${args.slice(0, 2).join(" ")}: ${r.code === 0 ? "ok" : `FAILED (${(r.stderr || r.stdout).trim().slice(0, 200)})`}`);
      if (r.code !== 0) return EXIT.failed;
    }
    for (const field of ["vmId", "host", "sshPort", "hostKeyFingerprint", "kex", "tee", "agent", "proposal"]) delete state[field];
    writeFileSync(`${statePath}.tmp`, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
    renameSync(`${statePath}.tmp`, statePath);
    for (const file of ["known_hosts", "consent.sh"]) {
      const path = join(dir, file);
      if (existsSync(path)) unlinkSync(path);
    }
    log("  Aleph billing stopped. The identity wallet and ENS name can be reused.");
    return EXIT.ok;
  });
}

export { fmtEth };
