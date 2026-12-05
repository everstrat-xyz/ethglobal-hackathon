"use client";

import { Toggle, ToggleIcon } from "@ui-sdk/react/toggle";
import { MenuIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useState } from "react";
import {
  ANALYTICS_CONTAINER_CLASS,
  ANALYTICS_LABEL_CLASS,
} from "@/components/ui/analytics-layout";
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

const navItemClass = cn(ANALYTICS_LABEL_CLASS, "px-3");

function DemoNavigation({ mobile = false }: { mobile?: boolean }) {
  return (
    <nav
      aria-label={mobile ? "Mobile navigation" : "Primary navigation"}
      className={
        mobile
          ? "flex flex-col divide-y divide-border border-b border-border"
          : "hidden items-stretch gap-1 self-stretch lg:flex"
      }
    >
      {inactivePages.map((label) => (
        <button
          key={label}
          type="button"
          disabled
          className={cn(navItemClass, mobile && "py-4 text-left")}
        >
          {label}
        </button>
      ))}
      {mobile ? (
        <DialogClose asChild>
          <a
            href="#agent-seat"
            aria-current="page"
            className={cn(
              navItemClass,
              "border-l-2 border-l-foreground bg-surface-soft py-4 text-foreground",
            )}
          >
            Agent Seat
          </a>
        </DialogClose>
      ) : (
        <span
          aria-current="page"
          className={cn(
            navItemClass,
            "flex items-center border-b-2 border-foreground text-foreground",
          )}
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
      className="grid size-9 shrink-0 place-items-center border border-border bg-card text-foreground hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ToggleIcon>
        <MoonIcon aria-hidden="true" className="size-4 dark:hidden" />
        <SunIcon aria-hidden="true" className="hidden size-4 dark:block" />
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
            "flex min-h-14 items-center justify-between gap-2 sm:gap-5 lg:grid lg:grid-cols-[1fr_auto_1fr]",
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
              className="hidden text-xs min-[360px]:inline-flex"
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
                  className="lg:hidden"
                >
                  <MenuIcon aria-hidden="true" />
                </Button>
              </DialogTrigger>
              <DialogContent
                aria-describedby={undefined}
                closeButtonClassName="top-[38px] right-4 -translate-y-1/2"
                className="top-0 right-0 left-auto flex h-dvh w-full max-w-[320px] translate-x-0 translate-y-0 flex-col gap-0 border-y-0 border-r-0 border-l border-border bg-page p-0 sm:max-w-[360px]"
              >
                <DialogTitle
                  className={cn(
                    ANALYTICS_LABEL_CLASS,
                    "flex min-h-[76px] items-center border-b border-border px-3 text-foreground",
                  )}
                >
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
            ANALYTICS_LABEL_CLASS,
            "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4",
          )}
        >
          <span>© Everstrat</span>
          <span>Agent Seat · Sepolia simulation</span>
        </div>
      </footer>
    </div>
  );
}
