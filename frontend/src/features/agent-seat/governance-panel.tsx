"use client";

import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@ui-sdk/react/accordion";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import {
  ANALYTICS_PANEL_CLASS,
  ANALYTICS_SECTION_CLASS,
} from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConfirmDemoAction } from "./demo-controls";
import type { DemoRole, DemoState } from "./demo-model";
import { PanelHeader, type StatusKind, StatusMark } from "./ledger";

const changes = {
  mandate: {
    title: "Increase agent budget",
    detail: "Raise the WETH budget per window to 0.150 WETH.",
    call: "ExecMeter.setBudget",
  },
  grant: {
    title: "Grant agent seat",
    detail:
      "Register the agent’s wallet and signing key, then activate the mandate.",
    call: "IdentityRegistry.setAgentWallet · AgentSeat.setAgentKeys",
  },
  resume: {
    title: "Resume agent",
    detail: "Lift the guardian pause on Agent Seat.",
    call: "GuardianRelay.unpause",
  },
  rotate: {
    title: "Rotate agent keys",
    detail: "Advance the signing key epoch and register a replacement key.",
    call: "AgentSeat.setAgentKeys",
  },
  revoke: {
    title: "Revoke agent seat",
    detail: "Pause the agent and withdraw its registered signing capability.",
    call: "IdentityRegistry.unsetAgentWallet",
  },
  guardians: {
    title: "Update guardians",
    detail: "Rotate one guardian and keep the two-of-three multisig threshold.",
    call: "Multisig.addAddresses / removeAddresses",
  },
  addStrategy: {
    title: "Add strategy",
    detail: "Register a sample strategy through the DAO proposal pipeline.",
    call: "StrategyManager.addStrategy",
  },
  removeStrategy: {
    title: "Remove strategy",
    detail:
      "Remove a sample strategy whose holdings are within the allowed residual balance.",
    call: "StrategyManager.removeStrategy",
  },
  forceRemoveStrategy: {
    title: "Force-remove strategy",
    detail:
      "Use the DAO’s emergency strategy removal path for a sample illiquid strategy.",
    call: "StrategyManager.forceRemoveStrategy",
  },
} as const;

export type GovernanceAction = keyof typeof changes;

const changeKeys = Object.keys(changes) as GovernanceAction[];

export function applyGovernance(
  state: DemoState,
  action: GovernanceAction,
): DemoState {
  switch (action) {
    case "mandate":
      return { ...state, budget: 150 };
    case "grant":
      return {
        ...state,
        revoked: false,
        paused: false,
        keyEpoch: state.keyEpoch + 1,
      };
    case "resume":
      return { ...state, paused: state.revoked };
    case "rotate":
      return { ...state, keyEpoch: state.keyEpoch + 1 };
    case "revoke":
      return { ...state, revoked: true, paused: true };
    case "guardians":
    case "addStrategy":
    case "removeStrategy":
    case "forceRemoveStrategy":
      return state;
  }
}

const initialApproval = {
  guardians: [] as number[],
  waited: false,
  executed: false,
};

export function GovernancePanel({
  role,
  onApply,
  revoked,
}: {
  role: DemoRole;
  onApply: (action: GovernanceAction) => void;
  revoked: boolean;
}) {
  const [action, setAction] = useState<GovernanceAction>("mandate");
  const [approval, setApproval] = useState(initialApproval);
  const signed = approval.guardians.length >= 2;
  const ready = signed && approval.waited;
  const change = changes[action];
  const stage = approval.executed
    ? "Executed"
    : ready
      ? "Executable"
      : signed
        ? "In timelock"
        : "Awaiting approvals";
  const stageKind: StatusKind = approval.executed
    ? "done"
    : ready
      ? "ready"
      : "pending";
  const stages = [
    {
      title: "Multisig approval",
      detail: `${approval.guardians.length} of 2 approvals`,
      current: !signed,
    },
    {
      title: "Timelock",
      detail: approval.waited ? "Elapsed" : "10 min",
      current: signed && !approval.waited,
    },
    {
      title: "DAO execution",
      detail: approval.executed ? "Applied in demo" : "After timelock",
      current: ready && !approval.executed,
    },
  ];

  function sign(guardian: number) {
    if (role !== "guardian") return;
    setApproval((current) =>
      current.guardians.length >= 2 || current.guardians.includes(guardian)
        ? current
        : { ...current, guardians: [...current.guardians, guardian] },
    );
  }

  function select(next: GovernanceAction | undefined) {
    if (next === undefined || next === action) return;
    setAction(next);
    setApproval(initialApproval);
  }

  return (
    <section
      aria-labelledby="governance-heading"
      className={ANALYTICS_PANEL_CLASS}
    >
      <PanelHeader
        id="governance-heading"
        title="DAO changes"
        note="Choose a change to simulate"
      />
      <Accordion
        aria-label="DAO proposal changes"
        value={[action]}
        onValueChange={(next) => select(next[0] as GovernanceAction)}
        className="divide-y divide-border px-5 pb-3 sm:px-6"
      >
        {changeKeys.map((key) => {
          const row = changes[key];
          const selected = key === action;

          return (
            <AccordionItem key={key} value={key}>
              <AccordionHeader>
                <AccordionTrigger className="group flex w-full flex-wrap items-center justify-between gap-2 rounded-md py-3 text-left hover:bg-hover">
                  <span className="font-semibold">{row.title}</span>
                  <span className="ml-auto flex items-center gap-2">
                    {selected ? (
                      <StatusMark kind={stageKind}>{stage}</StatusMark>
                    ) : null}
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-data-open:rotate-180"
                    />
                  </span>
                </AccordionTrigger>
              </AccordionHeader>
              <AccordionPanel className="pb-4">
                <div
                  className={cn(
                    ANALYTICS_SECTION_CLASS,
                    "flex flex-col gap-3 p-4",
                  )}
                >
                  <p className="leading-6">{row.detail}</p>
                  <ol
                    aria-label="Governance stages"
                    className="grid gap-3 sm:grid-cols-3"
                  >
                    {stages.map(({ title, detail, current }) => (
                      <li
                        key={title}
                        aria-current={current ? "step" : undefined}
                      >
                        <span className="block font-medium">{title}</span>
                        <span className="text-xs text-muted-foreground">
                          {detail}
                        </span>
                      </li>
                    ))}
                  </ol>

                  {!signed ? (
                    <div className="flex flex-col gap-2 border-t border-border pt-3">
                      <p className="text-muted-foreground">
                        {role === "guardian"
                          ? "Simulate approvals from any two distinct guardians."
                          : "Choose the Guardian view to simulate multisig approvals."}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {[1, 2, 3].map((guardian) => (
                          <Button
                            key={guardian}
                            type="button"
                            variant="outline"
                            disabled={
                              role !== "guardian" ||
                              approval.guardians.includes(guardian)
                            }
                            onClick={() => sign(guardian)}
                          >
                            {approval.guardians.includes(guardian)
                              ? `Guardian ${guardian} approved`
                              : `Approve as Guardian ${guardian}`}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {signed && !approval.waited ? (
                    <div className="border-t border-border pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setApproval((value) => ({ ...value, waited: true }))
                        }
                      >
                        Fast-forward timelock
                      </Button>
                    </div>
                  ) : null}
                  {ready && !approval.executed ? (
                    <div className="border-t border-border pt-3">
                      <ConfirmDemoAction
                        action="governance"
                        disabled={revoked && action === "resume"}
                        onConfirm={() => {
                          if (
                            !ready ||
                            approval.executed ||
                            (revoked && action === "resume")
                          )
                            return;
                          onApply(action);
                          setApproval((value) => ({
                            ...value,
                            executed: true,
                          }));
                        }}
                      />
                      {revoked && action === "resume" ? (
                        <p className="mt-2 text-muted-foreground">
                          The seat must be granted again before the agent can
                          resume.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {approval.executed ? (
                    <div
                      aria-live="polite"
                      className="border-t border-border pt-3"
                    >
                      <p className="font-semibold">DAO proposal executed</p>
                      <p className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
                        Simulated receipt · {change.call}
                      </p>
                    </div>
                  ) : null}
                  <details className="text-xs text-muted-foreground">
                    <summary className="w-fit rounded-sm py-1 font-medium">
                      Contract call
                    </summary>
                    <p className="mt-1 font-mono [overflow-wrap:anywhere]">
                      Proposal #4 · {row.call}
                    </p>
                  </details>
                </div>
              </AccordionPanel>
            </AccordionItem>
          );
        })}
      </Accordion>
    </section>
  );
}
