"use client";

import type { ReactNode } from "react";
import {
  ANALYTICS_PANEL_CLASS,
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
import {
  getStatusLabel,
  Mono,
  PanelHeader,
  SourceTag,
  StatusMark,
} from "./ledger";

const signedTickFormatter = new Intl.NumberFormat("en-US", {
  signDisplay: "exceptZero",
});

function formatSignedTick(tick: number) {
  return signedTickFormatter.format(tick);
}

const columns = [
  { label: "Status", width: "w-[116px]" },
  { label: "Proposal", width: "" },
  { label: "Range", width: "w-[176px]" },
  { label: "Budget", width: "w-[148px]" },
  { label: "Window", width: "w-[108px]" },
  { label: "Actions", width: "w-[160px]" },
];

const cellClass = "block min-w-0 px-2.5 py-2.5 align-top @[860px]:table-cell";
const numericCellClass = cn(cellClass, "text-right tabular-nums");
const subValueClass =
  "block font-mono text-xs leading-5 text-muted-foreground tabular-nums";
const actionClass = "h-7 w-full px-2 text-xs narrow:min-h-11";

function isSubmitted({ proposal }: DemoState) {
  return (
    proposal !== "draft" && proposal !== "invalid" && proposal !== "unattested"
  );
}

function hasProposedRange({ operation }: DemoState) {
  return operation === "open" || operation === "rebalance";
}

function ProposalSummary({ operation }: Pick<DemoState, "operation">) {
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
      <dd className="font-mono text-xs leading-4 tabular-nums">
        {formatSignedTick(tick)}
      </dd>
      <dt className={LEDGER_HEAD_CLASS}>{name}</dt>
    </>
  );
}

function ProposalRange({ volatile }: { volatile: boolean }) {
  const { lower, upper, spot, volatileSpot, twap } = demoRange;
  const spotTick = volatile ? volatileSpot : spot;
  const spotPosition = `${((spotTick - lower) / (upper - lower)) * 100}%`;

  return (
    <figure className="grid gap-x-5 gap-y-1 px-2.5 pb-2.5 @[860px]:grid-cols-2">
      <div className="min-w-0">
        <figcaption className={LEDGER_HEAD_CLASS}>Proposed range</figcaption>
        <div aria-hidden="true" className="relative mt-1 h-2 dark:bg-border">
          <span className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground dark:h-0.5 dark:-translate-y-1/2 dark:bg-foreground/70" />
          <span className="absolute inset-y-0 left-0 w-px bg-foreground dark:bg-foreground/70" />
          <span
            className="absolute inset-y-0 w-px -translate-x-1/2 bg-foreground dark:w-0.5 dark:bg-brand"
            style={{ left: spotPosition }}
          />
          <span className="absolute inset-y-0 right-0 w-px bg-foreground dark:bg-foreground/70" />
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
    <div className="border-t border-border">
      <dl className="grid grid-cols-2 @lg:grid-cols-3 @[860px]:grid-cols-6">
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

  return (
    <div className="ml-auto flex w-[140px] flex-col gap-1 narrow:w-full">
      {allowed.pending ? (
        <>
          <ConfirmDemoAction
            action="execute"
            className={actionClass}
            disabled={!allowed.execute}
            onConfirm={() => onAction("execute")}
          />
          {allowed["fast-forward"] ? (
            <Button
              type="button"
              variant="outline"
              className={actionClass}
              onClick={() => onAction("fast-forward")}
            >
              Fast-forward review
            </Button>
          ) : null}
          {allowed.veto ? (
            <ConfirmDemoAction
              action="veto"
              className={actionClass}
              onConfirm={() => onAction("veto")}
            />
          ) : null}
        </>
      ) : null}
      {state.proposal === "draft" ? (
        <Button
          type="button"
          variant="brand"
          className={cn(actionClass, "h-auto min-h-7 py-1 whitespace-normal")}
          disabled={!allowed.submit}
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
  const { remaining } = getBudget(state);
  const { vetoWindow } = scenarioCopy[state.proposal];
  const { lower, upper } = demoRange;

  return (
    <tbody className="block @[860px]:table-row-group">
      <tr className="grid grid-cols-2 @[860px]:table-row">
        <td className={cn(cellClass, "col-span-2")}>
          <StatusMark kind={copy.mark}>{getStatusLabel(copy)}</StatusMark>
        </td>
        <td className={cn(cellClass, "col-span-2")}>
          <h3
            id="proposal-heading"
            className="flex flex-wrap items-baseline gap-x-2 leading-5 font-semibold"
          >
            <Mono className="font-normal text-muted-foreground">
              {submitted ? `#${demoAgent.proposalId}` : "Draft"}
            </Mono>
            {operation.title}
          </h3>
          <p className="leading-5">
            {demoAgent.pool} {demoAgent.fee} pool on Uniswap v3
          </p>
          <p className="font-mono text-[11px] leading-4 text-muted-foreground tabular-nums">
            By Agent Seat ·{" "}
            {submitted
              ? `#${demoAgent.proposalId} · ${demoAgent.submittedAt} · block ${formatTicks(demoAgent.submittedBlock)}`
              : "not submitted · block not recorded"}
          </p>
        </td>
        <td className={numericCellClass}>
          {hasProposedRange(state) ? (
            <>
              <Mono className="block leading-5">
                {formatSignedTick(lower)} → {formatSignedTick(upper)}
              </Mono>
              <span className={subValueClass}>
                {formatTicks(upper - lower)} ticks
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
        <td className={numericCellClass}>
          <Mono className="block leading-5">
            {formatWeth(operation.cost)} WETH
          </Mono>
          <span className={subValueClass}>
            of {formatWeth(remaining)} remaining
          </span>
        </td>
        <td className={cn(numericCellClass, "col-span-2")}>
          <Mono className="block leading-5">{vetoWindow}</Mono>
          {state.proposal === "review" ? (
            <span className={subValueClass}>veto open</span>
          ) : null}
        </td>
        <td className={cn(cellClass, "col-span-2")}>
          <ProposalActions state={state} onAction={onAction} />
        </td>
      </tr>
      <tr className="block @[860px]:table-row">
        <td colSpan={columns.length} className="block p-0 @[860px]:table-cell">
          <FactStrip state={state} />
          <div className="grid gap-x-5 gap-y-2 border-t border-border p-2.5 @[860px]:grid-cols-2">
            <ProposalSummary operation={state.operation} />
            <div aria-live="polite">
              <p className="leading-5 font-semibold">{copy.heading}</p>
              <p className="leading-5 text-muted-foreground">{copy.detail}</p>
              {state.proposal === "executed" ? (
                <p className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
                  Simulated receipt → {operation.receipt}
                </p>
              ) : null}
            </div>
          </div>
        </td>
      </tr>
    </tbody>
  );
}

export function ProposalPanel({
  records,
  emptyLabel,
  onAction,
}: {
  records: DemoState[];
  emptyLabel: string;
  onAction: (action: DemoAction) => void;
}) {
  return (
    <section
      aria-labelledby="proposals-heading"
      className={cn(ANALYTICS_PANEL_CLASS, "@container")}
    >
      <PanelHeader
        id="proposals-heading"
        title="Proposals"
        note="Sample data · source tags show where each value would be read"
      />
      <table
        aria-labelledby="proposals-heading"
        className="block w-full border-collapse text-left @[860px]:table @[860px]:table-fixed"
      >
        <thead className="hidden @[860px]:table-header-group">
          <tr className="border-b border-border">
            {columns.map(({ label, width }) => (
              <th
                key={label}
                scope="col"
                className={cn(LEDGER_HEAD_CLASS, "p-2.5", width)}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {records.length > 0 ? (
          records.map((record) => (
            <ProposalRecord
              key={demoAgent.proposalId}
              state={record}
              onAction={onAction}
            />
          ))
        ) : (
          <tbody className="block @[860px]:table-row-group">
            <tr className="block @[860px]:table-row">
              <td
                colSpan={columns.length}
                className={cn(
                  LEDGER_HEAD_CLASS,
                  "block p-2.5 @[860px]:table-cell",
                )}
              >
                0 {emptyLabel}
              </td>
            </tr>
          </tbody>
        )}
      </table>
    </section>
  );
}
