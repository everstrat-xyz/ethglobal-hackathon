import {
  type Address,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  type Hash,
  type Hex,
  hexToString,
  isAddress,
  isAddressEqual,
  keccak256,
  stringToHex,
  zeroAddress,
} from "viem";
import {
  deployment,
  type GovernanceDeployment,
  governanceActionAbi,
  multisigAbi,
} from "./contracts";

export const guardianProposalDays = 3;

export function parseGuardianAddress(value: string) {
  const address = value.trim();
  if (!isAddress(address) || address === zeroAddress) return undefined;
  return getAddress(address);
}

export function guardianProposalRequest(guardian: Address, timestamp: bigint) {
  const to = deployment.multisig;
  const action = {
    to,
    value: 0n,
    data: encodeFunctionData({
      abi: governanceActionAbi,
      functionName: "addAddresses",
      args: [[guardian]],
    }),
  };
  const metadata = stringToHex(
    JSON.stringify({ title: `Add guardian ${shorten(guardian)}` }),
  );
  const deadline = timestamp + BigInt(guardianProposalDays * 86_400);

  return {
    to,
    data: encodeFunctionData({
      abi: multisigAbi,
      functionName: "createProposal",
      args: [metadata, [action], 0n, true, false, 0n, deadline],
    }),
  };
}

export type ProposalKind = "multisig" | "human" | "agent";
export const kindLabels: Record<ProposalKind, string> = {
  multisig: "Direct multisig",
  human: "DAO governance",
  agent: "Agent proposal",
};

export type ProposalRef = {
  kind: ProposalKind;
  deployment: GovernanceDeployment;
  id: bigint;
  address: Address;
  metadata: Hex;
  transactionHash: Hash;
};

export type ProposalAction = { to: Address; value: bigint; data: Hex };

export type Vote = {
  id: bigint;
  approvals: number;
  required: number;
  opens: bigint;
  closes: bigint;
  canApprove: boolean;
  hasApproved: boolean;
};

export type CommandName = "approve" | "advance" | "execute" | "veto";
export type Command = {
  name: CommandName;
  label: string;
  address: Address;
  data: Hex;
};

export type LiveProposal = {
  ref: ProposalRef;
  title: string;
  status: string;
  tone: "muted" | "pending" | "ready" | "done" | "halted";
  actions: readonly ProposalAction[];
  vote?: Vote;
  readyAt?: bigint;
  expiresAt?: bigint;
  executionWindow?: { start: bigint; end: bigint };
  commands: Command[];
};

export function proposalKey({ address, id }: ProposalRef) {
  return `${address.toLowerCase()}:${id}`;
}

export function proposalTitle({ metadata, kind }: ProposalRef) {
  const text = hexToString(metadata).trim();
  try {
    const title: unknown = JSON.parse(text)?.title;
    if (typeof title === "string" && title.trim()) {
      return title.trim().slice(0, 120);
    }
  } catch {
    // Aragon accepts plain text, off-chain metadata URIs and arbitrary bytes.
    if (
      text &&
      !/^[a-z][a-z\d+.-]*:\/\//i.test(text) &&
      !/[\p{C}\uFFFD]/u.test(text)
    ) {
      return text.slice(0, 120);
    }
  }
  return kindLabels[kind];
}

export function executionWindow(actions: readonly ProposalAction[]) {
  for (const action of actions) {
    if (!isAddressEqual(action.to, deployment.identityRegistry)) continue;
    const call = decodeAction(action);
    if (call?.functionName === "setAgentWallet") {
      const deadline = call.args[2];
      return { start: deadline - 300n, end: deadline };
    }
  }
}

export function decodeAction(action: ProposalAction) {
  try {
    return decodeFunctionData({ abi: governanceActionAbi, data: action.data });
  } catch {
    return undefined;
  }
}

const permissions = Object.fromEntries(
  ["CREATE_PROPOSAL", "SET_AGENT_KEYS", "ROOT", "APPLY_UNINSTALLATION"].map(
    (name) => [keccak256(stringToHex(`${name}_PERMISSION`)), name],
  ),
);

function addressLabel(address: Address, source: GovernanceDeployment) {
  return (
    Object.entries(source).find(
      ([, value]) =>
        typeof value === "string" && isAddressEqual(value, address),
    )?.[0] ?? shorten(address)
  );
}

export function describeAction(
  action: ProposalAction,
  source: GovernanceDeployment = deployment,
) {
  const call = decodeAction(action);
  switch (call?.functionName) {
    case "addAddresses": {
      if (!isAddressEqual(action.to, source.multisig)) break;
      const [members] = call.args;
      return `Add ${members.length === 1 ? "guardian" : "guardians"} ${members.join(", ")}`;
    }
    case "grant":
    case "revoke": {
      if (!isAddressEqual(action.to, source.dao)) break;
      const [where, who, permission] = call.args;
      const label = permissions[permission] ?? shorten(permission);
      const grant = call.functionName === "grant";
      return `${grant ? "Grant" : "Revoke"} ${label} ${grant ? "to" : "from"} ${addressLabel(who, source)} on ${addressLabel(where, source)}`;
    }
    case "updateStages": {
      if (!isAddressEqual(action.to, source.humanSpp)) break;
      const [stage] = call.args;
      const voting = stage[0] ? duration(stage[0].voteDuration) : "—";
      const lock = stage[1] ? duration(stage[1].minAdvance) : "—";
      return `Update human SPP stages (${voting} voting, ${lock} timelock)`;
    }
    case "setAgentWallet":
      if (isAddressEqual(action.to, source.identityRegistry)) {
        return `Bind ERC-8004 agent ${call.args[0]} to ${shorten(call.args[1])}`;
      }
      break;
    case "setAgentKeys":
      return `Set keys for agent ${call.args[0]} (epoch ${call.args[2]})`;
    case "setEnsNode":
      return `Set ENS node ${shorten(call.args[0])}`;
    case "mint":
      return `Mint liquidity position for ${addressLabel(call.args[0].recipient, source)}`;
    case "approve":
      return `Approve ${addressLabel(call.args[0], source)} to spend ${call.args[1]} base units`;
  }
  return action.data === "0x"
    ? `Transfer to ${addressLabel(action.to, source)}`
    : `Call ${action.data.slice(0, 10)} on ${addressLabel(action.to, source)}`;
}

function duration(seconds: bigint) {
  if (seconds === 0n) return "0 seconds";
  if (seconds % 86400n === 0n) return `${seconds / 86400n} days`;
  if (seconds % 60n === 0n) return `${seconds / 60n} min`;
  return `${seconds} seconds`;
}

export function shorten(value: string) {
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}
