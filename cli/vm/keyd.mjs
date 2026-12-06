#!/usr/bin/env node
// keyd: the agent's key daemon, run inside the VM. It owns two private keys and never prints them:
//   K_ae   secp256k1, the agent wallet (signs Ethereum txs and the ERC-8004 setAgentWallet consent)
//   K_apq  ML-DSA-44 (FIPS 204), signs the 32-byte proposal digest for AgentSeat.attestPQ
// Keys live in a 0700 directory on tmpfs (default /run/keyd) and are created once; `init` is idempotent.
//
//   keyd init                       → {"agentWallet","pqAlg","pqPk","pqPkHash"}
//   keyd pubkeys                    → the same public fields, without creating keys (fails if there are none)
//   keyd consent <typed.json>       → 0x… 65-byte signature over the EIP-712 AgentWalletSet message
//   keyd pq-sign <digest>           → {"pkSigMsg": "0x" + pk ‖ sig ‖ digest}  (attestPQ calldata arg)
//   keyd send <to> <data> <rpc> [gas-limit] → signs and broadcasts an EIP-1559 tx with K_ae
//
// Env: KEYD_DIR (default /run/keyd). Run `npm ci` in this directory first.
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

const DIR = process.env.KEYD_DIR ?? "/run/keyd";
const hex = (u) => "0x" + Buffer.from(u).toString("hex");
const bytes = (h) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ""), "hex"));
const cat = (...a) => Buffer.concat(a.map((x) => Buffer.from(x)));
const word = (n) => Buffer.from(BigInt(n).toString(16).padStart(64, "0"), "hex");
const addrWord = (a) => Buffer.from(a.replace(/^0x/, "").toLowerCase().padStart(64, "0"), "hex");

export function addressOf(secretKey) {
  const pub = secp256k1.getPublicKey(secretKey, false).slice(1); // drop 0x04
  return "0x" + Buffer.from(keccak_256(pub).slice(12)).toString("hex");
}

export const newWalletKey = () => secp256k1.utils.randomSecretKey();

function load() {
  const ecPath = join(DIR, "ecdsa.key"), pqPath = join(DIR, "mldsa.seed");
  if (!existsSync(ecPath) || !existsSync(pqPath)) throw new Error(`no keys in ${DIR}: run 'keyd init' first`);
  const ec = bytes(readFileSync(ecPath, "utf8").trim());
  const seed = bytes(readFileSync(pqPath, "utf8").trim());
  return { ec, seed, pq: ml_dsa44.keygen(seed) };
}

/** Public half of the existing keys. Unlike init, never creates a key. */
export function publicKeys() {
  const { ec, pq } = load();
  return { agentWallet: addressOf(ec), pqAlg: "ML-DSA-44", pqPk: hex(pq.publicKey), pqPkHash: hex(keccak_256(pq.publicKey)) };
}

export function init() {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(DIR, 0o700);
  const ecPath = join(DIR, "ecdsa.key"), pqPath = join(DIR, "mldsa.seed");
  if (!existsSync(ecPath)) writeFileSync(ecPath, hex(newWalletKey()) + "\n", { mode: 0o600, flag: "wx" });
  if (!existsSync(pqPath)) writeFileSync(pqPath, hex(randomBytes(32)) + "\n", { mode: 0o600, flag: "wx" });
  return publicKeys();
}

/** EIP-712 digest for the ERC-8004 registry's AgentWalletSet(agentId,newWallet,owner,deadline) message. */
export function consentDigest(typed) {
  const { domain: d, message: m } = typed;
  if (typed.primaryType !== "AgentWalletSet") throw new Error("keyd signs only AgentWalletSet");
  const th = (s) => keccak_256(Buffer.from(s));
  const domainSep = keccak_256(cat(
    th("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
    keccak_256(Buffer.from(d.name)), keccak_256(Buffer.from(d.version)), word(d.chainId), addrWord(d.verifyingContract)));
  const structHash = keccak_256(cat(
    th("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)"),
    word(m.agentId), addrWord(m.newWallet), addrWord(m.owner), word(m.deadline)));
  return keccak_256(cat([0x19, 0x01], domainSep, structHash));
}

export function consent(typed) {
  const { ec } = load();
  if (typed.message.newWallet.toLowerCase() !== addressOf(ec)) throw new Error("consent is for a different wallet than K_ae");
  // 'recovered' puts the recovery id first; Ethereum wants r ‖ s ‖ v with v = 27 + recid.
  const rec = secp256k1.sign(consentDigest(typed), ec, { prehash: false, format: "recovered", lowS: true });
  return hex(cat(rec.slice(1), [27 + rec[0]]));
}

const beBytes = (n) => { const h = BigInt(n).toString(16); return Buffer.from(h.length % 2 ? "0" + h : h, "hex"); };
const rlpLen = (n, off) => (n < 56 ? Buffer.from([off + n]) : cat([off + 55 + beBytes(n).length], beBytes(n)));
export function rlp(x) {
  if (Array.isArray(x)) { const b = cat(...x.map(rlp)); return cat(rlpLen(b.length, 0xc0), b); }
  const b = Buffer.from(x);
  return b.length === 1 && b[0] < 0x80 ? b : cat(rlpLen(b.length, 0x80), b);
}
const qty = (n) => (BigInt(n) === 0n ? Buffer.alloc(0) : beBytes(n));

/** Signs an EIP-1559 transaction; returns the raw 0x02… hex. */
export function signTx(tx, ec) {
  const fields = [qty(tx.chainId), qty(tx.nonce), qty(tx.maxPriorityFeePerGas), qty(tx.maxFeePerGas), qty(tx.gas), bytes(tx.to), qty(tx.value ?? 0), bytes(tx.data ?? "0x"), []];
  const rec = secp256k1.sign(keccak_256(cat([2], rlp(fields))), ec, { prehash: false, format: "recovered", lowS: true });
  const r = rec.slice(1, 33), s = rec.slice(33, 65);
  const trim = (b) => { let i = 0; while (i < b.length && b[i] === 0) i++; return b.slice(i); };
  return hex(cat([2], rlp([...fields, qty(rec[0]), trim(r), trim(s)])));
}

async function rpc(url, method, params) {
  const r = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
}

export const send = (to, data, url, value = 0n, gasLimit) => sendWith(load().ec, to, data, url, value, gasLimit);

export async function feeCaps(request) {
  const [block, priority] = await Promise.all([
    request("eth_getBlockByNumber", ["latest", false]),
    request("eth_maxPriorityFeePerGas", []).catch(() => "0x3b9aca00"),
  ]);
  const maxPriorityFeePerGas = BigInt(priority);
  return { maxPriorityFeePerGas, maxFeePerGas: BigInt(block.baseFeePerGas ?? "0x0") * 2n + maxPriorityFeePerGas };
}

/** Build and locally sign a transaction so a caller can save it before broadcasting. */
export async function buildSignedTransaction(ec, to, data, url, value = 0n, gasLimit) {
  const from = addressOf(ec);
  const [chainId, nonce, fees] = await Promise.all([
    rpc(url, "eth_chainId", []), rpc(url, "eth_getTransactionCount", [from, "pending"]),
    feeCaps((method, params) => rpc(url, method, params)),
  ]);
  if (gasLimit === undefined) {
    const estimate = BigInt(await rpc(url, "eth_estimateGas", [{ from, to, data, value: "0x" + BigInt(value).toString(16) }]));
    gasLimit = estimate + estimate / 5n;
  }
  const tx = {
    chainId: BigInt(chainId), nonce: BigInt(nonce), gas: gasLimit, to, data, value,
    ...fees,
  };
  return signTx(tx, ec);
}

/** Sign with a given secp256k1 key (also used by the operator side of `everfleet up`, in-process: no key on any argv). */
export async function sendWith(ec, to, data, url, value = 0n, gasLimit) {
  const raw = await buildSignedTransaction(ec, to, data, url, value, gasLimit);
  const hash = await rpc(url, "eth_sendRawTransaction", [raw]);
  for (let i = 0; i < 90; i++) {
    const rc = await rpc(url, "eth_getTransactionReceipt", [hash]);
    if (rc) return { hash, status: rc.status === "0x1" ? "success" : "reverted", gasUsed: BigInt(rc.gasUsed).toString() };
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { hash, status: "pending" };
}

export function pqSign(digest) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest)) throw new Error("digest must be 0x + 32 bytes");
  const { pq } = load();
  const msg = bytes(digest);
  const sig = ml_dsa44.sign(msg, pq.secretKey, { extraEntropy: false });
  if (!ml_dsa44.verify(sig, msg, pq.publicKey)) throw new Error("self-verify failed");
  return { pkSigMsg: hex(cat(pq.publicKey, sig, msg)) };
}

// Run as a CLI (also through the /usr/local/bin/keyd symlink), not when imported by everfleet.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === "init") console.log(JSON.stringify(init()));
    else if (cmd === "pubkeys") console.log(JSON.stringify(publicKeys()));
    else if (cmd === "consent") console.log(consent(JSON.parse(readFileSync(arg ?? 0, "utf8"))));
    else if (cmd === "pq-sign") console.log(JSON.stringify(pqSign(arg)));
    else if (cmd === "send") console.log(JSON.stringify(await send(arg, process.argv[4], process.argv[5], 0n, process.argv[6] === undefined ? undefined : BigInt(process.argv[6]))));
    else { console.error("usage: keyd init | pubkeys | consent <typed.json> | pq-sign <digest> | send <to> <data> <rpc> [gas-limit]"); process.exit(2); }
  } catch (e) { console.error(`keyd: ${e.message}`); process.exit(1); }
}
