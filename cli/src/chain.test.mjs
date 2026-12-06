import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, namehash, dnsEncode, erc7930, encodeDynamic, decodeBytesAt, decodeString } from "./chain.mjs";

// Expected values are `cast keccak` / `cast namehash` outputs.
test("keccak256", () => {
  assert.equal(keccak256(""), "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  assert.equal(keccak256("CREATE_PROPOSAL_PERMISSION"), "0x8c433a4cd6b51969eca37f974940894297b9fcf4b282a213fea5cd8f85289c90");
  assert.equal(keccak256("a".repeat(136)), keccak256(Buffer.from("a".repeat(136)))); // exactly one rate block
});

test("namehash and DNS encoding", () => {
  assert.equal(namehash("homie.everstrat-agents.eth"), "0xf5a81661ae2daff31b18bb947781a1ac93756759571151df90c08ee45f0be9f3");
  assert.equal(dnsEncode("homie.everstrat-agents.eth"), "0x05686f6d6965106576657273747261742d6167656e74730365746800");
});

test("ERC-7930 address for the Sepolia 8004 registry", () => {
  assert.equal(erc7930(11155111, "0x8004A818BFB912233c491871b3d84c89A494BD9e"), "0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e");
});

test("dynamic encode/decode round trip", () => {
  const enc = encodeDynamic("resolve(bytes,bytes)", "0x0102", "hello");
  assert.equal(decodeBytesAt(enc.slice(10), 0), "0x0102");
  assert.equal(Buffer.from(decodeBytesAt(enc.slice(10), 1).slice(2), "hex").toString(), "hello");
  const str = "0x" + "20".padStart(64, "0") + "05".padStart(64, "0") + Buffer.from("hello").toString("hex").padEnd(64, "0");
  assert.equal(decodeString(str), "hello");
});
