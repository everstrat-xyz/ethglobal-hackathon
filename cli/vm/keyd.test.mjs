// keyd against `cast` reference values (private key 0x…01, address 0x7E5F…5Bdf). Needs `npm ci` in this directory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "keyd-"));
process.env.KEYD_DIR = dir;
const K1 = Buffer.from("00".repeat(31) + "01", "hex");
writeFileSync(join(dir, "ecdsa.key"), "0x" + K1.toString("hex"));
writeFileSync(join(dir, "mldsa.seed"), "0x" + "5e".repeat(32));
const k = await import("./keyd.mjs").catch((e) => { console.warn(`skipping keyd tests: ${e.message} (run npm ci in cli/vm)`); return null; });

const typed = (w) => ({
  primaryType: "AgentWalletSet",
  domain: { name: "ERC8004IdentityRegistry", version: "1", chainId: 11155111, verifyingContract: "0x8004A818BFB912233c491871b3d84c89A494BD9e" },
  message: { agentId: 11998, newWallet: w, owner: "0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E", deadline: 1800000000 },
});

test("address derivation matches cast", { skip: !k }, () => {
  assert.equal(k.addressOf(K1).toLowerCase(), "0x7e5f4552091a69125d5dfcb7b8c2659029395bdf");
});

test("EIP-712 AgentWalletSet consent is byte-identical to `cast wallet sign --data`", { skip: !k }, () => {
  assert.equal(k.consent(typed("0x7e5f4552091a69125d5dfcb7b8c2659029395bdf")),
    "0x76298e3855e14c194273795413116d0253cb8bfab7c6d6efc99c2b6138c031ff21e3a4806997b3074b3daccda7e8658a87d8291692588be44c86efb544202d581b");
});

test("consent refuses a wallet that is not K_ae, and any other struct", { skip: !k }, () => {
  assert.throws(() => k.consent(typed("0x000000000000000000000000000000000000dEaD")), /different wallet/);
  assert.throws(() => k.consentDigest({ ...typed("0x7e5f4552091a69125d5dfcb7b8c2659029395bdf"), primaryType: "Permit" }), /only AgentWalletSet/);
});

test("EIP-1559 signing is byte-identical to `cast mktx`", { skip: !k }, () => {
  const raw = k.signTx({ chainId: 11155111n, nonce: 7n, maxPriorityFeePerGas: 1000000000n, maxFeePerGas: 3000000000n, gas: 90000n,
    to: "0x000000000000000000000000000000000000dEaD", value: 12345n, data: "0xdeadbeef" }, K1);
  assert.equal(raw, "0x02f87483aa36a707843b9aca0084b2d05e0083015f9094000000000000000000000000000000000000dead82303984deadbeefc001a0f320a5a9e229b9c44bd702cc27dd57e6909d78936fcb7f5b0be33273c0d45fa5a077194b6518d88464ec8a1f7d0e3b3534bdb01b04e814fc59c4c81bf6b124a25d");
});

test("init is idempotent, pq-sign output has the attestPQ layout and verifies", { skip: !k }, async () => {
  const a = k.init(), b = k.init();
  assert.deepEqual(a, b);
  assert.equal(a.pqPkHash, "0x9e9a6d096aa090af9691a8c7f89c3da27476b3cdb3dbbe70edd10b93a1b8b715");
  const d = "0x" + "ab".repeat(32);
  const { pkSigMsg } = k.pqSign(d);
  assert.equal((pkSigMsg.length - 2) / 2, 1312 + 2420 + 32);
  assert.ok(pkSigMsg.endsWith(d.slice(2)));
  const { ml_dsa44 } = await import("@noble/post-quantum/ml-dsa.js");
  const raw = Buffer.from(pkSigMsg.slice(2), "hex");
  assert.ok(ml_dsa44.verify(raw.subarray(1312, 1312 + 2420), raw.subarray(1312 + 2420), raw.subarray(0, 1312)));
  assert.throws(() => k.pqSign("0x1234"), /32 bytes/);
});

test("pubkeys returns the same public fields as init", { skip: !k }, () => {
  assert.deepEqual(k.publicKeys(), k.init());
});
