"use client";

import { useId, useState } from "react";
import type { Address } from "viem";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { guardianProposalDays, parseGuardianAddress } from "./proposal";

export function GuardianProposalDialog({
  disabled,
  minApprovals,
  onSubmit,
}: {
  disabled: boolean;
  minApprovals: number;
  onSubmit: (address: Address) => void;
}) {
  const [input, setInput] = useState<string>();
  const fieldId = useId();
  const address = parseGuardianAddress(input ?? "");
  const invalid = !!input?.trim() && !address;

  return (
    <Dialog
      open={input !== undefined}
      onOpenChange={(open) => setInput(open ? "" : undefined)}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" disabled={disabled}>
          Add guardian
        </Button>
      </DialogTrigger>
      <DialogContent className="rounded-2xl">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!address || disabled) return;
            setInput(undefined);
            onSubmit(address);
          }}
        >
          <DialogHeader>
            <DialogTitle>Add guardian</DialogTitle>
            <DialogDescription>
              Propose a wallet for the current Sepolia Multisig. Submitting
              records your approval. The proposal needs {minApprovals}{" "}
              {minApprovals === 1 ? "approval" : "approvals"} within{" "}
              {guardianProposalDays} days and must execute before the wallet
              joins.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <label htmlFor={fieldId} className="text-sm font-medium">
              Guardian wallet address
            </label>
            <input
              id={fieldId}
              type="text"
              placeholder="0x…"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={input ?? ""}
              onChange={(event) => setInput(event.target.value)}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${fieldId}-error` : undefined}
              className="min-w-0 rounded-md border border-control-border bg-card px-3 py-2 font-mono text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive"
            />
            {invalid ? (
              <p id={`${fieldId}-error`} className="text-sm text-error-ink">
                Enter a valid non-zero Ethereum address.
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!address || disabled}>
              Create proposal
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
