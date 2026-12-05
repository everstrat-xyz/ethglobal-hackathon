export const demoAgent = {
  ensName: "homie.everstrat-agents.eth",
  registryId: 27,
  network: "Sepolia",
  dao: "Everstrat DAO",
  pool: "WETH / USDC",
  fee: "0.05%",
  proposalId: 12,
  tokenId: 418,
  submittedAt: "2026-12-05 09:14:07 UTC",
  submittedBlock: 5912441,
  pqKeyHash: "9f3c1a7e52b84d06e1c97a3f0b6d285c4471ae90d3f862b15ca0e7943b1d6f28",
};

export const demoMandate = {
  budget: 100,
  alreadySpent: 35,
  proposalCost: 25,
  maxExecutions: 3,
  minGapMinutes: 10,
  vetoWindowMinutes: 5,
  minWidth: 200,
  maxWidth: 4000,
  twapMinutes: 10,
  spotTolerance: 50,
};

export const demoRange = {
  lower: 192080,
  upper: 193280,
  twap: 192640,
  spot: 192670,
  volatileSpot: 192714,
};

const tickFormatter = new Intl.NumberFormat("en-US");

export const demoOperations = {
  open: {
    title: "Open LP position",
    result: `Position NFT #${demoAgent.tokenId} minted to the DAO`,
    receipt: `IncreaseLiquidity · NFT #${demoAgent.tokenId}`,
    cost: demoMandate.proposalCost,
  },
  rebalance: {
    title: "Rebalance LP position",
    result: `Position #392 closed and replaced with NFT #${demoAgent.tokenId}`,
    receipt: `DecreaseLiquidity · Collect · Burn · IncreaseLiquidity · NFT #${demoAgent.tokenId}`,
    cost: demoMandate.proposalCost,
  },
  close: {
    title: "Close LP position",
    result: "Position #392 closed and assets returned to the DAO",
    receipt: "DecreaseLiquidity · Collect · Burn · NFT #392",
    cost: 0,
  },
  collect: {
    title: "Collect LP fees",
    result: "Fees from position #392 collected by the DAO",
    receipt: "Collect · NFT #392",
    cost: 0,
  },
} as const;

export function formatTicks(ticks: number) {
  return tickFormatter.format(ticks);
}

export function formatWeth(milliweth: number) {
  return (milliweth / 1000).toFixed(3);
}

export const scenarioCopy = {
  draft: {
    label: "Draft",
    tone: "neutral",
    mark: "muted",
    vetoWindow: "not started",
    heading: "Draft validated",
    detail:
      "Submit this sample intent as the agent to start the review window.",
  },
  review: {
    label: "In review",
    tone: "warning",
    mark: "pending",
    vetoWindow: "02:41",
    heading: "Execution opens in 02:41",
    detail: "Any guardian can veto while the proposal is pending.",
  },
  ready: {
    label: "Ready to execute",
    tone: "success",
    mark: "ready",
    vetoWindow: "elapsed",
    heading: "Ready to execute",
    detail: "The review window has passed and the execution simulation passes.",
  },
  blocked: {
    label: "Blocked by mandate",
    tone: "error",
    mark: "halted",
    vetoWindow: "elapsed",
    heading: "Market moved outside the mandate",
    detail: `Spot is ${demoRange.volatileSpot - demoRange.twap} ticks from the ${demoMandate.twapMinutes}-minute TWAP. The limit is ${demoMandate.spotTolerance} ticks.`,
  },
  budgetBlocked: {
    label: "WETH budget limit",
    tone: "error",
    mark: "halted",
    vetoWindow: "elapsed",
    heading: "Not enough WETH budget",
    detail:
      "The proposal needs 0.025 WETH and the current window has 0.010 WETH left.",
  },
  executionLimit: {
    label: "Execution limit",
    tone: "error",
    mark: "halted",
    vetoWindow: "elapsed",
    heading: "Execution limit reached",
    detail: "The DAO has used all three executions in this budget window.",
  },
  cooldown: {
    label: "Cooldown",
    tone: "warning",
    mark: "pending",
    vetoWindow: "elapsed",
    heading: "Execution cooldown is active",
    detail: `The mandate requires at least ${demoMandate.minGapMinutes} minutes between executions.`,
  },
  invalid: {
    label: "Invalid intent",
    tone: "error",
    mark: "halted",
    vetoWindow: "not started",
    heading: "The planner rejected the intent",
    detail:
      "The proposed recipient was outside the mandate. The planner stopped before submission.",
  },
  unattested: {
    label: "Signature rejected",
    tone: "error",
    mark: "halted",
    vetoWindow: "not started",
    heading: "PQ signature attestation failed",
    detail:
      "Agent Seat cannot create this proposal without a valid attestation.",
  },
  vetoed: {
    label: "Vetoed",
    tone: "error",
    mark: "halted",
    vetoWindow: "closed",
    heading: "Vetoed by a guardian",
    detail: "The proposal is closed. The DAO’s liquidity is unchanged.",
  },
  expired: {
    label: "Expired",
    tone: "neutral",
    mark: "muted",
    vetoWindow: "closed",
    heading: "The proposal expired",
    detail: "The execution deadline passed before the proposal was executed.",
  },
  executed: {
    label: "Executed",
    tone: "success",
    mark: "done",
    vetoWindow: "elapsed",
    heading: `Position NFT #${demoAgent.tokenId} minted to the DAO`,
    detail:
      "The DAO owns the new Uniswap v3 position. The budget reflects this execution.",
  },
} as const;

const pausedCopy = {
  label: "Blocked by pause",
  tone: "warning",
  mark: "halted",
  heading: "Agent paused",
  detail:
    "Agent execution is on hold. Resuming the agent requires DAO governance.",
} as const;

export type ProposalScenario = keyof typeof scenarioCopy;
export type DemoOperation = keyof typeof demoOperations;
export type DemoRole = "public" | "guardian";
export type DemoAction =
  | "submit"
  | "fast-forward"
  | "execute"
  | "veto"
  | "pause";

export type DemoState = {
  proposal: ProposalScenario;
  paused: boolean;
  role: DemoRole;
  operation: DemoOperation;
  budget: number;
  keyEpoch: number;
  revoked: boolean;
};

export const initialDemoState: DemoState = {
  proposal: "review",
  paused: false,
  role: "public",
  operation: "open",
  budget: demoMandate.budget,
  keyEpoch: 1,
  revoked: false,
};

export function canAct(state: DemoState) {
  const { proposal, paused, revoked, role } = state;
  const pending =
    proposal === "review" ||
    proposal === "ready" ||
    proposal === "blocked" ||
    proposal === "budgetBlocked" ||
    proposal === "executionLimit" ||
    proposal === "cooldown";

  return {
    pending,
    submit: proposal === "draft" && !paused && !revoked,
    "fast-forward": proposal === "review",
    execute: proposal === "ready" && !paused && !revoked,
    veto: role === "guardian" && pending,
    pause: role === "guardian" && !paused,
  };
}

export function getProposalCopy(state: DemoState) {
  if ((canAct(state).pending || state.proposal === "draft") && state.revoked) {
    return {
      ...pausedCopy,
      label: "Seat revoked",
      heading: "Agent seat revoked",
      detail:
        "DAO governance removed this agent’s ability to submit proposals and paused execution.",
    };
  }
  if ((canAct(state).pending || state.proposal === "draft") && state.paused)
    return pausedCopy;
  if (state.proposal === "executed") {
    return {
      ...scenarioCopy.executed,
      heading: demoOperations[state.operation].result,
      detail: "The receipt and mandate reflect the simulated execution.",
    };
  }
  return scenarioCopy[state.proposal];
}

export function applyAction(state: DemoState, action: DemoAction): DemoState {
  if (!canAct(state)[action]) return state;

  switch (action) {
    case "submit":
      return { ...state, proposal: "review" };
    case "fast-forward":
      return { ...state, proposal: "ready" };
    case "execute":
      return { ...state, proposal: "executed" };
    case "veto":
      return { ...state, proposal: "vetoed" };
    case "pause":
      return { ...state, paused: true };
  }
}

export function getBudget({ proposal, operation, budget }: DemoState) {
  const executed = proposal === "executed";
  const spentBeforeProposal =
    proposal === "budgetBlocked" ? budget - 10 : demoMandate.alreadySpent;
  const used =
    spentBeforeProposal + (executed ? demoOperations[operation].cost : 0);

  return {
    used,
    remaining: budget - used,
    executions:
      proposal === "executionLimit"
        ? demoMandate.maxExecutions
        : executed
          ? 2
          : 1,
  };
}
