"use client";

import { Toggle, ToggleIcon } from "@ui-sdk/react/toggle";
import { MenuIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useState } from "react";
import { ANALYTICS_CONTAINER_CLASS } from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EverstratLogo } from "@/components/ui/everstrat-logo";
import { cn } from "@/lib/utils";

const inactivePages = ["Mint", "Portfolio", "Metrics"];

function DemoNavigation({ mobile = false }: { mobile?: boolean }) {
  return (
    <nav
      aria-label={mobile ? "Mobile navigation" : "Primary navigation"}
      className={
        mobile
          ? "flex flex-col gap-1 px-3 py-5"
          : "hidden items-center gap-1 lg:flex"
      }
    >
      {inactivePages.map((label) => (
        <button
          key={label}
          type="button"
          disabled
          className={cn(
            "rounded-full px-4 py-3 text-left text-base leading-none font-medium tracking-[-0.01em] text-muted-foreground",
            mobile && "rounded-[20px] py-4",
          )}
        >
          {label}
        </button>
      ))}
      {mobile ? (
        <DialogClose asChild>
          <a
            href="#agent-seat"
            aria-current="page"
            className="rounded-[20px] bg-brand px-4 py-4 text-base leading-none font-medium tracking-[-0.01em] text-brand-foreground"
          >
            Agent Seat
          </a>
        </DialogClose>
      ) : (
        <span
          aria-current="page"
          className="rounded-full bg-brand px-4 py-3 text-base leading-none font-medium tracking-[-0.01em] text-brand-foreground"
        >
          Agent Seat
        </span>
      )}
    </nav>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [themeMounted, setThemeMounted] = useState(false);

  useEffect(() => setThemeMounted(true), []);

  return (
    <Toggle
      aria-label="Dark mode"
      pressed={themeMounted && resolvedTheme === "dark"}
      onPressedChange={(pressed) => setTheme(pressed ? "dark" : "light")}
      className="grid size-10 shrink-0 place-items-center rounded-full border border-control-border bg-card text-foreground hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:size-[35px]"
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
      <header className="w-full border-b border-border bg-page">
        <div
          className={cn(
            ANALYTICS_CONTAINER_CLASS,
            "flex min-h-[69px] items-center justify-between gap-2 py-4 sm:gap-5 lg:grid lg:grid-cols-[1fr_auto_1fr]",
          )}
        >
          <EverstratLogo />
          <DemoNavigation />
          <div className="flex items-center gap-1.5 sm:gap-2 lg:justify-self-end">
            <ThemeToggle />
            <Button
              type="button"
              variant="outline"
              disabled
              className="hidden h-10 rounded-full px-3 text-xs shadow-none min-[360px]:inline-flex sm:px-4 sm:text-sm"
            >
              Connect wallet
            </Button>
            <Dialog>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Open navigation menu"
                  className="size-10 rounded-full shadow-none lg:hidden"
                >
                  <MenuIcon aria-hidden="true" />
                </Button>
              </DialogTrigger>
              <DialogContent
                aria-describedby={undefined}
                closeButtonClassName="top-[38px] right-4 -translate-y-1/2"
                className="top-0 right-0 left-auto flex h-dvh w-full max-w-[320px] translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l border-border bg-page p-0 shadow-none sm:max-w-[360px]"
              >
                <DialogTitle className="flex min-h-[76px] items-center border-b border-border px-5 text-lg font-medium">
                  Navigation
                </DialogTitle>
                <DemoNavigation mobile />
              </DialogContent>
            </Dialog>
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
            "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6 text-sm text-muted-foreground",
          )}
        >
          <span>© Everstrat</span>
          <span>Agent Seat · Sepolia simulation</span>
        </div>
      </footer>
    </div>
  );
}
