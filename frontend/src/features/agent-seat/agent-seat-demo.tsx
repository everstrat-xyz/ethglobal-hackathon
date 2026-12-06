"use client";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import {
  ChevronDownIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useState } from "react";
import {
  ANALYTICS_CONTAINER_CLASS,
  ANALYTICS_PANEL_CLASS,
  ANALYTICS_SECTION_CLASS,
} from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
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
import { LiveGovernance } from "./live/live-governance";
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

const tabClass =
  "flex min-h-10 flex-1 items-center justify-center rounded-full px-2 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground data-selected:bg-brand data-selected:text-brand-foreground sm:flex-none sm:px-4 sm:text-sm sm:whitespace-nowrap";

const filterClass =
  "rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground data-pressed:bg-brand data-pressed:text-brand-foreground";

export function AgentSeatDemo() {
  const [state, setState] = useState(initialDemoState);
  const [resetCount, setResetCount] = useState(0);
  const [tab, setTab] = useState("live");
  const [filter, setFilter] = useState<LedgerFilter>("all");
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
        "pt-5 pb-10 text-sm sm:pt-8 md:pb-16",
      )}
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3 sm:mb-8">
        <div>
          <h1 className="text-4xl leading-none font-semibold tracking-[-0.05em] sm:text-5xl">
            Agent Seat
          </h1>
          <p className="mt-2 max-w-[54ch] text-base leading-6 text-muted-foreground">
            Review agent proposals and vote on governance for {demoAgent.dao}.
          </p>
        </div>
        <Badge variant="outline" className="mt-1 bg-card">
          {tab === "live" ? "Live Sepolia" : `${demoAgent.network} simulation`}
        </Badge>
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next !== null) setTab(next);
        }}
      >
        <Collapsible>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <TabsList
              aria-label="Agent Seat workflow"
              className="flex w-full rounded-full bg-surface-strong p-1 sm:w-fit"
            >
              <TabsTab value="live" className={tabClass}>
                DAO governance
              </TabsTab>
              <TabsTab value="proposals" className={tabClass}>
                Agent demo
              </TabsTab>
              <TabsTab value="governance" className={tabClass}>
                Governance demo
              </TabsTab>
            </TabsList>
            <div
              className={cn(
                "flex w-full flex-wrap items-end gap-2 sm:w-auto",
                tab === "live" && "hidden",
              )}
            >
              <DemoSelect
                label="View as"
                className="min-w-[7rem] flex-1 sm:flex-none"
                items={roleOptions}
                value={state.role}
                onChange={(role) =>
                  setState((current) => ({ ...current, role }))
                }
              />
              <CollapsibleTrigger
                render={
                  <Button type="button" variant="outline" className="group" />
                }
              >
                <SlidersHorizontalIcon aria-hidden="true" />
                Demo settings
                <ChevronDownIcon
                  aria-hidden="true"
                  className="transition-transform group-data-open:rotate-180"
                />
              </CollapsibleTrigger>
            </div>
          </div>
          <CollapsiblePanel className={tab === "live" ? "hidden" : undefined}>
            <div
              className={cn(
                ANALYTICS_SECTION_CLASS,
                "mt-3 flex flex-wrap items-end gap-3 p-3 sm:p-4",
              )}
            >
              {tab === "proposals" ? (
                <>
                  <DemoSelect
                    label="Operation"
                    className="flex-[1_1_10rem]"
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
                    className="flex-[1_1_10rem]"
                    items={availableScenarios}
                    value={state.proposal}
                    onChange={(proposal) => {
                      setState((current) => ({ ...current, proposal }));
                    }}
                  />
                  <ToggleGroup
                    aria-label="Filter proposals by status"
                    value={[filter]}
                    onValueChange={([next]) => {
                      if (next !== undefined) setFilter(next);
                    }}
                    deselectable={false}
                    className="flex min-h-9 flex-wrap items-center gap-1"
                  >
                    {filters.map(({ value, label }) => (
                      <Toggle key={value} value={value} className={filterClass}>
                        {label}
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="ml-auto"
                onClick={() => {
                  setState(initialDemoState);
                  setTab("proposals");
                  setFilter("all");
                  setResetCount((count) => count + 1);
                }}
              >
                <RotateCcwIcon aria-hidden="true" />
                Reset demo
              </Button>
            </div>
          </CollapsiblePanel>
        </Collapsible>

        <TabsPanel value="live" keepMounted className="pt-4 sm:pt-5">
          <LiveGovernance active={tab === "live"} />
        </TabsPanel>
        <TabsPanel
          value="proposals"
          className="flex flex-col gap-4 pt-4 sm:gap-5 sm:pt-5"
        >
          {state.role === "guardian" ? (
            <div
              className={cn(
                ANALYTICS_PANEL_CLASS,
                "flex flex-wrap items-center justify-between gap-3 px-5 py-3",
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

          <div className="grid items-start gap-4 sm:gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
            <ProposalPanel
              state={matchesFilter(state, filter) ? state : null}
              onClearFilter={() => setFilter("all")}
              onAction={runAction}
            />
            <AgentMandate state={state} />
          </div>

          <ActivityLedger {...state} />
        </TabsPanel>
        <TabsPanel value="governance" keepMounted className="pt-4 sm:pt-5">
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
