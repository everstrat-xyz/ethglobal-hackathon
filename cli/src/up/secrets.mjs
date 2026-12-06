// Where `everfleet up` gets its secrets. It never reads another tool's config (no ~/.hermes, no ~/.aws):
// the operator wallet is generated for this agent, and the Venice key is given by the person running it.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n; // secp256k1 order

/** The throwaway operator wallet for one agent: created on first use, 0600, kept so leftover funds stay recoverable. */
export function ensureOperatorWallet(dir) {
  const path = join(dir, "operator.key");
  if (existsSync(path)) return { path, created: false };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let k;
  do k = randomBytes(32); while (BigInt("0x" + k.toString("hex")) === 0n || BigInt("0x" + k.toString("hex")) >= N);
  writeFileSync(path, "0x" + k.toString("hex") + "\n", { mode: 0o600, flag: "wx" });
  return { path, created: true };
}

/** Reads a line from the terminal without echoing it. */
export function promptHidden(question, { input = process.stdin, output = process.stderr } = {}) {
  return new Promise((resolve) => {
    output.write(question);
    let buf = "";
    input.setRawMode?.(true); input.setEncoding("utf8"); input.resume();
    const done = (v) => { input.removeListener("data", on); input.setRawMode?.(false); input.pause(); output.write("\n"); resolve(v); };
    const on = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n" || c === "\u0004") return done(buf);
        if (c === "\u0003") { input.setRawMode?.(false); output.write("\n"); process.exit(130); }
        buf = c === "\u007f" || c === "\b" ? buf.slice(0, -1) : buf + c;
      }
    };
    input.on("data", on);
  });
}

/**
 * Venice key, in order: --venice-key-file, $VENICE_API_KEY, then a hidden prompt on a terminal.
 * Returns { key, source } or { problem }.
 */
export async function getVeniceKey(opt, { env = process.env, tty = !!process.stdin.isTTY, prompt = promptHidden, interactive = true } = {}) {
  if (opt["venice-key-file"]) {
    const p = opt["venice-key-file"];
    if (!existsSync(p)) return { problem: `--venice-key-file ${p} does not exist`, explicit: true };
    const st = statSync(p);
    if (st.size === 0) return { problem: `--venice-key-file ${p} is empty`, explicit: true };
    if (st.mode & 0o077) return { problem: `--venice-key-file ${p} is readable by group/other (chmod 600)`, explicit: true };
    return { key: readFileSync(p, "utf8").trim(), source: p };
  }
  if (env.VENICE_API_KEY?.trim()) return { key: env.VENICE_API_KEY.trim(), source: "$VENICE_API_KEY" };
  if (tty && interactive) {
    const key = (await prompt("Venice API key (input hidden; create one at https://venice.ai/settings/api): ")).trim();
    return key ? { key, source: "prompt" } : { problem: "no Venice key entered" };
  }
  return { problem: "no Venice key: set VENICE_API_KEY, pass --venice-key-file, or run in a terminal to be prompted" };
}

/** Checks the key against Venice from this machine, before any VM is paid for. */
export async function veniceKeyWorks(key, fetchFn = fetch) {
  try {
    const r = await fetchFn("https://api.venice.ai/api/v1/models", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
    return r.status === 200 ? { ok: true } : { ok: false, why: `Venice answered HTTP ${r.status}` };
  } catch (e) { return { ok: false, why: `could not reach Venice: ${e.message}` }; }
}

export const keyPathFor = (opt, dir) => opt["operator-key-file"] ?? join(dir, "operator.key");
export const dirOf = dirname;
