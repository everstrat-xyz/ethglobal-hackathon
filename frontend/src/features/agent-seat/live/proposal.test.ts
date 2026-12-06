import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decodeFunctionData,
  encodeFunctionData,
  keccak256,
  stringToHex,
  zeroAddress,
} from "viem";
import {
  deployment,
  governanceActionAbi,
  multisigAbi,
  originalDeployment,
  redeployedDeployment,
} from "./contracts";
import { parseGuardianEnsName } from "./guardian-ens";
import {
  describeAction,
  executionWindow,
  guardianProposalRequest,
  type ProposalRef,
  parseGuardianAddress,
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
    ["sepolia.json", redeployedDeployment],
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

test("validates and checksums a proposed guardian wallet", () => {
  const address = "0xe9BEf44a516A70cA83857927A1021D976F52dc4a";
  assert.equal(parseGuardianAddress(` ${address.toLowerCase()} `), address);
  assert.equal(parseGuardianAddress("homie.eth"), undefined);
  assert.equal(parseGuardianAddress("0x1234"), undefined);
  assert.equal(parseGuardianAddress(zeroAddress), undefined);
});

test("normalizes ENS names without treating wallet addresses or URLs as names", () => {
  assert.equal(parseGuardianEnsName(" Vitalik.ETH "), "vitalik.eth");
  assert.equal(
    parseGuardianEnsName("homie.everstrat-agents.eth"),
    "homie.everstrat-agents.eth",
  );
  assert.equal(parseGuardianEnsName("https://vitalik.eth"), undefined);
  assert.equal(parseGuardianEnsName("broken..eth"), undefined);
  assert.equal(
    parseGuardianEnsName("0x1111111111111111111111111111111111111111"),
    undefined,
  );
});

test("guardian proposal adds exactly one address through the original multisig", () => {
  const candidate = "0x1111111111111111111111111111111111111111";
  const timestamp = 1_796_000_000n;
  const request = guardianProposalRequest(candidate, timestamp);
  assert.equal(request.to, originalDeployment.multisig);
  const proposal = decodeFunctionData({ abi: multisigAbi, data: request.data });
  assert.equal(proposal.functionName, "createProposal");
  const [metadata, actions, failures, approve, execute, start, end] =
    proposal.args;
  assert.equal(
    proposalTitle({ ...ref, metadata }),
    "Add guardian 0x111111…1111",
  );
  assert.deepEqual(
    [failures, approve, execute, start, end],
    [0n, true, false, 0n, timestamp + 259_200n],
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].to, originalDeployment.multisig);
  assert.equal(actions[0].value, 0n);
  assert.deepEqual(
    decodeFunctionData({ abi: governanceActionAbi, data: actions[0].data }),
    { functionName: "addAddresses", args: [[candidate]] },
  );
  assert.equal(describeAction(actions[0]), `Add guardian ${candidate}`);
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
