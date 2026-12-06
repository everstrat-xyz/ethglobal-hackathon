import { ANALYTICS_PANEL_CLASS } from "@/components/ui/analytics-layout";
import { type DemoState, demoAgent, demoOperations } from "./demo-model";
import { Mono, PanelHeader } from "./ledger";

const activityCopy = {
  draft: {
    time: "09:13:52",
    title: "Agent prepared intent",
    detail: "Planner · validation passed",
  },
  review: null,
  ready: {
    time: "09:19:07",
    title: "Review window elapsed",
    detail: "Aragon · permissionless execution",
  },
  blocked: {
    time: "09:19:52",
    title: "Execution simulation blocked",
    detail: "Envelope · spot / TWAP limit",
  },
  budgetBlocked: {
    time: "09:19:52",
    title: "WETH budget limit reached",
    detail: "ExecMeter · remaining budget below proposal cost",
  },
  executionLimit: {
    time: "09:19:52",
    title: "Execution limit reached",
    detail: "ExecMeter · exhausted window",
  },
  cooldown: {
    time: "09:19:52",
    title: "Execution cooldown active",
    detail: "ExecMeter · minimum gap",
  },
  invalid: {
    time: "09:13:55",
    title: "Planner rejected intent",
    detail: "Planner · recipient rule",
  },
  unattested: {
    time: "09:13:58",
    title: "PQ attestation rejected",
    detail: "Agent Seat · proposal unsubmitted",
  },
  vetoed: {
    time: "09:16:41",
    title: "Guardian vetoed proposal",
    detail: "Guardian Relay · Vetoed",
  },
  expired: {
    time: "09:49:07",
    title: "Proposal expired",
    detail: "Aragon · execution deadline passed",
  },
  executed: null,
} as const;

const [sampleDate, submittedTime] = demoAgent.submittedAt.split(" ");

export function ActivityLedger({ proposal, paused, operation }: DemoState) {
  const submitted =
    proposal !== "draft" && proposal !== "invalid" && proposal !== "unattested";
  const outcome =
    proposal === "executed"
      ? {
          time: "09:21:36",
          title: demoOperations[operation].result,
          detail: "Uniswap v3 · DAO treasury",
        }
      : activityCopy[proposal];
  const rows = [
    ...(paused
      ? [
          {
            time: "09:52:30",
            title: "Agent paused",
            detail: "Guardian Relay · Paused",
          },
        ]
      : []),
    ...(outcome ? [outcome] : []),
    ...(submitted
      ? [
          {
            time: submittedTime,
            title: "Agent submitted proposal",
            detail: "Agent Seat · AgentProposed",
          },
        ]
      : []),
  ];

  return (
    <section
      aria-labelledby="activity-heading"
      className={ANALYTICS_PANEL_CLASS}
    >
      <PanelHeader
        id="activity-heading"
        title="Activity"
        note={`Simulated events · ${sampleDate}`}
      />
      {rows.length ? (
        <ol className="divide-y divide-border px-5 pb-3 sm:px-6">
          {rows.map(({ time, title, detail }) => (
            <li
              key={title}
              className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5"
            >
              <Mono className="text-muted-foreground">{time} UTC</Mono>
              <span className="font-medium">{title}</span>
              <span className="text-xs text-muted-foreground sm:ml-auto">
                {detail}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-5 pb-5 text-muted-foreground sm:px-6">No events yet</p>
      )}
    </section>
  );
}
