// SSH to the agent VM with a post-quantum hybrid key exchange, fail-closed.
//
// The session offers exactly one KexAlgorithms entry, so OpenSSH aborts rather than downgrade, and the
// negotiated algorithm is read back from `ssh -v` and compared. Secrets (the Venice key) travel on
// stdin only, never in argv, and only through a session that passed this check.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";

export const KEX_MLKEM = "mlkem768x25519-sha256"; // ML-KEM-768 + X25519, OpenSSH >= 9.9
export const KEX_SNTRUP = "sntrup761x25519-sha512@openssh.com"; // hybrid, but NTRU Prime, not ML-KEM

/** Default process runner. Injected in tests. `input` goes to stdin. */
export function spawn(cmd, args, { input = "", timeout = 120000, env } = {}) {
  const r = spawnSync(cmd, args, { input, encoding: "utf8", timeout, maxBuffer: 64 << 20, ...(env ? { env } : {}) });
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error?.message };
}

/** Pick the KEX to require. ML-KEM unless the operator explicitly accepts sntrup; null if the client has neither. */
export function pickKex(supported, { kex, allowSntrup } = {}) {
  const have = new Set(supported.split("\n").map((l) => l.trim()).filter(Boolean));
  if (kex) return have.has(kex) ? kex : null;
  if (have.has(KEX_MLKEM)) return KEX_MLKEM;
  if (allowSntrup && have.has(KEX_SNTRUP)) return KEX_SNTRUP;
  return null;
}

export function negotiatedKex(verboseStderr) {
  return verboseStderr.match(/kex: algorithm: (\S+)/)?.[1] ?? null;
}

/** ssh argv for one session. `-v` is needed to read the negotiated KEX back. */
export function sshArgs({ kex, identity, knownHosts, port }, { verbose = true } = {}) {
  return [
    ...(verbose ? ["-v"] : []), "-o", `KexAlgorithms=${kex}`,
    "-o", "BatchMode=yes", "-o", "ConnectTimeout=15",
    "-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile=${knownHosts}`, "-o", "GlobalKnownHostsFile=/dev/null",
    "-o", "IdentitiesOnly=yes", "-i", identity,
    ...(port ? ["-p", String(port)] : []),
  ];
}

export function openHermesChat(host, ssh, spawn = spawnSync) {
  const result = spawn("ssh", ["-t", ...sshArgs(ssh, { verbose: false }), "--", host, "hermes-run chat -t skills"], {
    stdio: "inherit",
  });
  if (result.error) throw new Error(`could not start Hermes chat (${result.error.message})`);
  return result.status ?? (result.signal === "SIGINT" ? 130 : 1);
}

/** Drop OpenSSH debug1: lines so callers see only the remote command's stderr. */
const quiet = (stderr) => stderr.split("\n").filter((l) => !/^debug\d:|^OpenSSH_|^Authenticated to|^Transferred:|^Bytes per second/.test(l)).join("\n").trim();

/**
 * Run `command` on the VM. Throws if the session did not negotiate `ctx.kex`.
 * @returns {{code:number, stdout:string, stderr:string, kex:string}}
 */
export function remote(ctx, host, command, { input = "", timeout } = {}) {
  const r = ctx.spawn("ssh", [...sshArgs(ctx.ssh), host, command], { input, timeout });
  const got = negotiatedKex(r.stderr);
  // A refused/failed connection has no KEX line; anything that did connect must have used the pinned one.
  if (got && got !== ctx.ssh.kex) throw new Error(`ssh negotiated ${got}, required ${ctx.ssh.kex}: aborting`);
  if (!got && r.code === 0) throw new Error("ssh succeeded but no KEX line in -v output: cannot prove the key exchange, aborting");
  return { code: r.code, stdout: r.stdout, stderr: quiet(r.stderr), kex: got };
}

export function ok(res, what) {
  if (res.code !== 0) throw new Error(`${what} failed (exit ${res.code}): ${res.stderr.slice(-400)}`);
  return res;
}

const networkFailure = /connection refused|no route to host|network is unreachable|operation timed out|connection timed out|could not resolve hostname/i;

export function hostFingerprint(ctx, knownHosts) {
  const fingerprint = ok(ctx.spawn("ssh-keygen", ["-lf", knownHosts]), "ssh-keygen -lf").stdout.trim().split(/\s+/)[1];
  if (!fingerprint?.startsWith("SHA256:")) throw new Error("could not read SSH host key fingerprint");
  return fingerprint;
}

/** Return a retryable transport error, or verify and pin the endpoint's host key. */
export function probeSsh(ctx, { host, port }, expected, useSavedHost) {
  const saved = ctx.ssh.knownHosts;
  const knownHosts = useSavedHost && existsSync(saved) ? saved : `${saved}.${randomUUID()}.tmp`;
  try {
    if (knownHosts !== saved) {
      const address = host.split("@").at(-1).replace(/^\[|\]$/g, "");
      const scan = ctx.spawn("ssh-keyscan", ["-T", "8", "-t", "ed25519", ...(port ? ["-p", String(port)] : []), address], { timeout: 12000 });
      if (scan.code !== 0 || !scan.stdout.trim()) {
        return { unreachable: (scan.stderr || scan.error || "no ed25519 host key returned").trim() };
      }
      writeFileSync(knownHosts, scan.stdout, { mode: 0o600, flag: "wx" });
    }
    const fingerprint = hostFingerprint(ctx, knownHosts);
    if (expected && fingerprint !== expected) throw new Error(`host key ${fingerprint} differs from pinned ${expected}`);
    const probe = remote({ ...ctx, ssh: { ...ctx.ssh, knownHosts, port } }, host, "true");
    if (probe.code !== 0 && !probe.kex && networkFailure.test(probe.stderr)) return { unreachable: probe.stderr };
    ok(probe, "ssh probe");
    if (knownHosts !== saved) renameSync(knownHosts, saved);
    return { fingerprint, kex: probe.kex };
  } finally {
    if (knownHosts !== saved) rmSync(knownHosts, { force: true });
  }
}
