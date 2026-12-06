"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { useState } from "react";
import { ANALYTICS_CONTAINER_CLASS } from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { HomieChat } from "../homie-chat/homie-chat";
import { LiveGovernance } from "./live/live-governance";

const tabClass =
  "flex min-h-10 flex-1 items-center justify-center rounded-full px-2 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground data-selected:bg-brand data-selected:text-brand-foreground sm:flex-none sm:px-4 sm:text-sm sm:whitespace-nowrap";

export function AgentSeatDemo() {
  const [tab, setTab] = useState("live");

  return (
    <div
      className={cn(
        ANALYTICS_CONTAINER_CLASS,
        "pt-5 pb-10 text-sm sm:pt-8 md:pb-16",
      )}
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3 sm:mb-8">
        <div>
          <h1 className="text-4xl leading-none font-semibold tracking-[-0.05em] sm:text-5xl">
            EverHomie
          </h1>
          <p className="mt-2 max-w-[54ch] text-base leading-6 text-muted-foreground">
            Review agent proposals, vote on governance for Everstrat DAO, or ask
            the agent for a proposal.
          </p>
        </div>
        <Badge variant="outline" className="mt-1 bg-card">
          Live Sepolia
        </Badge>
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next !== null) setTab(next);
        }}
      >
        <TabsList
          aria-label="EverHomie workflow"
          className="flex w-full rounded-full bg-surface-strong p-1 sm:w-fit"
        >
          <TabsTab value="live" className={tabClass}>
            DAO governance
          </TabsTab>
          <TabsTab value="chat" className={tabClass}>
            Chat with Homie
          </TabsTab>
        </TabsList>
        <TabsPanel value="live" keepMounted className="pt-4 sm:pt-5">
          <LiveGovernance active={tab === "live"} />
        </TabsPanel>
        <TabsPanel value="chat" keepMounted className="pt-4 sm:pt-5">
          <HomieChat onShowGovernance={() => setTab("live")} />
        </TabsPanel>
      </Tabs>
    </div>
  );
}
