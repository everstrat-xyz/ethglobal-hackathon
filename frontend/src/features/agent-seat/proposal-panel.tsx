"use client";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  ANALYTICS_LABEL_CLASS,
  ANALYTICS_PANEL_CLASS,
  ANALYTICS_SECTION_CLASS,
  ANALYTICS_TITLE_CLASS,
  LEDGER_HEAD_CLASS,
} from "@/components/ui/analytics-layout";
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
  getBudget,
  getProposalCopy,
  scenarioCopy,
} from "./demo-model";
import { getStatusLabel, Mono, SourceTag, StatusMark } from "./ledger";

const signedTickFormatter = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
});

function formatSignedTick(tick: number) {
  return signedTickFormatter.format(tick);
}

const operationSummaries = {
  open: `Open a new liquidity position in the ${demoAgent.pool} ${demoAgent.fee} pool on Uniswap v3.`,
  rebalance:
    "Replace the DAO’s existing liquidity position with a new price range.",
  close:
    "Close the liquidity position and return the assets to the DAO treasury.",
  collect:
    "Send accrued fees to the DAO treasury and keep the liquidity position open.",
} satisfies Record<DemoState["operation"], string>;

function isSubmitted({ proposal }: DemoState) {
  return (
    proposal !== "draft" && proposal !== "invalid" && proposal !== "unattested"
  );
}

function hasProposedRange({ operation }: DemoState) {
  return operation === "open" || operation === "rebalance";
}

function ProposalTechnicalSummary({ operation }: Pick<DemoState, "operation">) {
  const pool = `${demoAgent.pool} ${demoAgent.fee} pool on Uniswap v3`;
  const range = (
    <>
      <Mono>{formatSignedTick(demoRange.lower)}</Mono> to{" "}
      <Mono>{formatSignedTick(demoRange.upper)}</Mono>
    </>
  );
  const inputs = (
    <>
      Maximum input <Mono>{formatWeth(demoOperations[operation].cost)}</Mono>{" "}
      WETH and <Mono>40</Mono> USDC. Position recipient: DAO treasury.
    </>
  );
  const existing = (
    <>Funds recipient: DAO treasury. Position owner: {demoAgent.dao}.</>
  );
  const summaries: Record<DemoState["operation"], ReactNode> = {
    open: (
      <>
        Open a position in the {pool} across ticks {range}. {inputs}
      </>
    ),
    rebalance: (
      <>
        Replace position <Mono>#392</Mono> (ticks <Mono>191,400–192,600</Mono>)
        in the {pool} with ticks {range}. {inputs}
      </>
    ),
    close: (
      <>
        Existing position <Mono>#392</Mono> in the {pool}. Withdraw liquidity,
        collect the assets and burn the empty position NFT. {existing}
      </>
    ),
    collect: (
      <>
        Existing position <Mono>#392</Mono> in the {pool}. Transfer accrued fees
        to the DAO and keep the position open. {existing}
      </>
    ),
  };

  return <p className="max-w-[68ch] leading-5">{summaries[operation]}</p>;
}

function AxisLabel({ tick, name }: { tick: number; name: string }) {
  return (
    <>
      <dt className={LEDGER_HEAD_CLASS}>{name}</dt>
      <dd className="font-mono text-xs leading-4 tabular-nums">
        {formatSignedTick(tick)}
      </dd>
    </>
  );
}

function ProposalRange({ volatile }: { volatile: boolean }) {
  const { lower, upper, spot, volatileSpot, twap } = demoRange;
  const spotTick = volatile ? volatileSpot : spot;
  const spotPosition = `${((spotTick - lower) / (upper - lower)) * 100}%`;

  return (
    <figure className="grid gap-x-5 gap-y-3 px-3 pb-3 @2xl:grid-cols-2">
      <div className="min-w-0">
        <figcaption className={LEDGER_HEAD_CLASS}>Proposed range</figcaption>
        <div
          aria-hidden="true"
          className="relative mt-1 h-2 rounded-full bg-surface-strong"
        >
          <span className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground" />
          <span className="absolute inset-y-0 left-0 w-px bg-foreground" />
          <span
            className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground"
            style={{ left: spotPosition }}
          />
          <span className="absolute inset-y-0 right-0 w-px bg-foreground" />
        </div>
        <dl className="relative h-8">
          <div className="absolute left-0">
            <AxisLabel tick={lower} name="lower" />
          </div>
          <div
            className="absolute flex -translate-x-1/2 flex-col items-center"
            style={{ left: spotPosition }}
          >
            <AxisLabel tick={spotTick} name="spot" />
          </div>
          <div className="absolute right-0 text-right">
            <AxisLabel tick={upper} name="upper" />
          </div>
        </dl>
      </div>
      <p className="flex flex-wrap content-end justify-end gap-x-4 gap-y-0.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
        <span>width {formatTicks(upper - lower)} ticks</span>
        <span className={cn(volatile && "text-error-ink")}>
          spot − TWAP {formatSignedTick(spotTick - twap)} (limit ±
          {demoMandate.spotTolerance})
        </span>
        <span>
          {demoMandate.twapMinutes} min TWAP {formatSignedTick(twap)}
        </span>
      </p>
    </figure>
  );
}

function Fact({
  label,
  source,
  numeric = true,
  children,
}: {
  label: string;
  source: "CHAIN" | "METER" | "DEMO";
  numeric?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 p-2.5">
      <dt className={LEDGER_HEAD_CLASS}>{label}</dt>
      <dd
        className={cn(
          "flex flex-wrap items-baseline gap-x-1",
          numeric && "justify-end text-right tabular-nums",
        )}
      >
        {children}
        <SourceTag source={source} />
      </dd>
    </div>
  );
}

function FactStrip({ state }: { state: DemoState }) {
  const { remaining, executions } = getBudget(state);
  const { cost } = demoOperations[state.operation];
  const { vetoWindow } = scenarioCopy[state.proposal];
  const spendable = canAct(state).pending || state.proposal === "draft";
  const after = spendable ? remaining - cost : remaining;

  return (
    <div className={ANALYTICS_SECTION_CLASS}>
      <dl className="grid grid-cols-2 @lg:grid-cols-3">
        <Fact label="State" source="CHAIN" numeric={false}>
          {getStatusLabel(getProposalCopy(state))}
        </Fact>
        <Fact label="Budget impact" source="CHAIN">
          <Mono>{formatWeth(cost)} WETH</Mono>
        </Fact>
        <Fact label="Remaining after" source="METER">
          {after < 0 ? (
            <Mono className="text-error-ink">
              short {formatWeth(-after)} WETH
            </Mono>
          ) : (
            <Mono>{formatWeth(after)} WETH</Mono>
          )}
        </Fact>
        <Fact label="Executions" source="METER">
          <Mono>
            {executions} of {demoMandate.maxExecutions}
          </Mono>
        </Fact>
        <Fact label="Cooldown" source="METER">
          <Mono>
            {state.proposal === "cooldown" ? "active · " : ""}
            {demoMandate.minGapMinutes} min gap
          </Mono>
        </Fact>
        <Fact label="Veto window" source="DEMO">
          <Mono>
            {state.proposal === "review" ? `${vetoWindow} left` : vetoWindow}
          </Mono>
        </Fact>
      </dl>
      {hasProposedRange(state) ? (
        <ProposalRange volatile={state.proposal === "blocked"} />
      ) : null}
    </div>
  );
}

function ProposalActions({
  state,
  onAction,
}: {
  state: DemoState;
  onAction: (action: DemoAction) => void;
}) {
  const allowed = canAct(state);
  if (
    !allowed.execute &&
    !allowed["fast-forward"] &&
    !allowed.veto &&
    !allowed.submit
  ) {
    return null;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {allowed.execute ? (
        <ConfirmDemoAction
          action="execute"
          onConfirm={() => onAction("execute")}
        />
      ) : null}
      {allowed["fast-forward"] ? (
        <Button
          type="button"
          variant="brand"
          onClick={() => onAction("fast-forward")}
        >
          Fast-forward review
        </Button>
      ) : null}
      {allowed.veto ? (
        <ConfirmDemoAction action="veto" onConfirm={() => onAction("veto")} />
      ) : null}
      {allowed.submit ? (
        <Button
          type="button"
          variant="brand"
          onClick={() => onAction("submit")}
        >
          Simulate agent submission
        </Button>
      ) : null}
    </div>
  );
}

function ProposalRecord({
  state,
  onAction,
}: {
  state: DemoState;
  onAction: (action: DemoAction) => void;
}) {
  const copy = getProposalCopy(state);
  const operation = demoOperations[state.operation];
  const submitted = isSubmitted(state);

  return (
    <article
      className={cn(
        ANALYTICS_PANEL_CLASS,
        "@container flex flex-col gap-5 p-5 sm:p-6",
      )}
    >
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className={ANALYTICS_LABEL_CLASS}>
            {submitted ? `Proposal #${demoAgent.proposalId}` : "Draft proposal"}
          </span>
          <StatusMark kind={copy.mark}>{getStatusLabel(copy)}</StatusMark>
        </div>
        <h2 className={ANALYTICS_TITLE_CLASS}>{operation.title}</h2>
        <p className="mt-1 leading-6 text-muted-foreground">
          {operationSummaries[state.operation]}
        </p>
        <p className="mt-3">
          <span className="text-muted-foreground">WETH budget impact</span>{" "}
          <span className="font-semibold tabular-nums">
            {formatWeth(operation.cost)} WETH
          </span>
        </p>
      </div>

      <div className={cn(ANALYTICS_SECTION_CLASS, "flex flex-col gap-3 p-4")}>
        <div aria-live="polite">
          <p className="text-base leading-snug font-semibold">{copy.heading}</p>
          <p className="mt-0.5 leading-6 text-muted-foreground">
            {copy.detail}
          </p>
        </div>
        <ProposalActions state={state} onAction={onAction} />
      </div>

      <Collapsible>
        <CollapsibleTrigger
          render={
            <Button type="button" variant="ghost" className="group -ml-2" />
          }
        >
          Proposal details
          <ChevronDownIcon
            aria-hidden="true"
            className="transition-transform group-data-open:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="grid gap-3 pt-3">
            <FactStrip state={state} />
            <ProposalTechnicalSummary operation={state.operation} />
            {submitted ? (
              <p className="text-xs leading-5 text-muted-foreground">
                Submitted by Agent Seat · {demoAgent.submittedAt} · block{" "}
                {formatTicks(demoAgent.submittedBlock)}
              </p>
            ) : null}
            {state.proposal === "executed" ? (
              <p className="font-mono text-xs [overflow-wrap:anywhere]">
                Simulated receipt → {operation.receipt}
              </p>
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </article>
  );
}

export function ProposalPanel({
  state,
  onClearFilter,
  onAction,
}: {
  state: DemoState | null;
  onClearFilter: () => void;
  onAction: (action: DemoAction) => void;
}) {
  return (
    <section aria-label="Proposals" className="min-w-0">
      {state ? (
        <ProposalRecord state={state} onAction={onAction} />
      ) : (
        <div
          className={cn(
            ANALYTICS_PANEL_CLASS,
            "flex flex-col items-start gap-3 p-5 sm:p-6",
          )}
        >
          <h2 className={ANALYTICS_TITLE_CLASS}>No matching proposals</h2>
          <Button type="button" variant="outline" onClick={onClearFilter}>
            Show all proposals
          </Button>
        </div>
      )}
    </section>
  );
}
