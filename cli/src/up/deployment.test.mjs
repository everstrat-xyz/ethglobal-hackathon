import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectDeployment } from "./deployment.mjs";
import { up } from "./index.mjs";

const original = JSON.parse(readFileSync(new URL("../../../deployments/sepolia-original.json", import.meta.url)));
const unregistered = JSON.parse(readFileSync(new URL("../../../deployments/sepolia.json", import.meta.url)));
const builtins = [unregistered, original];
const noPrompt = () => { throw new Error("unexpected prompt"); };

test("up prompts for the DAO address and reuses the saved selection", async () => {
  const questions = [];
  const chosen = await selectDeployment({ opt: {}, builtins, ask: async (question) => {
    questions.push(question);
    return ` ${original.dao} `;
  } });
  assert.deepEqual(questions, ["DAO address (0x…): "]);
  assert.equal(chosen.dao, original.dao.toLowerCase());
  assert.deepEqual(await selectDeployment({ opt: {}, saved: chosen, builtins, ask: noPrompt }), chosen);
  await assert.rejects(selectDeployment({ opt: { dao: unregistered.dao }, saved: chosen, builtins, ask: noPrompt }), /profile is bound to DAO/);
});

test("up rejects invalid addresses and deployments without a DAO-owned identity configured", async () => {
  await assert.rejects(selectDeployment({ opt: {}, builtins, ask: async () => "not-an-address" }), /DAO address must be/);
  await assert.rejects(selectDeployment({ opt: { dao: unregistered.dao }, builtins, ask: noPrompt }), /needs a configured ERC-8004 agentId and ENS name/);
});

test("an unknown DAO uses its own manifest and retains only public configuration", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dao-config-"));
  const path = join(dir, "custom.json");
  const dao = "0x" + "11".repeat(20);
  const humanSpp = "0x" + "22".repeat(20);
  writeFileSync(path, JSON.stringify({ ...original, dao, humanSpp, ensName: "agent.another.eth", secret: "ignore-me" }));
  const chosen = await selectDeployment({ opt: { dao }, builtins, ask: async (question) => {
    assert.match(question, /manifest path/);
    return path;
  } });
  assert.equal(chosen.humanSpp, humanSpp);
  assert.equal(chosen.ensName, "agent.another.eth");
  assert.equal(chosen.secret, undefined);
  await assert.rejects(selectDeployment({ opt: { dao: original.dao, deployment: path }, builtins, ask: noPrompt }), /manifest dao .* does not match/);
});

test("an armed run cannot replace the saved governance contracts for the same DAO", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dao-config-"));
  const saved = await selectDeployment({ opt: { dao: original.dao }, builtins, ask: noPrompt });
  mkdirSync(join(dir, "homie"));
  writeFileSync(join(dir, "homie", "state.json"), JSON.stringify({ deployment: saved }));
  const opts = { name: "homie", opt: { arm: true, "state-dir": dir }, rpc: "http://unused" };
  await assert.rejects(up({ ...opts, deployment: { ...saved, humanSpp: "0x" + "33".repeat(20) } }), /profile is bound to DAO/);
});
