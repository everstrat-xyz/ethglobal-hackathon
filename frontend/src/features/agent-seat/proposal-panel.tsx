"use client";

import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  Clock3Icon,
  FastForwardIcon,
  MinusCircleIcon,
} from "lucide-react";
import { ANALYTICS_CARD_CLASS } from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConfirmDemoAction } from "./demo-controls";
import {
  canAct,
  type DemoAction,
  type DemoState,
  demoAgent,
  demoMandate,
  demoOperations,
  demoRange,
  formatTicks,
  formatWeth,
  getProposalCopy,
} from "./demo-model";

const toneStyles = {
  success: {
    icon: CheckCircle2Icon,
    colors: "border-success-border bg-success-surface text-success-ink",
  },
  warning: {
    icon: Clock3Icon,
    colors: "border-warning-border bg-warning-surface text-warning-ink",
  },
  error: {
    icon: CircleAlertIcon,
    colors: "border-error-border bg-error-surface text-error-ink",
  },
  neutral: {
    icon: MinusCircleIcon,
    colors: "border-border bg-surface-soft text-muted-foreground",
  },
} as const;

function ProposalRange({ volatile }: { volatile: boolean }) {
  const { lower, upper, spot, volatileSpot, twap } = demoRange;
  const spotTick = volatile ? volatileSpot : spot;
  const spotPosition = ((spotTick - lower) / (upper - lower)) * 100;

  return (
    <figure className="rounded-2xl bg-surface-soft px-4 py-4 sm:px-5">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-medium">Proposed range</span>
        <span className="font-mono text-xs text-muted-foreground">
          {formatTicks(upper - lower)} ticks
        </span>
      </figcaption>
      <div
        aria-hidden="true"
        className="relative my-4 h-2 rounded-full bg-brand"
      >
        <span
          className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-foreground"
          style={{ left: `${spotPosition}%` }}
        />
      </div>
      <dl className="grid grid-cols-3 gap-1 font-mono text-[11px] leading-5 tabular-nums sm:text-xs">
        <div>
          <dt className="font-sans text-muted-foreground">Lower tick</dt>
          <dd>{formatTicks(lower)}</dd>
        </div>
        <div className="text-center">
          <dt className="font-sans text-muted-foreground">Spot tick</dt>
          <dd className="font-semibold">{formatTicks(spotTick)}</dd>
        </div>
        <div className="text-right">
          <dt className="font-sans text-muted-foreground">Upper tick</dt>
          <dd>{formatTicks(upper)}</dd>
        </div>
      </dl>
      <p className="sr-only">
        {demoMandate.twapMinutes}-minute TWAP tick: {formatTicks(twap)}.
      </p>
    </figure>
  );
}

export function ProposalPanel({
  state,
  onAction,
}: {
  state: DemoState;
  onAction: (action: DemoAction) => void;
}) {
  const allowed = canAct(state);
  const copy = getProposalCopy(state);
  const operation = demoOperations[state.operation];
  const { icon: StatusIcon, colors } = toneStyles[copy.tone];

  return (
    <section
      aria-labelledby="proposal-heading"
      className={cn(
        ANALYTICS_CARD_CLASS,
        "flex flex-col gap-5 p-4 sm:gap-6 sm:p-6",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div>
          <p className="font-mono text-xs text-muted-foreground">
            {state.proposal === "draft" ||
            state.proposal === "invalid" ||
            state.proposal === "unattested"
              ? "Proposal draft"
              : `Proposal #${demoAgent.proposalId}`}
          </p>
          <h2
            id="proposal-heading"
            className="mt-1 text-[26px] leading-tight font-semibold tracking-[-0.04em] sm:text-[30px]"
          >
            {operation.title}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {demoAgent.pool} · Uniswap v3 · {demoAgent.fee}
          </p>
        </div>
        <Badge variant="outline" className={cn("px-2.5 py-1", colors)}>
          <StatusIcon aria-hidden="true" />
          {copy.label}
        </Badge>
      </div>

      {state.operation === "open" || state.operation === "rebalance" ? (
        <div>
          {state.operation === "rebalance" ? (
            <p className="mb-2 text-sm text-muted-foreground">
              Current position #392 · ticks 191,400–192,600
            </p>
          ) : null}
          <ProposalRange volatile={state.proposal === "blocked"} />
        </div>
      ) : (
        <div className="rounded-2xl bg-surface-soft px-4 py-4">
          <p className="text-sm font-semibold">Existing position #392</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {state.operation === "close"
              ? "Withdraw liquidity, collect the assets and burn the empty position NFT."
              : "Transfer accrued fees to the DAO and keep the position open."}
          </p>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">Budget impact</dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums sm:text-base">
            {formatWeth(operation.cost)} WETH
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {operation.cost ? "Max. USDC input" : "Position owner"}
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums sm:text-base">
            {operation.cost ? "40 USDC" : "Everstrat DAO"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {operation.cost ? "Position recipient" : "Funds recipient"}
          </dt>
          <dd className="mt-1 text-sm font-semibold sm:text-base">
            DAO treasury
          </dd>
        </div>
      </dl>

      <div
        aria-live="polite"
        className={cn(
          "flex items-start gap-3 rounded-2xl border px-3 py-3.5 sm:px-4",
          colors,
        )}
      >
        <StatusIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-semibold">{copy.heading}</p>
          <p className="mt-0.5 text-sm leading-5 text-foreground">
            {copy.detail}
          </p>
          {state.proposal === "executed" ? (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
              Simulated receipt{" "}
              <ArrowRightIcon aria-hidden="true" className="size-3" />{" "}
              {operation.receipt}
            </p>
          ) : null}
        </div>
      </div>

      {allowed.pending ? (
        <div className="flex flex-wrap items-center gap-2">
          <ConfirmDemoAction
            action="execute"
            disabled={!allowed.execute}
            onConfirm={() => onAction("execute")}
          />
          {allowed.veto ? (
            <ConfirmDemoAction
              action="veto"
              onConfirm={() => onAction("veto")}
            />
          ) : null}
          {allowed["fast-forward"] ? (
            <Button
              type="button"
              variant="ghost"
              className="h-10 rounded-full"
              onClick={() => onAction("fast-forward")}
            >
              <FastForwardIcon aria-hidden="true" />
              Fast-forward review
            </Button>
          ) : null}
        </div>
      ) : null}
      {state.proposal === "draft" ? (
        <div>
          <Button
            type="button"
            variant="success"
            disabled={!allowed.submit}
            className="h-10 rounded-full"
            onClick={() => onAction("submit")}
          >
            Simulate agent submission
          </Button>
        </div>
      ) : null}
    </section>
  );
}
