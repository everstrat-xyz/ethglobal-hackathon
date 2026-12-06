import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VENICE_KEY_PROBE = "https://api.venice.ai/api/v1/api_keys/rate_limits";

export function readSecretFile(path, label) {
  if (typeof path !== "string" || !path) throw new Error(`${label}: supply a file path`);
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error(`${label} ${path}: file not found`);
  if (stat.mode & 0o077) throw new Error(`${label} ${path}: readable by group or others (chmod 600)`);
  const secret = readFileSync(path, "utf8").trim();
  if (!secret) throw new Error(`${label} ${path}: empty file`);
  return secret;
}

/** Bare 0x hex or the repo's Foundry JSON format. */
export function readKey(path) {
  const raw = readSecretFile(path, "wallet key");
  let hex = raw;
  if (raw.startsWith("{")) {
    try { hex = JSON.parse(raw)?.data?.[0]?.private_key; }
    catch { throw new Error("wallet key file has invalid JSON"); }
  }
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("wallet key file must contain a 32-byte hex private key");
  }
  return Uint8Array.from(Buffer.from(hex.slice(2), "hex"));
}

export function promptVeniceKey(input = process.stdin, output = process.stderr) {
  if (!input.isTTY) throw new Error("supply a Venice API key with --venice-key-file, or run in a terminal to enter it");
  return new Promise((resolve, reject) => {
    let value = "";
    const wasRaw = !!input.isRaw;
    const finish = (error) => {
      input.removeListener("data", onData);
      input.removeListener("end", onEnd);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\n");
      if (error) reject(error);
      else resolve(value.trim());
    };
    const onEnd = () => finish();
    const onData = (chunk) => {
      for (const char of chunk.toString()) {
        if (char === "\r" || char === "\n" || char === "\u0004") return finish();
        if (char === "\u0003") return finish(new Error("Venice key entry cancelled"));
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    input.setRawMode(true);
    output.write("Venice API key (hidden input): ");
    input.once("end", onEnd);
    input.on("data", onData);
    input.resume();
  });
}

export async function prepareVenice(ctx) {
  const supplied = ctx.opt["venice-key-file"];
  const saved = supplied === undefined ? join(ctx.dir, "venice.key") : undefined;
  const path = supplied ?? (existsSync(saved) ? saved : undefined);
  if (!ctx.arm && path === undefined) return "an armed run prompts for the API key once";

  const key = path === undefined ? await (ctx.promptVeniceKey ?? promptVeniceKey)() : readSecretFile(path, "Venice key");
  if (!key || /\s/.test(key)) throw new Error("provide a single Venice API key");
  if (!ctx.arm) return `key available at ${path}`;

  let response;
  try {
    response = await (ctx.fetch ?? fetch)(VENICE_KEY_PROBE, {
      headers: { authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error("could not reach Venice to check the API key");
  }
  if (!response.ok) throw new Error(`Venice key check returned HTTP ${response.status}`);
  const body = await response.json().catch(() => null);
  if (body?.data?.accessPermitted !== true) throw new Error("Venice did not report inference access for this key");
  if (path === undefined) {
    const temporary = `${saved}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, key + "\n", { mode: 0o600, flag: "wx" });
      renameSync(temporary, saved);
    } finally { rmSync(temporary, { force: true }); }
  }
  ctx.veniceKey = key;
  return path === saved && path !== undefined ? "saved key accepted" : "user-supplied key accepted";
}
