// Writes contracts/test/fixtures/agentseat-pq.json: the ML-DSA-44 signatures AgentSeatRealPq.t.sol feeds
// to the real eth-act verifier.
//
//   cd "$(mktemp -d)" && npm i @noble/post-quantum@0.7.1
//   node <checkout>/repo/agent-seat/scripts/pq-fixture.ts <digest> <otherDigest>
//
// The digests are the ones the test logs (forge test --mc AgentSeatRealPqTest -vv). noble is loaded
// from ./node_modules in the current directory, so this package keeps nothing to install.
// The key comes from a public seed: it is a test vector and must never be used on any chain.
// Signing is deterministic (extraEntropy false), so the same digests always give the same file.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CTX = "everstrat/agent-proposal/v1";
const NOBLE = join(process.cwd(), "node_modules", "@noble", "post-quantum");
const OUT = join(import.meta.dirname, "..", "contracts", "test", "fixtures", "agentseat-pq.json");

const digests = process.argv.slice(2);
if (digests.length !== 2 || !digests.every((d) => /^0x[0-9a-fA-F]{64}$/.test(d))) {
  console.error("Usage: node pq-fixture.ts <digest 0x..32 bytes> <otherDigest 0x..32 bytes>");
  process.exit(1);
}
if (!existsSync(join(NOBLE, "ml-dsa.js"))) {
  console.error(`No @noble/post-quantum in ${process.cwd()}/node_modules. Run: npm i @noble/post-quantum@0.7.1`);
  process.exit(1);
}

const noble = JSON.parse(readFileSync(join(NOBLE, "package.json"), "utf8")).version;
const { ml_dsa44 } = await import(pathToFileURL(join(NOBLE, "ml-dsa.js")).href);

const hex = (u: Uint8Array) => `0x${Buffer.from(u).toString("hex")}`;
const bytes = (h: string) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));

const seed = new Uint8Array(32).fill(0x5e);
const { secretKey, publicKey } = ml_dsa44.keygen(seed);
const [digest, otherDigest] = digests.map((d) => d.toLowerCase());
const sign = (msg: string, opts = {}) => ml_dsa44.sign(bytes(msg), secretKey, { extraEntropy: false, ...opts });

const sig = sign(digest);
const sigOther = sign(otherDigest);
const sigCtx = sign(digest, { context: new TextEncoder().encode(CTX) });

if (!ml_dsa44.verify(sig, bytes(digest), publicKey) || !ml_dsa44.verify(sigOther, bytes(otherDigest), publicKey)) {
  throw new Error("noble rejected its own signature");
}

const fixture = {
  _note: `Test vector only: public seed, never used on any chain. Written by repo/agent-seat/scripts/pq-fixture.ts with @noble/post-quantum ${noble}; deterministic ML-DSA-44, ctx "" except sigCtx.`,
  noble,
  seed: hex(seed),
  pk: hex(publicKey),
  digest,
  sig: hex(sig),
  otherDigest,
  sigOther: hex(sigOther),
  ctx: CTX,
  sigCtx: hex(sigCtx),
};
writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`wrote ${OUT} (noble ${noble})`);
