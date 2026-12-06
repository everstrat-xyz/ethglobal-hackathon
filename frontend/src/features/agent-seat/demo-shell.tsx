"use client";

import { Toggle, ToggleIcon } from "@ui-sdk/react/toggle";
import { MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useState } from "react";
import { ANALYTICS_CONTAINER_CLASS } from "@/components/ui/analytics-layout";
import { EverstratLogo } from "@/components/ui/everstrat-logo";
import { cn } from "@/lib/utils";

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [themeMounted, setThemeMounted] = useState(false);

  useEffect(() => setThemeMounted(true), []);

  return (
    <Toggle
      aria-label="Dark mode"
      pressed={themeMounted && resolvedTheme === "dark"}
      onPressedChange={(pressed) => setTheme(pressed ? "dark" : "light")}
      className="grid size-10 shrink-0 place-items-center rounded-full border border-control-border bg-card text-foreground transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:size-[35px]"
    >
      <ToggleIcon>
        <MoonIcon aria-hidden="true" className="size-5 dark:hidden" />
        <SunIcon aria-hidden="true" className="hidden size-5 dark:block" />
      </ToggleIcon>
    </Toggle>
  );
}

export function DemoShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-page text-foreground">
      <header className="w-full bg-page">
        <div
          className={cn(
            ANALYTICS_CONTAINER_CLASS,
            "grid min-h-[69px] grid-cols-[auto_1fr_auto] items-center gap-x-2 py-4 sm:grid-cols-[1fr_auto_1fr] sm:gap-x-5",
          )}
        >
          <EverstratLogo />
          <nav aria-label="Primary navigation" className="justify-self-center">
            <a
              href="#agent-seat"
              aria-current="page"
              className="block rounded-full bg-brand px-3 py-2.5 text-sm leading-none font-medium whitespace-nowrap text-brand-foreground sm:px-4 sm:py-3 sm:text-base"
            >
              Agent Seat
            </a>
          </nav>
          <div className="justify-self-end">
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main id="agent-seat" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-border bg-page">
        <div
          className={cn(
            ANALYTICS_CONTAINER_CLASS,
            "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-5 text-xs text-muted-foreground",
          )}
        >
          <span>© Everstrat</span>
          <span>Agent Seat · Sepolia simulation</span>
        </div>
      </footer>
    </div>
  );
}
