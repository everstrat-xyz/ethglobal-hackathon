"use client";

import { ANALYTICS_CONTAINER_CLASS } from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { LiveGovernance } from "./live/live-governance";

export function AgentSeatDemo() {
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
            Review agent proposals and vote on governance for Everstrat DAO.
          </p>
        </div>
        <Badge variant="outline" className="mt-1 bg-card">
          Live Sepolia
        </Badge>
      </div>

      <LiveGovernance active />
    </div>
  );
}
