import {
  ANALYTICS_LABEL_CLASS,
  ANALYTICS_PANEL_CLASS,
} from "@/components/ui/analytics-layout";
import { cn } from "@/lib/utils";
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

const columnClass = "px-3 py-2.5 align-baseline";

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
      <table className="w-full table-fixed border-collapse text-left narrow:block">
        <thead className="narrow:hidden">
          <tr className="border-b border-border">
            <th
              scope="col"
              className={cn(ANALYTICS_LABEL_CLASS, columnClass, "w-[92px]")}
            >
              UTC
            </th>
            <th scope="col" className={cn(ANALYTICS_LABEL_CLASS, columnClass)}>
              Event
            </th>
            <th
              scope="col"
              className={cn(
                ANALYTICS_LABEL_CLASS,
                columnClass,
                "w-[38%] text-right",
              )}
            >
              Source
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border narrow:block">
          {rows.length === 0 ? (
            <tr className="narrow:block">
              <td
                colSpan={3}
                className={cn(
                  columnClass,
                  "text-muted-foreground narrow:block",
                )}
              >
                No events yet
              </td>
            </tr>
          ) : null}
          {rows.map(({ time, title, detail }) => (
            <tr
              key={title}
              className="narrow:grid narrow:grid-cols-[auto_minmax(0,1fr)] narrow:items-baseline"
            >
              <td
                className={cn(
                  columnClass,
                  "text-right whitespace-nowrap narrow:pr-0 narrow:pb-0",
                )}
              >
                <Mono>{time}</Mono>
              </td>
              <td className={cn(columnClass, "narrow:pb-0")}>{title}</td>
              <td
                className={cn(
                  columnClass,
                  "text-right font-mono text-xs text-muted-foreground [overflow-wrap:anywhere] narrow:col-span-2 narrow:pt-0.5 narrow:text-left",
                )}
              >
                {detail}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
