"use client";

import { announce, prepareAnnouncements } from "@ui-sdk/core";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
export type StatusKind = "muted" | "pending" | "ready" | "done" | "halted";

const markStyles: Record<StatusKind, string> = {
  muted: "bg-surface-soft text-muted-foreground",
  pending: "bg-warning-surface text-warning-ink",
  ready: "bg-brand text-brand-foreground",
  done: "bg-success-surface text-success-ink",
  halted: "bg-error-surface text-error-ink",
};

export function StatusMark({
  kind,
  children,
  className,
}: {
  kind: StatusKind;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-4 font-medium",
        markStyles[kind],
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-current"
      />
      {children}
    </span>
  );
}

function Mono({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("font-mono text-[0.8125rem] tabular-nums", className)}>
      {children}
    </span>
  );
}

export function CopyValue({
  label,
  value,
  display = value,
}: {
  label: string;
  value: string;
  display?: string;
}) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => prepareAnnouncements(document), []);
  useEffect(() => {
    if (result === "idle") return;
    const timeout = setTimeout(() => setResult("idle"), 1500);
    return () => clearTimeout(timeout);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("copied");
      announce("Copied");
    } catch {
      setResult("failed");
      announce("Copy failed", { priority: "assertive" });
    }
  }

  const Icon =
    result === "copied" ? CheckIcon : result === "failed" ? XIcon : CopyIcon;

  return (
    <button
      type="button"
      title={value}
      aria-label={`Copy ${label} ${value}`}
      onClick={copy}
      className="inline-flex min-h-6 max-w-full flex-row-reverse items-center gap-1.5 rounded-sm px-1 text-right hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <Mono className="min-w-0 [overflow-wrap:anywhere]">{display}</Mono>
      <Icon
        aria-hidden="true"
        className="size-3 shrink-0 text-muted-foreground"
      />
    </button>
  );
}
