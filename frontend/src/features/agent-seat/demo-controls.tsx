"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { useId } from "react";
import { LEDGER_HEAD_CLASS } from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function DemoSelect<T extends string>({
  label,
  items,
  value,
  onChange,
  className,
}: {
  label: string;
  items: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const id = useId();

  return (
    <div className={cn("flex items-center gap-2 pl-2.5", className)}>
      <label
        htmlFor={id}
        className={cn(LEDGER_HEAD_CLASS, "shrink-0 whitespace-nowrap")}
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const next = items.find((item) => item.value === event.target.value);
          if (next) onChange(next.value);
        }}
        className="h-full min-w-0 flex-1 rounded-none border-0 bg-card pr-1 text-xs text-foreground hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </div>
  );
}

const confirmationCopy = {
  governance: {
    label: "Execute DAO proposal",
    title: "Execute this DAO proposal?",
    detail:
      "Simulate the approved change after the timelock has elapsed. It applies to this demo session.",
    confirm: "Confirm DAO execution",
    trigger: "brand",
    variant: "brand",
  },
  execute: {
    label: "Execute proposal",
    title: "Execute this proposal?",
    detail:
      "Simulate opening the proposed Uniswap v3 position for the DAO. This updates the demo budget and shows a sample receipt.",
    confirm: "Confirm execution",
    trigger: "brand",
    variant: "brand",
  },
  veto: {
    label: "Veto proposal",
    title: "Veto this proposal?",
    detail:
      "Simulate a guardian veto. The proposal will close and the DAO’s liquidity will stay unchanged.",
    confirm: "Confirm veto",
    trigger: "outline",
    variant: "destructive",
  },
  pause: {
    label: "Pause agent",
    title: "Pause this agent?",
    detail:
      "Simulate the guardian pause. Agent proposals cannot execute while the agent is paused.",
    confirm: "Confirm pause",
    trigger: "outline",
    variant: "destructive",
  },
} as const;

export function ConfirmDemoAction({
  action,
  disabled,
  className,
  onConfirm,
}: {
  action: keyof typeof confirmationCopy;
  disabled?: boolean;
  className?: string;
  onConfirm: () => void;
}) {
  const { label, title, detail, confirm, trigger, variant } =
    confirmationCopy[action];

  return (
    <AlertDialog
      onOpenChange={(open, { returnValue }) => {
        if (!open && returnValue === "confirm") onConfirm();
      }}
    >
      <AlertDialogTrigger
        disabled={disabled}
        render={
          <Button
            variant={disabled ? "outline" : trigger}
            className={className}
          />
        }
      >
        {label}
      </AlertDialogTrigger>
      <AlertDialogBackdrop className="fixed inset-0 z-40 bg-black/50" />
      <AlertDialogContent className="fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-1/2 flex-col gap-2 border border-border bg-card p-4 text-[13px] text-card-foreground outline-none">
        <AlertDialogTitle className="text-base font-semibold">
          {title}
        </AlertDialogTitle>
        <AlertDialogDescription className="leading-6 text-muted-foreground">
          {detail}
        </AlertDialogDescription>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <AlertDialogClose render={<Button variant="outline" />}>
            Cancel
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            render={<Button variant={variant} />}
          >
            {confirm}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
