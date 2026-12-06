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
} from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type DemoState,
  demoAgent,
  demoMandate,
  formatTicks,
  formatWeth,
  getBudget,
} from "./demo-model";
import { CopyValue, Mono, SourceTag, StatusMark } from "./ledger";

function SpecRow({
  label,
  source,
  children,
}: {
  label: string;
  source?: "CHAIN" | "METER" | "DEMO";
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
      <dt className={ANALYTICS_LABEL_CLASS}>{label}</dt>
      <dd className="ml-auto flex min-w-0 flex-col items-end text-right tabular-nums">
        {children}
        {source ? <SourceTag source={source} separator={false} /> : null}
      </dd>
    </div>
  );
}

// A different sample hash after each key rotation.
function samplePqKeyHash(epoch: number) {
  const hash = demoAgent.pqKeyHash;
  const shift = ((epoch - 1) * 8) % hash.length;
  return `0x${hash.slice(shift)}${hash.slice(0, shift)}`;
}

export function AgentMandate({ state }: { state: DemoState }) {
  const { remaining, used, executions } = getBudget(state);
  const pqKeyHash = samplePqKeyHash(state.keyEpoch);

  return (
    <aside
      aria-labelledby="mandate-heading"
      className={cn(ANALYTICS_PANEL_CLASS, "flex flex-col gap-3 p-5 sm:p-6")}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mandate-heading" className={ANALYTICS_TITLE_CLASS}>
            Agent mandate
          </h2>
          <StatusMark kind={state.revoked || state.paused ? "halted" : "done"}>
            {state.revoked ? "Revoked" : state.paused ? "Paused" : "Active"}
          </StatusMark>
        </div>
        <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {demoAgent.ensName}
        </p>
      </div>
      <dl>
        <div className={cn(ANALYTICS_SECTION_CLASS, "mb-1 p-4")}>
          <dt className={ANALYTICS_LABEL_CLASS}>Budget remaining</dt>
          <dd className="mt-1 text-2xl leading-tight font-semibold tracking-tight tabular-nums">
            {formatWeth(remaining)}{" "}
            <span className="text-sm font-medium">WETH</span>
          </dd>
          <dd className="mt-1 text-xs text-muted-foreground tabular-nums">
            {formatWeth(used)} of {formatWeth(state.budget)} WETH used this
            window
          </dd>
        </div>
        <SpecRow label="Allowed pool">
          {demoAgent.pool} · {demoAgent.fee}
        </SpecRow>
        <SpecRow label="Executions">
          {executions} of {demoMandate.maxExecutions} used
        </SpecRow>
      </dl>

      <Collapsible className="border-t border-border pt-2">
        <CollapsibleTrigger
          render={
            <Button type="button" variant="ghost" className="group -ml-2" />
          }
        >
          Mandate and identity details
          <ChevronDownIcon
            aria-hidden="true"
            className="transition-transform group-data-open:rotate-180"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <dl className="mt-2 divide-y divide-border">
            <SpecRow label="Between executions">
              {demoMandate.minGapMinutes} min minimum
            </SpecRow>
            <SpecRow label="Range width">
              <Mono>
                {formatTicks(demoMandate.minWidth)}–
                {formatTicks(demoMandate.maxWidth)} ticks
              </Mono>
            </SpecRow>
            <SpecRow label="Veto window">
              {demoMandate.vetoWindowMinutes} min
            </SpecRow>
            <SpecRow label="ENS name" source="CHAIN">
              <CopyValue label="ENS name" value={demoAgent.ensName} />
            </SpecRow>
            <SpecRow label="ERC-8004 ID" source="CHAIN">
              <Mono>#{demoAgent.registryId}</Mono>
            </SpecRow>
            <SpecRow label="PQ key hash" source="DEMO">
              <CopyValue
                label="PQ key hash"
                value={pqKeyHash}
                display={`${pqKeyHash.slice(0, 8)}…${pqKeyHash.slice(-6)}`}
              />
            </SpecRow>
            <SpecRow label="Identity owner">DAO treasury</SpecRow>
            <SpecRow label="Signature mode">ML-DSA-44 enforced</SpecRow>
            <SpecRow label="Key epoch">{state.keyEpoch}</SpecRow>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
}
