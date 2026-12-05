"use client";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/react/meter";
import { ChevronDownIcon, FingerprintIcon } from "lucide-react";
import {
  ANALYTICS_CARD_CLASS,
  ANALYTICS_TITLE_CLASS,
} from "@/components/ui/analytics-layout";
import { cn } from "@/lib/utils";
import {
  type DemoState,
  demoAgent,
  demoMandate,
  formatTicks,
  formatWeth,
  getBudget,
} from "./demo-model";

export function AgentMandate({ state }: { state: DemoState }) {
  const { remaining, used, executions } = getBudget(state);
  const limits = [
    { label: "Allowed pool", value: `${demoAgent.pool} · ${demoAgent.fee}` },
    {
      label: "Executions",
      value: `${executions} of ${demoMandate.maxExecutions} used`,
    },
    {
      label: "Between executions",
      value: `${demoMandate.minGapMinutes} min minimum`,
    },
    {
      label: "Range width",
      value: `${formatTicks(demoMandate.minWidth)}–${formatTicks(demoMandate.maxWidth)} ticks`,
    },
    { label: "Veto window", value: `${demoMandate.vetoWindowMinutes} min` },
  ];

  return (
    <aside
      aria-labelledby="mandate-heading"
      className={cn(ANALYTICS_CARD_CLASS, "p-4 sm:p-6")}
    >
      <h2 id="mandate-heading" className={ANALYTICS_TITLE_CLASS}>
        Agent mandate
      </h2>
      <div className="mt-4 rounded-2xl bg-surface-soft p-4">
        <p className="text-xs font-medium text-muted-foreground">
          Budget remaining
        </p>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-1.5 leading-none">
          <strong className="text-[clamp(2rem,4vw,2.65rem)] font-semibold tracking-[-0.075em] tabular-nums">
            {formatWeth(remaining)}
          </strong>
          <span className="text-sm font-medium text-muted-foreground">
            WETH
          </span>
        </p>
        <Meter
          value={used}
          max={state.budget}
          aria-label="WETH budget used"
          getValueLabel={(value) =>
            `${formatWeth(value)} of ${formatWeth(state.budget)} WETH used`
          }
          className="mt-4"
        >
          <MeterTrack className="h-2 w-full overflow-hidden rounded-full bg-surface-strong">
            <MeterIndicator className="h-full rounded-full bg-chart-green motion-safe:transition-[width]" />
          </MeterTrack>
        </Meter>
        <p className="mt-2 text-xs text-muted-foreground tabular-nums">
          {formatWeth(used)} / {formatWeth(state.budget)} WETH used this window
        </p>
      </div>

      <dl className="mt-3 divide-y divide-border">
        {limits.map(({ label, value }) => (
          <div
            key={label}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 text-sm"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <Collapsible className="mt-2 border-t border-border pt-3">
        <CollapsibleTrigger className="group flex min-h-9 w-full items-center gap-2 rounded-lg text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <FingerprintIcon
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
          <span className="flex-1">Identity &amp; proofs</span>
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 text-muted-foreground group-data-open:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Sample identity and verification data.
          </p>
          <dl className="mt-2 flex flex-col gap-2">
            <div className="flex flex-wrap justify-between gap-x-2 text-xs">
              <dt className="text-muted-foreground">ERC-8004 ID</dt>
              <dd className="font-mono">#{demoAgent.registryId}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-xs">
              <dt className="text-muted-foreground">Identity owner</dt>
              <dd>DAO treasury</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-xs">
              <dt className="text-muted-foreground">Signature mode</dt>
              <dd>ML-DSA-44 enforced</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-xs">
              <dt className="text-muted-foreground">Key epoch</dt>
              <dd className="font-mono">{state.keyEpoch}</dd>
            </div>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
}
