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
import { CopyValue, Mono, PanelHeader, SourceTag } from "./ledger";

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
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2.5">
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
    <aside aria-labelledby="mandate-heading" className={ANALYTICS_PANEL_CLASS}>
      <PanelHeader
        id="mandate-heading"
        title="Agent mandate"
        note="Current window"
      />
      <dl className="divide-y divide-border">
        <SpecRow label="Budget remaining" source="METER">
          <Mono className="block">{formatWeth(remaining)} WETH</Mono>
          <Mono className="block text-xs text-muted-foreground">
            {formatWeth(used)} / {formatWeth(state.budget)} used
          </Mono>
        </SpecRow>
        <SpecRow label="Allowed pool">
          <Mono>
            {demoAgent.pool} · {demoAgent.fee}
          </Mono>
        </SpecRow>
        <SpecRow label="Executions" source="METER">
          <Mono>
            {executions} of {demoMandate.maxExecutions} used
          </Mono>
        </SpecRow>
        <SpecRow label="Between executions">
          <Mono>{demoMandate.minGapMinutes} min minimum</Mono>
        </SpecRow>
        <SpecRow label="Range width">
          <Mono>
            {formatTicks(demoMandate.minWidth)}–
            {formatTicks(demoMandate.maxWidth)} ticks
          </Mono>
        </SpecRow>
        <SpecRow label="Veto window">
          <Mono>{demoMandate.vetoWindowMinutes} min</Mono>
        </SpecRow>
      </dl>

      <Collapsible defaultOpen className="border-t border-border">
        <h3>
          <CollapsibleTrigger
            className={cn(
              ANALYTICS_LABEL_CLASS,
              "group flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-foreground hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            )}
          >
            Identity &amp; proofs
            <ChevronDownIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground group-data-open:rotate-180"
            />
          </CollapsibleTrigger>
        </h3>
        <CollapsiblePanel>
          <dl className="divide-y divide-border border-t border-border">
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
            <SpecRow label="Identity owner">
              <Mono>DAO treasury</Mono>
            </SpecRow>
            <SpecRow label="Signature mode">
              <Mono>ML-DSA-44 enforced</Mono>
            </SpecRow>
            <SpecRow label="Key epoch">
              <Mono>{state.keyEpoch}</Mono>
            </SpecRow>
          </dl>
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
}
