// Generates the demo agent's ML-DSA-44 keypair (random seed) and its pk hash.
//   node keygen.mjs
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

const seed = randomBytes(32);
const { secretKey, publicKey } = ml_dsa44.keygen(seed);
const hex = (u) => `0x${Buffer.from(u).toString("hex")}`;

// keccak256(pk) — AgentSeat stores exactly this and compares at attest time.
const { keccak_256 } = await import("@noble/hashes/sha3.js");
const pkHash = `0x${Buffer.from(keccak_256(publicKey)).toString("hex")}`;

writeFileSync("ml-dsa.json", JSON.stringify({ seed: hex(seed), pk: hex(publicKey), sk: hex(secretKey), pkHash }, null, 1) + "\n", { mode: 0o600 });
console.log(JSON.stringify({ pkLen: publicKey.length, sigLen: 2420, pkHash }));
