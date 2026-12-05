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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import {
  CheckIcon,
  ChevronDownIcon,
  PauseIcon,
  PlayIcon,
  ShieldXIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export function DemoSelect<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="min-w-0">
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectLabel className="mb-1.5 block text-xs font-medium text-muted-foreground">
          {label}
        </SelectLabel>
        <SelectTrigger className="flex h-10 w-full items-center justify-between gap-2 rounded-full border border-control-border bg-card px-3 text-left text-sm font-medium whitespace-nowrap hover:bg-surface-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <SelectValue className="truncate" />
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        </SelectTrigger>
        <SelectContent
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-30 max-h-(--available-height) min-w-(--anchor-width) overflow-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none"
        >
          {items.map((item) => (
            <SelectItem
              key={item.value}
              value={item.value}
              className="flex min-h-9 items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-sm data-highlighted:bg-surface-soft"
            >
              {item.label}
              <SelectItemIndicator>
                <CheckIcon
                  aria-hidden="true"
                  className="size-4 text-success-ink"
                />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
    icon: PlayIcon,
    variant: "success",
  },
  execute: {
    label: "Execute proposal",
    title: "Execute this proposal?",
    detail:
      "Simulate opening the proposed Uniswap v3 position for the DAO. This updates the demo budget and shows a sample receipt.",
    confirm: "Confirm execution",
    icon: PlayIcon,
    variant: "success",
  },
  veto: {
    label: "Veto proposal",
    title: "Veto this proposal?",
    detail:
      "Simulate a guardian veto. The proposal will close and the DAO’s liquidity will stay unchanged.",
    confirm: "Confirm veto",
    icon: ShieldXIcon,
    variant: "destructive",
  },
  pause: {
    label: "Pause agent",
    title: "Pause this agent?",
    detail:
      "Simulate the guardian pause. Agent proposals cannot execute while the agent is paused.",
    confirm: "Confirm pause",
    icon: PauseIcon,
    variant: "destructive",
  },
} as const;

export function ConfirmDemoAction({
  action,
  disabled,
  onConfirm,
}: {
  action: keyof typeof confirmationCopy;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const {
    label,
    title,
    detail,
    confirm,
    icon: Icon,
    variant,
  } = confirmationCopy[action];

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
            variant={action === "execute" ? "success" : "outline"}
            className="h-10 rounded-full"
          />
        }
      >
        <Icon aria-hidden="true" />
        {label}
      </AlertDialogTrigger>
      <AlertDialogBackdrop className="fixed inset-0 z-40 bg-black/50" />
      <AlertDialogContent className="fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-1/2 flex-col gap-3 rounded-[24px] border border-border bg-card p-6 text-card-foreground shadow-xl outline-none">
        <AlertDialogTitle className="pr-4 text-xl font-semibold tracking-tight">
          {title}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
          {detail}
        </AlertDialogDescription>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <AlertDialogClose
            render={<Button variant="outline" className="h-10 rounded-full" />}
          >
            Cancel
          </AlertDialogClose>
          <AlertDialogClose
            value="confirm"
            render={<Button variant={variant} className="h-10 rounded-full" />}
          >
            {confirm}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
