"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { ActivityIcon, FlaskConicalIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import {
  ANALYTICS_CARD_CLASS,
  ANALYTICS_CONTAINER_CLASS,
  ANALYTICS_TITLE_CLASS,
} from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AgentMandate } from "./agent-mandate";
import { ConfirmDemoAction, DemoSelect } from "./demo-controls";
import {
  applyAction,
  canAct,
  type DemoAction,
  type DemoOperation,
  type DemoRole,
  type DemoState,
  demoAgent,
  demoOperations,
  initialDemoState,
  type ProposalScenario,
  scenarioCopy,
} from "./demo-model";
import {
  applyGovernance,
  type GovernanceAction,
  GovernancePanel,
} from "./governance-panel";
import { ProposalPanel } from "./proposal-panel";

const scenarioOptions = (Object.keys(scenarioCopy) as ProposalScenario[]).map(
  (value) => ({
    value,
    label: scenarioCopy[value].label,
  }),
);

const roleOptions: { value: DemoRole; label: string }[] = [
  { value: "public", label: "Public visitor" },
  { value: "guardian", label: "Guardian" },
];

const operationOptions = (Object.keys(demoOperations) as DemoOperation[]).map(
  (value) => ({
    value,
    label: demoOperations[value].title,
  }),
);

const activityCopy = {
  draft: {
    title: "Agent prepared intent",
    detail: "Planner · validation passed",
  },
  review: null,
  ready: {
    title: "Review window elapsed",
    detail: "Aragon · permissionless execution",
  },
  blocked: {
    title: "Execution simulation blocked",
    detail: "Envelope · spot / TWAP limit",
  },
  budgetBlocked: {
    title: "WETH budget limit reached",
    detail: "ExecMeter · remaining budget below proposal cost",
  },
  executionLimit: {
    title: "Execution limit reached",
    detail: "ExecMeter · exhausted window",
  },
  cooldown: {
    title: "Execution cooldown active",
    detail: "ExecMeter · minimum gap",
  },
  invalid: {
    title: "Planner rejected intent",
    detail: "Planner · recipient rule",
  },
  unattested: {
    title: "PQ attestation rejected",
    detail: "Agent Seat · proposal unsubmitted",
  },
  vetoed: {
    title: "Guardian vetoed proposal",
    detail: "Guardian Relay · Vetoed",
  },
  expired: {
    title: "Proposal expired",
    detail: "Aragon · execution deadline passed",
  },
  executed: null,
} as const;

function ActivityLog({ proposal, paused, operation }: DemoState) {
  const submitted =
    proposal !== "draft" && proposal !== "invalid" && proposal !== "unattested";
  const outcome =
    proposal === "executed"
      ? {
          title: demoOperations[operation].result,
          detail: "Uniswap v3 · DAO treasury",
        }
      : activityCopy[proposal];
  const rows = [
    ...(paused
      ? [{ title: "Agent paused", detail: "Guardian Relay · Paused" }]
      : []),
    ...(outcome ? [outcome] : []),
    ...(submitted
      ? [
          {
            title: "Agent submitted proposal",
            detail: "Agent Seat · AgentProposed",
          },
        ]
      : []),
  ];

  return (
    <section
      aria-labelledby="activity-heading"
      className={cn(ANALYTICS_CARD_CLASS, "px-4 py-4 sm:px-6 sm:py-5")}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="activity-heading" className={ANALYTICS_TITLE_CLASS}>
          Activity
        </h2>
        <span className="text-xs text-muted-foreground">Simulated events</span>
      </div>
      <ul className="mt-3 divide-y divide-border">
        {rows.map(({ title, detail }) => (
          <li
            key={title}
            className="flex min-h-[54px] flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
          >
            <span className="flex items-center gap-2.5 font-medium">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-soft text-muted-foreground">
                <ActivityIcon aria-hidden="true" className="size-3.5" />
              </span>
              {title}
            </span>
            <span className="text-xs text-muted-foreground">{detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AgentSeatDemo() {
  const [state, setState] = useState(initialDemoState);
  const [resetCount, setResetCount] = useState(0);
  const [tab, setTab] = useState("proposals");
  const allowed = canAct(state);
  const hasRange = demoOperations[state.operation].cost > 0;
  const availableScenarios = hasRange
    ? scenarioOptions
    : scenarioOptions.filter(
        (option) =>
          option.value !== "blocked" && option.value !== "budgetBlocked",
      );

  function runAction(action: DemoAction) {
    setState((current) => applyAction(current, action));
  }

  function runGovernance(action: GovernanceAction) {
    setState((current) => applyGovernance(current, action));
  }

  return (
    <div
      className={cn(
        ANALYTICS_CONTAINER_CLASS,
        "max-w-[1320px] py-7 sm:py-10 lg:py-12",
      )}
    >
      <div className="mb-6 flex flex-col gap-5 lg:mb-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge
              variant="outline"
              className="bg-card px-2.5 py-1 text-muted-foreground"
            >
              <FlaskConicalIcon aria-hidden="true" />
              {demoAgent.network} demo
            </Badge>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                state.paused
                  ? "bg-warning-surface text-warning-ink"
                  : "bg-success-surface text-success-ink",
              )}
            >
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-current"
              />
              {state.revoked ? "Revoked" : state.paused ? "Paused" : "Active"}
            </span>
          </div>
          <h1 className="mt-3 text-[clamp(1.9rem,4.7vw,3.55rem)] leading-[1.05] font-semibold tracking-[-0.06em] [overflow-wrap:anywhere]">
            {demoAgent.ensName}
          </h1>
          <p className="mt-2.5 text-sm text-muted-foreground sm:text-base">
            {demoAgent.dao} · Aragon OSx
          </p>
        </div>

        <div className="grid w-fit grid-cols-[minmax(150px,1fr)_auto] items-end gap-2">
          <DemoSelect
            label="View as"
            items={roleOptions}
            value={state.role}
            onChange={(role) => setState((current) => ({ ...current, role }))}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Reset demo"
            title="Reset demo"
            className="size-10 rounded-full shadow-none"
            onClick={() => {
              setState(initialDemoState);
              setTab("proposals");
              setResetCount((count) => count + 1);
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
          </Button>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next !== null) setTab(next);
        }}
      >
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <TabsList
            aria-label="Agent Seat workflow"
            className="flex w-fit gap-1 rounded-full border border-border bg-card p-1"
          >
            <TabsTab
              value="proposals"
              className="rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground outline-ring data-selected:bg-brand data-selected:text-brand-foreground sm:px-4"
            >
              Agent proposals
            </TabsTab>
            <TabsTab
              value="governance"
              className="rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground outline-ring data-selected:bg-brand data-selected:text-brand-foreground sm:px-4"
            >
              DAO governance
            </TabsTab>
          </TabsList>
          {tab === "proposals" ? (
            <div className="grid w-full grid-cols-2 gap-2 sm:w-fit sm:grid-cols-[minmax(190px,1fr)_minmax(165px,1fr)]">
              <DemoSelect
                label="Operation"
                items={operationOptions}
                value={state.operation}
                onChange={(operation) => {
                  setState((current) => ({
                    ...current,
                    operation,
                    proposal: "review",
                  }));
                }}
              />
              <DemoSelect
                label="Demo scenario"
                items={availableScenarios}
                value={state.proposal}
                onChange={(proposal) => {
                  setState((current) => ({ ...current, proposal }));
                }}
              />
            </div>
          ) : null}
        </div>
        <TabsPanel value="proposals">
          {state.role === "guardian" ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-border bg-card px-4 py-2.5 sm:px-5">
              <p className="text-sm text-muted-foreground">
                {state.revoked
                  ? "DAO governance must grant the seat again."
                  : state.paused
                    ? "The DAO must approve a proposal to resume the agent."
                    : "A guardian can veto a pending proposal and pause the agent."}
              </p>
              {allowed.pause ? (
                <ConfirmDemoAction
                  action="pause"
                  onConfirm={() => runAction("pause")}
                />
              ) : null}
            </div>
          ) : null}

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.85fr)_minmax(315px,1fr)]">
            <ProposalPanel state={state} onAction={runAction} />
            <AgentMandate state={state} />
          </div>

          <div className="mt-4">
            <ActivityLog {...state} />
          </div>
        </TabsPanel>
        <TabsPanel value="governance" keepMounted>
          <GovernancePanel
            key={resetCount}
            role={state.role}
            revoked={state.revoked}
            onApply={runGovernance}
          />
        </TabsPanel>
      </Tabs>
    </div>
  );
}
