"use client";

import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { XIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { ANALYTICS_CONTAINER_CLASS } from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { HomieChat } from "../homie-chat/homie-chat";
import { LiveGovernance } from "./live/live-governance";

const tabClass =
  "flex min-h-10 flex-1 items-center justify-center rounded-full px-2 text-center text-xs font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground data-selected:bg-brand data-selected:text-brand-foreground sm:flex-none sm:px-4 sm:text-sm sm:whitespace-nowrap";

const chatHintStorageKey = "everhomie:chat-hint-dismissed";

export function AgentSeatDemo() {
  const [tab, setTab] = useState("live");
  const [showChatHint, setShowChatHint] = useState(false);
  const [chatHintSide, setChatHintSide] = useState<"right" | "bottom">("right");
  const governanceTab = useRef<HTMLButtonElement>(null);
  const chatHintId = useId();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 40rem)");
    function updatePlacement() {
      setChatHintSide(desktop.matches ? "right" : "bottom");
    }
    updatePlacement();
    desktop.addEventListener("change", updatePlacement);
    try {
      setShowChatHint(localStorage.getItem(chatHintStorageKey) !== "1");
    } catch {
      setShowChatHint(true);
    }
    return () => desktop.removeEventListener("change", updatePlacement);
  }, []);

  function dismissChatHint() {
    setShowChatHint(false);
    try {
      localStorage.setItem(chatHintStorageKey, "1");
    } catch {
      // The hint can still be dismissed when browser storage is unavailable.
    }
  }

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
          if (next === null) return;
          setTab(next);
          if (next === "chat") dismissChatHint();
        }}
      >
        <Popover.Root
          open={showChatHint}
          onOpenChange={(open) => {
            if (!open) dismissChatHint();
          }}
        >
          <TabsList
            aria-label="EverHomie workflow"
            className={cn(
              "flex w-full rounded-full bg-surface-strong p-1 sm:w-fit",
              showChatHint && "max-sm:mb-12",
            )}
          >
            <TabsTab value="live" className={tabClass} ref={governanceTab}>
              DAO governance
            </TabsTab>
            <Popover.Anchor asChild>
              <TabsTab
                value="chat"
                aria-describedby={showChatHint ? chatHintId : undefined}
                className={cn(
                  tabClass,
                  "homie-tab-glow",
                  showChatHint && "ring-1 ring-foreground/60 ring-inset",
                )}
              >
                Chat with Homie
              </TabsTab>
            </Popover.Anchor>
          </TabsList>
          <Popover.Portal>
            <Popover.Content
              side={chatHintSide}
              align={chatHintSide === "right" ? "center" : "end"}
              sideOffset={9}
              collisionPadding={16}
              aria-label="Chat with Homie tip"
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => {
                if (document.activeElement === document.body) {
                  governanceTab.current?.focus();
                }
                event.preventDefault();
              }}
              onInteractOutside={(event) => event.preventDefault()}
              className="flex min-h-10 max-w-[calc(100vw-2rem)] items-center justify-between gap-3 rounded-xl bg-foreground py-0.5 pr-1 pl-3.5 text-background shadow-sm sm:min-w-70"
            >
              <span id={chatHintId} className="text-sm leading-5 font-medium">
                Click to ask Homie a question
              </span>
              <Popover.Close
                aria-label="Dismiss chat tip"
                className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-background/15 focus-visible:outline-2 focus-visible:outline-background focus-visible:-outline-offset-2"
              >
                <XIcon className="size-4" aria-hidden="true" />
              </Popover.Close>
              <Popover.Arrow className="fill-foreground" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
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
