"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { CheckIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import {
  ANALYTICS_CONTAINER_CLASS,
  ANALYTICS_LABEL_CLASS,
  ANALYTICS_PANEL_CLASS,
  LEDGER_HEAD_CLASS,
} from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ActivityLedger } from "./activity-ledger";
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
import { StatusMark } from "./ledger";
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

const filters = [
  { value: "all", label: "All" },
  { value: "review", label: "Review" },
  { value: "ready", label: "Executable" },
  { value: "executed", label: "Executed" },
] as const;

type LedgerFilter = (typeof filters)[number]["value"];

function matchesFilter({ proposal }: DemoState, filter: LedgerFilter) {
  return filter === "all" || proposal === filter;
}

const barItemClass = cn(
  LEDGER_HEAD_CLASS,
  "inline-flex h-full items-center gap-1.5 px-2.5 whitespace-nowrap hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

const filterClass = cn(
  barItemClass,
  "data-disabled:opacity-50 data-pressed:bg-surface-soft data-pressed:text-foreground",
);

const tabClass = cn(
  barItemClass,
  "data-selected:text-foreground data-selected:shadow-[inset_0_-2px_0_var(--brand)]",
);

export function AgentSeatDemo() {
  const [state, setState] = useState(initialDemoState);
  const [resetCount, setResetCount] = useState(0);
  const [tab, setTab] = useState("proposals");
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const allowed = canAct(state);
  const hasRange = demoOperations[state.operation].cost > 0;
  const availableScenarios = hasRange
    ? scenarioOptions
    : scenarioOptions.filter(
        (option) =>
          option.value !== "blocked" && option.value !== "budgetBlocked",
      );
  const records = [state];
  const stats = [
    { label: "Total", hiddenLabel: "proposals", value: records.length },
    {
      label: "Active",
      value: records.filter(
        (record) =>
          matchesFilter(record, "review") || matchesFilter(record, "ready"),
      ).length,
    },
    {
      label: "Executed",
      value: records.filter((record) => matchesFilter(record, "executed"))
        .length,
    },
  ];
  const activeFilter = filters.find((option) => option.value === filter);

  function runAction(action: DemoAction) {
    setState((current) => applyAction(current, action));
  }

  function runGovernance(action: GovernanceAction) {
    setState((current) => applyGovernance(current, action));
  }

  return (
    <div className={cn(ANALYTICS_CONTAINER_CLASS, "py-4 text-[13px]")}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="font-mono text-2xl leading-8 font-medium tracking-tight [overflow-wrap:anywhere]">
          {demoAgent.ensName}
        </h1>
        <p className="text-xs text-muted-foreground">
          {demoAgent.dao} · Aragon OSx
        </p>
        <div className="flex items-center gap-x-4 sm:ml-auto">
          <span className={ANALYTICS_LABEL_CLASS}>
            {demoAgent.network} demo
          </span>
          <StatusMark kind={state.revoked || state.paused ? "halted" : "done"}>
            {state.revoked ? "Revoked" : state.paused ? "Paused" : "Active"}
          </StatusMark>
        </div>
      </div>

      <dl className="my-3 flex items-baseline divide-x divide-border">
        {stats.map(({ label, hiddenLabel, value }) => (
          <div
            key={label}
            className="flex items-baseline gap-2 px-3 first:pl-0"
          >
            <dt className={LEDGER_HEAD_CLASS}>
              {label}
              {hiddenLabel ? (
                <span className="sr-only"> {hiddenLabel}</span>
              ) : null}
            </dt>
            <dd className="text-2xl leading-8 font-medium tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next !== null) setTab(next);
        }}
      >
        <div className="flex items-stretch divide-x divide-border border border-border bg-card narrow:flex-col narrow:divide-x-0 narrow:divide-y">
          <ToggleGroup
            aria-label="Filter proposals by status"
            value={[filter]}
            onValueChange={([next]) => {
              if (next !== undefined) setFilter(next);
            }}
            deselectable={false}
            disabled={tab !== "proposals"}
            className="flex min-h-8 shrink-0 flex-wrap items-stretch divide-x divide-border narrow:w-full narrow:max-w-full"
          >
            {filters.map(({ value, label }) => (
              <Toggle key={value} value={value} className={filterClass}>
                {value === filter ? (
                  <CheckIcon aria-hidden="true" className="size-3" />
                ) : null}
                {label} (
                {
                  records.filter((record) => matchesFilter(record, value))
                    .length
                }
                )
              </Toggle>
            ))}
          </ToggleGroup>
          <TabsList
            aria-label="Agent Seat workflow"
            className="flex min-h-8 shrink-0 items-stretch divide-x divide-border narrow:h-9 narrow:w-full"
          >
            <TabsTab value="proposals" className={tabClass}>
              Agent proposals
            </TabsTab>
            <TabsTab value="governance" className={tabClass}>
              DAO governance
            </TabsTab>
          </TabsList>
          <DemoSelect
            label="View as"
            className="min-w-40"
            items={roleOptions}
            value={state.role}
            onChange={(role) => setState((current) => ({ ...current, role }))}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Reset demo"
            title="Reset demo"
            className="h-full focus-visible:-outline-offset-2"
            onClick={() => {
              setState(initialDemoState);
              setTab("proposals");
              setFilter("all");
              setResetCount((count) => count + 1);
            }}
          >
            <RotateCcwIcon aria-hidden="true" className="size-3.5" />
          </Button>
          {tab === "proposals" ? (
            <>
              <DemoSelect
                label="Operation"
                className="min-w-44"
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
                className="min-w-52"
                items={availableScenarios}
                value={state.proposal}
                onChange={(proposal) => {
                  setState((current) => ({ ...current, proposal }));
                }}
              />
            </>
          ) : null}
        </div>

        <TabsPanel value="proposals" className="flex flex-col gap-3 pt-3">
          {state.role === "guardian" ? (
            <div
              className={cn(
                ANALYTICS_PANEL_CLASS,
                "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2",
              )}
            >
              <p className="text-muted-foreground">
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

          <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
            <ProposalPanel
              records={records.filter((record) =>
                matchesFilter(record, filter),
              )}
              emptyLabel={activeFilter?.label ?? ""}
              onAction={runAction}
            />
            <AgentMandate state={state} />
          </div>

          <ActivityLedger {...state} />
        </TabsPanel>
        <TabsPanel value="governance" keepMounted className="pt-3">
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
