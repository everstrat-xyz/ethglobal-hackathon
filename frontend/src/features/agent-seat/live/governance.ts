import { type Address, encodeFunctionData, isAddressEqual } from "viem";
import {
  deployment,
  governanceClient,
  multisigAbi,
  originalDeployment,
  proposalCreated,
  redeployedDeployment,
  relayAbi,
  sppAbi,
} from "./contracts";
import {
  type Command,
  executionWindow,
  type LiveProposal,
  type ProposalKind,
  type ProposalRef,
  proposalKey,
  proposalTitle,
  type Vote,
} from "./proposal";

const firstBlock = BigInt(originalDeployment.daoCreatedBlock);
const proposalSources = [originalDeployment, redeployedDeployment].flatMap(
  (source) =>
    [
      { address: source.multisig, kind: "multisig", deployment: source },
      { address: source.humanSpp, kind: "human", deployment: source },
      { address: source.agentSpp, kind: "agent", deployment: source },
    ] satisfies {
      address: Address;
      kind: ProposalKind;
      deployment: typeof source;
    }[],
);
const logSources = proposalSources.map(({ address }) => address);
const reorgWindow = 12n;
const maxLogRange = 2_000n;
let history: { block: bigint; entries: { block: bigint; ref: ProposalRef }[] } =
  {
    block: firstBlock - 1n,
    entries: [],
  };

async function discoverProposals(block: bigint) {
  if (block < firstBlock) return [];
  const rewind = history.block < block ? history.block : block;
  const start = rewind - reorgWindow + 1n;
  const from = start > firstBlock ? start : firstBlock;
  const entries = history.entries.filter((entry) => entry.block < from);
  for (let cursor = from; cursor <= block; cursor += maxLogRange) {
    const end = cursor + maxLogRange - 1n;
    const logs = await governanceClient.getLogs({
      address: logSources,
      event: proposalCreated,
      fromBlock: cursor,
      toBlock: end < block ? end : block,
      strict: true,
    });
    for (const log of logs) {
      const { proposalId: id, creator, metadata } = log.args;
      const source = proposalSources.find(({ address }) =>
        isAddressEqual(log.address, address),
      );
      if (
        !source ||
        (source.kind === "multisig" &&
          isAddressEqual(creator, source.deployment.humanSpp))
      ) {
        continue;
      }
      entries.push({
        block: log.blockNumber,
        ref: {
          kind: source.kind,
          deployment: source.deployment,
          id,
          address: log.address,
          metadata,
          transactionHash: log.transactionHash,
        },
      });
    }
  }
  if (block >= history.block) history = { block, entries };
  return [
    ...new Map(entries.map(({ ref }) => [proposalKey(ref), ref])).values(),
  ].reverse();
}

async function readVote(
  address: Address,
  id: bigint,
  account: Address | undefined,
  blockNumber: bigint,
) {
  const contract = {
    address,
    abi: multisigAbi,
    blockNumber,
  } as const;
  const [proposal, canApprove, hasApproved] = await Promise.all([
    governanceClient.readContract({
      ...contract,
      functionName: "getProposal",
      args: [id],
    }),
    account
      ? governanceClient.readContract({
          ...contract,
          functionName: "canApprove",
          args: [id, account],
        })
      : false,
    account
      ? governanceClient.readContract({
          ...contract,
          functionName: "hasApproved",
          args: [id, account],
        })
      : false,
  ]);
  const [executed, approvals, parameters, actions] = proposal;
  const vote: Vote = {
    id,
    approvals,
    required: parameters.minApprovals,
    opens: parameters.startDate,
    closes: parameters.endDate,
    canApprove,
    hasApproved,
  };
  return { vote, executed, actions };
}

function approveCommand(
  address: Address,
  id: bigint,
  tryExecution: boolean,
): Command {
  return {
    name: "approve",
    label: tryExecution ? "Approve and try to execute" : "Approve",
    address,
    data: encodeFunctionData({
      abi: multisigAbi,
      functionName: "approve",
      args: [id, tryExecution],
    }),
  };
}

async function readDirect(
  ref: ProposalRef,
  account: Address | undefined,
  blockNumber: bigint,
  now: bigint,
): Promise<LiveProposal> {
  const { vote, executed, actions } = await readVote(
    ref.address,
    ref.id,
    account,
    blockNumber,
  );
  const canExecute =
    !executed &&
    vote.approvals >= vote.required &&
    (await governanceClient.readContract({
      address: ref.address,
      abi: multisigAbi,
      blockNumber,
      functionName: "canExecute",
      args: [ref.id],
    }));
  const commands: Command[] = [];
  if (vote.canApprove) commands.push(approveCommand(ref.address, ref.id, true));
  if (canExecute && account)
    commands.push({
      name: "execute",
      label: "Execute",
      address: ref.address,
      data: encodeFunctionData({
        abi: multisigAbi,
        functionName: "execute",
        args: [ref.id],
      }),
    });
  const [status, tone] = executed
    ? (["Executed", "done"] as const)
    : now > vote.closes
      ? (["Expired", "halted"] as const)
      : canExecute
        ? (["Ready to execute", "ready"] as const)
        : now < vote.opens
          ? (["Scheduled", "muted"] as const)
          : (["Awaiting approvals", "pending"] as const);
  return {
    ref,
    title: proposalTitle(ref),
    status,
    tone,
    actions,
    vote,
    commands,
  };
}

async function readStaged(
  ref: ProposalRef,
  account: Address | undefined,
  blockNumber: bigint,
  now: bigint,
): Promise<LiveProposal> {
  const { multisig, guardianRelay } = ref.deployment;
  const contract = { address: ref.address, abi: sppAbi, blockNumber } as const;
  const args = [ref.id] as const;
  const human = ref.kind === "human";
  const [proposal, state, canAdvance, subId, isGuardian, paused] =
    await Promise.all([
      governanceClient.readContract({
        ...contract,
        functionName: "getProposal",
        args,
      }),
      governanceClient.readContract({
        ...contract,
        functionName: "state",
        args,
      }),
      human
        ? governanceClient.readContract({
            ...contract,
            functionName: "canProposalAdvance",
            args,
          })
        : governanceClient.readContract({
            ...contract,
            functionName: "canExecute",
            args,
          }),
      human
        ? governanceClient.readContract({
            ...contract,
            functionName: "getBodyProposalId",
            args: [ref.id, 0, multisig],
          })
        : undefined,
      !human && account
        ? governanceClient.readContract({
            address: multisig,
            abi: multisigAbi,
            blockNumber,
            functionName: "isMember",
            args: [account],
          })
        : false,
      human
        ? false
        : governanceClient.readContract({
            address: guardianRelay,
            abi: relayAbi,
            blockNumber,
            functionName: "paused",
          }),
    ]);
  const [stages, tally, sub] = await Promise.all([
    governanceClient.readContract({
      ...contract,
      functionName: "getStages",
      args: [BigInt(proposal.stageConfigIndex)],
    }),
    human
      ? undefined
      : governanceClient.readContract({
          ...contract,
          functionName: "getProposalTally",
          args: [ref.id, proposal.currentStage],
        }),
    subId !== undefined
      ? readVote(multisig, subId, account, blockNumber)
      : undefined,
  ]);
  const stage = stages[proposal.currentStage];
  if (!stage) throw new Error("The proposal stage is unavailable on Sepolia.");
  const finalStage = proposal.currentStage === stages.length - 1;
  const window = executionWindow(proposal.actions);
  const inWindow = !window || (now >= window.start && now <= window.end);
  const vote = sub?.vote;
  const unsettled = state === 0 || state === 3; // Active or Advanceable according to the SPP ABI.
  const vetoed = !!(
    tally &&
    stage.vetoThreshold > 0 &&
    tally[1] >= BigInt(stage.vetoThreshold)
  );
  const stageDelay =
    !human && stage.voteDuration > stage.minAdvance
      ? stage.voteDuration
      : stage.minAdvance;
  const readyAt = proposal.lastStageTransition + stageDelay;
  const expiresAt = proposal.lastStageTransition + stage.maxAdvance;
  const expiredWindow = !!window && now > window.end;
  const commands: Command[] = [];
  let status = "Awaiting approvals";
  let tone: LiveProposal["tone"] = "pending";

  if (proposal.executed) {
    status = "Executed";
    tone = "done";
  } else if (proposal.canceled) {
    status = "Canceled";
    tone = "halted";
  } else if (vetoed) {
    status = "Vetoed";
    tone = "halted";
  } else if (state === 4 || expiredWindow) {
    status = "Expired";
    tone = "halted";
  } else if (human) {
    if (!finalStage && vote?.canApprove)
      commands.push(approveCommand(multisig, vote.id, false));
    if (canAdvance && (!finalStage || inWindow)) {
      status = finalStage ? "Ready to execute" : "Ready for timelock";
      tone = "ready";
      if (account)
        commands.push({
          name: finalStage ? "execute" : "advance",
          label: finalStage ? "Execute" : "Start timelock",
          address: ref.address,
          data: encodeFunctionData({
            abi: sppAbi,
            functionName: "advanceProposal",
            args,
          }),
        });
    } else if (finalStage) {
      status =
        window && now >= readyAt && now < window.start
          ? "Waiting for execution window"
          : "In timelock";
    }
  } else {
    status = paused
      ? "Agent paused"
      : canAdvance
        ? "Ready to execute"
        : "Guardian review";
    tone = paused ? "halted" : canAdvance ? "ready" : "pending";
    if (unsettled && isGuardian)
      commands.push({
        name: "veto",
        label: "Veto",
        address: guardianRelay,
        data: encodeFunctionData({ abi: relayAbi, functionName: "veto", args }),
      });
    if (
      !paused &&
      canAdvance &&
      account &&
      (await governanceClient.readContract({
        ...contract,
        functionName: "hasExecutePermission",
        args: [account],
      }))
    )
      commands.push({
        name: "execute",
        label: "Execute",
        address: ref.address,
        data: encodeFunctionData({
          abi: sppAbi,
          functionName: "execute",
          args,
        }),
      });
  }

  return {
    ref,
    title: proposalTitle(ref),
    status,
    tone,
    actions: proposal.actions,
    vote,
    readyAt: !human || finalStage ? readyAt : undefined,
    expiresAt,
    executionWindow: window,
    commands,
  };
}

export async function readProposal(
  ref: ProposalRef,
  account?: Address,
  snapshot?: { number: bigint; timestamp: bigint },
) {
  const block =
    snapshot ?? (await governanceClient.getBlock({ blockTag: "latest" }));
  return ref.kind === "multisig"
    ? readDirect(ref, account, block.number, block.timestamp)
    : readStaged(ref, account, block.number, block.timestamp);
}

export async function readGovernance(account?: Address) {
  const [block, chainId] = await Promise.all([
    governanceClient.getBlock({ blockTag: "latest" }),
    governanceClient.getChainId(),
  ]);
  if (chainId !== deployment.chainId)
    throw new Error("The RPC is not on Sepolia.");
  const multisig = {
    address: deployment.multisig,
    abi: multisigAbi,
    blockNumber: block.number,
  } as const;
  const [refs, settings, guardianCount, isGuardian] = await Promise.all([
    discoverProposals(block.number),
    governanceClient.readContract({
      ...multisig,
      functionName: "multisigSettings",
    }),
    governanceClient.readContract({
      ...multisig,
      functionName: "addresslistLength",
    }),
    account
      ? governanceClient.readContract({
          ...multisig,
          functionName: "isMember",
          args: [account],
        })
      : false,
  ]);
  const proposals = await Promise.all(
    refs.map((ref) => readProposal(ref, account, block)),
  );
  return {
    proposals,
    block: block.number,
    account,
    minApprovals: settings[1],
    guardianCount,
    isGuardian,
  };
}
