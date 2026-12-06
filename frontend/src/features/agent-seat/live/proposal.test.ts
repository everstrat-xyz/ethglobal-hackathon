import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { encodeFunctionData, keccak256, stringToHex } from "viem";
import {
  deployment,
  governanceActionAbi,
  multisigAbi,
  originalDeployment,
} from "./contracts";
import {
  describeAction,
  executionWindow,
  type ProposalRef,
  proposalKey,
  proposalTitle,
} from "./proposal";

const id =
  30905139183249796857413333891069061582484687693934512971072425374702025751770n;
const ref: ProposalRef = {
  id,
  kind: "multisig",
  deployment,
  address: deployment.multisig,
  metadata: stringToHex('{"title":"P1 repair human pipeline"}'),
  transactionHash:
    "0x7d9c55b9c16b9b4f08231087116096761a9d63d3a56b17406a0f363d1b4e1afc",
};

test("the browser addresses match both Sepolia deployment manifests", () => {
  for (const [filename, source] of [
    ["sepolia.json", deployment],
    ["sepolia-original.json", originalDeployment],
  ] as const) {
    const manifest = JSON.parse(
      readFileSync(
        new URL(`../../../../../deployments/${filename}`, import.meta.url),
        "utf8",
      ),
    );
    for (const [field, value] of Object.entries(source))
      assert.equal(value, manifest[field], `${filename}: ${field}`);
  }
});

test("proposal IDs retain all 256 bits in keys and approval calldata", () => {
  assert.equal(
    proposalKey(ref),
    `${deployment.multisig.toLowerCase()}:${id.toString()}`,
  );
  assert.equal(
    encodeFunctionData({
      abi: multisigAbi,
      functionName: "approve",
      args: [id, true],
    }),
    `0x747442d3${id.toString(16).padStart(64, "0")}${"1".padStart(64, "0")}`,
  );
});

test("reads JSON and plain-text titles and falls back for off-chain metadata", () => {
  assert.equal(proposalTitle(ref), "P1 repair human pipeline");
  assert.equal(
    proposalTitle({
      ...ref,
      metadata: stringToHex("P1: replace the agent seat"),
    }),
    "P1: replace the agent seat",
  );
  assert.equal(
    proposalTitle({ ...ref, metadata: stringToHex("ipfs://metadata") }),
    "Direct multisig",
  );
});

test("decodes DAO grants and scopes the ERC-8004 window to the deployed registry", () => {
  const grant = {
    to: deployment.dao,
    value: 0n,
    data: encodeFunctionData({
      abi: governanceActionAbi,
      functionName: "grant",
      args: [
        deployment.multisig,
        deployment.humanSpp,
        keccak256(stringToHex("CREATE_PROPOSAL_PERMISSION")),
      ],
    }),
  };
  assert.equal(
    describeAction(grant),
    "Grant CREATE_PROPOSAL to humanSpp on multisig",
  );
  const bind = {
    to: deployment.identityRegistry,
    value: 0n,
    data: encodeFunctionData({
      abi: governanceActionAbi,
      functionName: "setAgentWallet",
      args: [11998n, deployment.dao, 10_000n, "0x"],
    }),
  };
  assert.deepEqual(executionWindow([grant, bind]), {
    start: 9_700n,
    end: 10_000n,
  });
  assert.equal(executionWindow([{ ...bind, to: deployment.dao }]), undefined);
});
