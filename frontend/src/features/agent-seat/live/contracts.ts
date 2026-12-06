import { createPublicClient, http, parseAbi, parseAbiItem } from "viem";
import { sepolia } from "viem/chains";

// Keep this browser bundle limited to the public addresses it uses. The test checks the deployment manifest.
export const redeployedDeployment = {
  chainId: 11155111,
  daoCreatedBlock: 12282521,
  dao: "0x5DD098e1437cDd543E2BD4E4Ef37cc005E4378FE",
  multisig: "0xd48bd3533CEDb63502Bd744D04186B43F7804B40",
  humanSpp: "0xf5a31878a2E274AB992B2d4982fA96B305E6b360",
  agentSpp: "0x0EbC9AE3eB48A43Ad38F9B3f0ef416C5c6759eB7",
  guardianRelay: "0x88CA49a5831ecD4eb7B1068eD9076796C7b78607",
  identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
} as const;

export const originalDeployment = {
  chainId: redeployedDeployment.chainId,
  daoCreatedBlock: 12281386,
  dao: "0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E",
  multisig: "0x74aB64373CEc06C74Ff7b7c0613F97d147a5551E",
  humanSpp: "0x0012d4db1a774accfebed040d87f7dc82fa8a373",
  agentSpp: "0x82A9dA2412b110F021bd0d9f03d315Ecb0A594FF",
  guardianRelay: "0x27eCA5d2c7a4436cf7A88A995702167fc06499aA",
  identityRegistry: redeployedDeployment.identityRegistry,
} as const;

export const deployment = originalDeployment;

export type GovernanceDeployment =
  | typeof originalDeployment
  | typeof redeployedDeployment;

export const rpcUrl =
  process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ||
  "https://ethereum-sepolia-rpc.publicnode.com";

export const governanceClient = createPublicClient({
  chain: sepolia,
  transport: http(rpcUrl, { batch: { batchSize: 50 }, timeout: 12_000 }),
});

export const proposalCreated = parseAbiItem(
  "event ProposalCreated(uint256 indexed proposalId, address indexed creator, uint64 startDate, uint64 endDate, bytes metadata, (address to, uint256 value, bytes data)[] actions, uint256 allowFailureMap)",
);

export const multisigAbi = parseAbi([
  "function multisigSettings() view returns (bool onlyListed, uint16 minApprovals)",
  "function addresslistLength() view returns (uint256)",
  "function getProposal(uint256 proposalId) view returns (bool executed, uint16 approvals, (uint16 minApprovals, uint64 snapshotBlock, uint64 startDate, uint64 endDate) parameters, (address to, uint256 value, bytes data)[] actions, uint256 allowFailureMap, (address target, uint8 operation) targetConfig)",
  "function isMember(address account) view returns (bool)",
  "function hasApproved(uint256 proposalId, address account) view returns (bool)",
  "function canApprove(uint256 proposalId, address account) view returns (bool)",
  "function canExecute(uint256 proposalId) view returns (bool)",
  "function createProposal(bytes metadata, (address to, uint256 value, bytes data)[] actions, uint256 allowFailureMap, bool approveProposal, bool tryExecution, uint64 startDate, uint64 endDate) returns (uint256 proposalId)",
  "function approve(uint256 proposalId, bool tryExecution)",
  "function execute(uint256 proposalId)",
]);

const stageFields = [
  {
    name: "bodies",
    type: "tuple[]",
    components: [
      { name: "addr", type: "address" },
      { name: "isManual", type: "bool" },
      { name: "tryAdvance", type: "bool" },
      { name: "resultType", type: "uint8" },
    ],
  },
  { name: "maxAdvance", type: "uint64" },
  { name: "minAdvance", type: "uint64" },
  { name: "voteDuration", type: "uint64" },
  { name: "approvalThreshold", type: "uint16" },
  { name: "vetoThreshold", type: "uint16" },
  { name: "cancelable", type: "bool" },
  { name: "editable", type: "bool" },
] as const;

export const sppAbi = [
  {
    type: "function",
    name: "getProposal",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "allowFailureMap", type: "uint128" },
          { name: "lastStageTransition", type: "uint64" },
          { name: "currentStage", type: "uint16" },
          { name: "stageConfigIndex", type: "uint16" },
          { name: "executed", type: "bool" },
          { name: "canceled", type: "bool" },
          { name: "creator", type: "address" },
          {
            name: "actions",
            type: "tuple[]",
            components: [
              { name: "to", type: "address" },
              { name: "value", type: "uint256" },
              { name: "data", type: "bytes" },
            ],
          },
          {
            name: "targetConfig",
            type: "tuple",
            components: [
              { name: "target", type: "address" },
              { name: "operation", type: "uint8" },
            ],
          },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getStages",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [{ type: "tuple[]", components: stageFields }],
  },
  ...parseAbi([
    "function getBodyProposalId(uint256 proposalId, uint16 stageId, address body) view returns (uint256)",
    "function getProposalTally(uint256 proposalId, uint16 stageId) view returns (uint256 approvals, uint256 vetoes)",
    "function state(uint256 proposalId) view returns (uint8)",
    "function canProposalAdvance(uint256 proposalId) view returns (bool)",
    "function canExecute(uint256 proposalId) view returns (bool)",
    "function hasExecutePermission(address account) view returns (bool)",
    "function advanceProposal(uint256 proposalId)",
    "function execute(uint256 proposalId)",
  ]),
] as const;

export const relayAbi = parseAbi([
  "function paused() view returns (bool)",
  "function veto(uint256 proposalId)",
]);

export const governanceActionAbi = [
  {
    type: "function",
    name: "updateStages",
    stateMutability: "nonpayable",
    inputs: [{ type: "tuple[]", components: stageFields }],
    outputs: [],
  },
  parseAbiItem(
    "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params)",
  ),
  ...parseAbi([
    "function addAddresses(address[] members)",
    "function grant(address where, address who, bytes32 permissionId)",
    "function revoke(address where, address who, bytes32 permissionId)",
    "function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes signature)",
    "function setAgentKeys(uint256 agentId, bytes32 pqPkHash, uint64 epoch)",
    "function setEnsNode(bytes32 node)",
    "function approve(address spender, uint256 amount)",
  ]),
] as const;
