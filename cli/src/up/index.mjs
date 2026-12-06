// `everfleet up <name> [--arm]`: bring an agent from a funded wallet to an attested, DAO-bound seat.
// Dry-run (default) runs preflight and read-only probes and prints what --arm would do. State lives in
// <state-dir>/<name>.json (public data only: host, fingerprints, public keys, proposal ids).
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { client } from "../chain.mjs";
import { sshArgs, spawn as realSpawn } from "./ssh.mjs";
import { steps, Pending, ethToWei, fmtEth } from "./steps.mjs";

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export const EXIT = { ok: 0, failed: 1, usage: 2, pending: 3 };

/** @returns {Promise<number>} exit code */
export async function up({ name, opt, deployment, rpc, log = console.log, spawn = realSpawn, keydLib, verify }) {
  if (!name || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) { log("usage: everfleet up <name> [--arm] --operator-key-file F --venice-key-file F [--host user@host]"); return EXIT.usage; }
  const arm = !!opt.arm && !opt["dry-run"];
  const dir = resolve(opt["state-dir"] ?? ".everfleet", name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const statePath = join(dir, "state.json");
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const save = () => { writeFileSync(`${statePath}.tmp`, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 }); renameSync(`${statePath}.tmp`, statePath); };

  const ctx = {
    name, opt, d: deployment, rpc, c: client(rpc), state, dir, spawn, log, arm,
    floatWei: ethToWei(opt.float ?? "0.01"),
    ssh: { kex: opt.kex ?? "mlkem768x25519-sha256", identity: join(dir, "id_ed25519"), knownHosts: join(dir, "known_hosts"), port: opt.port },
    fetch: opt.fetch, secrets: opt.secrets,
    sleep: opt.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    keydLib: async () => (keydLib ??= await import("../../vm/keyd.mjs")),
  };
  ctx.spawnArgsForShell = () => sshArgs(ctx.ssh).map(shq).join(" ");

  log(`everfleet up ${name}: ${arm ? "ARMED (will write to chain and the VM)" : "dry-run (reads only; pass --arm to execute)"}`);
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
  if (failed?.pending) { log("waiting on humans; rerun the same command when the proposal has executed."); return EXIT.pending; }
  if (failed || preflightFailed) return EXIT.failed;
  if (needFunds) return EXIT.pending;
  if (arm && verify) { log(""); return await verify(state.agent); }
  return EXIT.ok;
}

/**
 * `everfleet down <name>`: stop the money. Erases the VM's data on the CRN and forgets the INSTANCE message
 * (which ends billing). Wallet keys die with the VM's tmpfs; the DAO-side identity is not touched.
 */
export async function down({ name, opt, log = console.log, spawn = realSpawn, readKeyFile }) {
  const dir = resolve(opt["state-dir"] ?? ".everfleet", name ?? "");
  const statePath = join(dir, "state.json");
  if (!name || !existsSync(statePath)) { log(`everfleet down: no state for "${name}" in ${dir}`); return EXIT.usage; }
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  if (!state.vmId) { log("everfleet down: this agent has no Aleph instance in state (it used --host); nothing to delete"); return EXIT.ok; }
  const key = readKeyFile(opt["operator-key-file"] ?? join(dir, "operator.key"));
  const env = { ...process.env, ALEPH_PRIVATE_KEY: "0x" + Buffer.from(key).toString("hex") };
  log(`everfleet down ${name}: instance ${state.vmId}`);
  for (const args of [["instance", "erase", state.vmId], ["instance", "delete", state.vmId, "--yes", "--reason", "everfleet down"]]) {
    const r = spawn("aleph", args, { env, timeout: 300000 });
    log(`  aleph ${args.slice(0, 2).join(" ")}: ${r.code === 0 ? "ok" : `FAILED (${(r.stderr || r.stdout).trim().slice(0, 200)})`}`);
    if (r.code !== 0) return EXIT.failed;
  }
  delete state.vmId; delete state.host;
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  log("  billing stopped; local keys for this VM are gone with it");
  return EXIT.ok;
}

export { fmtEth };
