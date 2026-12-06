// Minimal JSON-RPC + ABI helpers for read-only checks (no dependencies).
import { keccak256 } from "./keccak.mjs";

export const DEFAULT_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

export function client(url) {
  let id = 0;
  async function rpc(method, params) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      });
      const j = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
      if (!j.error) return j.result;
      const transient = /rate|limit|timeout|HTTP 5/i.test(j.error.message ?? "");
      if (!transient || attempt >= 3) {
        const e = new Error(j.error.message);
        e.data = j.error.data;
        throw e;
      }
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return {
    rpc,
    call: (to, data, from) => rpc("eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]),
    code: (a) => rpc("eth_getCode", [a, "latest"]),
    block: async () => parseInt(await rpc("eth_blockNumber", []), 16),
    logs: (q) => rpc("eth_getLogs", [q]),
  };
}

export const strip = (h) => h.replace(/^0x/, "");
export const word = (v) => BigInt(v).toString(16).padStart(64, "0");
export const addrWord = (a) => strip(a).toLowerCase().padStart(64, "0");
export const selector = (sig) => keccak256(sig).slice(0, 10);
export const sameAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function checksumAddress(address) {
  const lower = strip(address).toLowerCase();
  const checksum = strip(keccak256(lower));
  return "0x" + Array.from(lower, (digit, index) => (
    parseInt(checksum[index], 16) >= 8 ? digit.toUpperCase() : digit
  )).join("");
}

/** Encode a call whose arguments are all static words (address/uint/bytes32 given as hex or bigint). */
export function encodeStatic(sig, ...args) {
  return selector(sig) + args.map((a) => (typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) ? addrWord(a) : typeof a === "string" ? strip(a).padStart(64, "0") : word(a))).join("");
}

/** ABI-encode a list of dynamic `bytes`/`string` values (all args dynamic). */
export function encodeDynamic(sig, ...vals) {
  const bufs = vals.map((v) => (typeof v === "string" && v.startsWith("0x") ? Buffer.from(strip(v), "hex") : Buffer.from(v, "utf8")));
  let head = "", tail = "", off = 32 * bufs.length;
  for (const b of bufs) {
    head += word(off);
    const body = b.toString("hex").padEnd(Math.ceil(b.length / 32) * 64, "0");
    tail += word(b.length) + body;
    off += 32 + body.length / 2;
  }
  return selector(sig) + head + tail;
}

export const decodeAddress = (hex, i = 0) => "0x" + strip(hex).slice(64 * i + 24, 64 * i + 64);
export const decodeWord = (hex, i = 0) => "0x" + strip(hex).slice(64 * i, 64 * i + 64);
export const decodeUint = (hex, i = 0) => BigInt(decodeWord(hex, i));
export function decodeBytesAt(hex, i = 0) {
  const h = strip(hex);
  const off = Number(BigInt("0x" + h.slice(64 * i, 64 * i + 64))) * 2;
  const len = Number(BigInt("0x" + h.slice(off, off + 64)));
  return "0x" + h.slice(off + 64, off + 64 + len * 2);
}
export const decodeString = (hex, i = 0) => Buffer.from(strip(decodeBytesAt(hex, i)), "hex").toString("utf8");

export function namehash(name) {
  let node = "0x" + "00".repeat(32);
  if (!name) return node;
  for (const label of name.split(".").reverse()) node = keccak256("0x" + strip(node) + strip(keccak256(label)));
  return node;
}

export function dnsEncode(name) {
  const parts = name.split(".").map((l) => Buffer.from(l, "utf8"));
  return "0x" + Buffer.concat([...parts.flatMap((p) => [Buffer.from([p.length]), p]), Buffer.from([0])]).toString("hex");
}

/** ERC-7930 interoperable address for an EVM contract (ENSIP-25 key component). */
export function erc7930(chainId, address) {
  let ref = BigInt(chainId).toString(16);
  if (ref.length % 2) ref = "0" + ref;
  const refLen = (ref.length / 2).toString(16).padStart(2, "0");
  return "0x0001" + "0000" + refLen + ref + "14" + strip(address).toLowerCase();
}

export { keccak256 };
