"use client";

import {
  CheckIcon,
  Clock3Icon,
  FastForwardIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";
import { ANALYTICS_CARD_CLASS } from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConfirmDemoAction, DemoSelect } from "./demo-controls";
import type { DemoRole, DemoState } from "./demo-model";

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

const changeOptions = (Object.keys(changes) as GovernanceAction[]).map(
  (value) => ({
    value,
    label: changes[value].title,
  }),
);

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
      ? "Ready to execute"
      : signed
        ? "In timelock"
        : "Awaiting approvals";
  const stages = [
    {
      title: "Multisig approval",
      detail: `${approval.guardians.length} of 2 approvals`,
      complete: signed,
      icon: ShieldCheckIcon,
    },
    {
      title: "Timelock",
      detail: approval.waited ? "Elapsed" : "10 min",
      complete: approval.waited,
      icon: Clock3Icon,
    },
    {
      title: "DAO execution",
      detail: approval.executed ? "Applied in demo" : "After timelock",
      complete: approval.executed,
      icon: FastForwardIcon,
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

  return (
    <section
      aria-labelledby="governance-heading"
      className={cn(ANALYTICS_CARD_CLASS, "flex flex-col gap-5 p-4 sm:p-6")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs text-muted-foreground">
            Human proposal #4
          </p>
          <h2
            id="governance-heading"
            className="mt-1 text-[26px] leading-tight font-semibold tracking-[-0.04em] sm:text-[30px]"
          >
            {change.title}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {change.detail}
          </p>
        </div>
        <Badge variant={approval.executed || ready ? "success" : "outline"}>
          {stage}
        </Badge>
      </div>

      <div className="sm:max-w-72">
        <DemoSelect
          label="Governance action"
          items={changeOptions}
          value={action}
          onChange={(next) => {
            setAction(next);
            setApproval(initialApproval);
          }}
        />
      </div>

      <ol aria-label="Governance stages" className="grid gap-2 sm:grid-cols-3">
        {stages.map(({ title, detail, complete, icon: Icon }) => (
          <li
            key={title}
            className="flex items-start gap-2.5 rounded-2xl bg-surface-soft p-3.5"
          >
            {complete ? (
              <CheckIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-success-ink"
              />
            ) : (
              <Icon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
            )}
            <div>
              <p className="text-sm font-semibold">{title}</p>
              <p className="text-xs text-muted-foreground">{detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {!signed ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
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
                className="h-10 rounded-full"
                disabled={
                  role !== "guardian" || approval.guardians.includes(guardian)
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
        <div>
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-full"
            onClick={() =>
              setApproval((current) => ({ ...current, waited: true }))
            }
          >
            <FastForwardIcon aria-hidden="true" />
            Fast-forward timelock
          </Button>
        </div>
      ) : null}
      {ready && !approval.executed ? (
        <div>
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
              setApproval((current) => ({ ...current, executed: true }));
            }}
          />
          {revoked && action === "resume" ? (
            <p className="mt-2 text-sm text-muted-foreground">
              The seat must be granted again before the agent can resume.
            </p>
          ) : null}
        </div>
      ) : null}
      {approval.executed ? (
        <div
          aria-live="polite"
          className="rounded-2xl border border-success-border bg-success-surface px-4 py-3 text-success-ink"
        >
          <p className="text-sm font-semibold">DAO proposal executed</p>
          <p className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
            Simulated receipt · {change.call}
          </p>
        </div>
      ) : null}
    </section>
  );
}
