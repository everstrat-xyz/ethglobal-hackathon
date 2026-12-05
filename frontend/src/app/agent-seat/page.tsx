import { AgentSeatDemo } from "@/features/agent-seat/agent-seat-demo";
import { DemoShell } from "@/features/agent-seat/demo-shell";

export default function AgentSeatPage() {
  return (
    <DemoShell>
      <AgentSeatDemo />
    </DemoShell>
  );
}
