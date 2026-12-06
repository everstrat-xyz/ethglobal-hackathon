"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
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
import {
  type GuardianEnsName,
  parseGuardianEnsName,
  resolveGuardianEnsAddress,
} from "./guardian-ens";
import { guardianProposalDays, parseGuardianAddress } from "./proposal";

export function GuardianProposalDialog({
  disabled,
  minApprovals,
  onSubmit,
}: {
  disabled: boolean;
  minApprovals: number;
  onSubmit: (address: Address, ens?: GuardianEnsName) => void;
}) {
  const [input, setInput] = useState<string>();
  const [network, setNetwork] =
    useState<GuardianEnsName["network"]>("ethereum");
  const fieldId = useId();
  const wallet = parseGuardianAddress(input ?? "");
  const name = wallet ? undefined : parseGuardianEnsName(input ?? "");
  const ens = useQuery({
    queryKey: ["guardian-ens", network, name],
    queryFn: name
      ? () => resolveGuardianEnsAddress({ name, network })
      : skipToken,
    retry: false,
  });
  const resolved = name && !ens.isFetching && !ens.isError ? ens.data : null;
  const address = wallet ?? resolved;
  const invalid = !!input?.trim() && !wallet && !name;
  const noWallet =
    !!name && resolved === null && ens.isSuccess && !ens.isFetching;

  return (
    <Dialog
      open={input !== undefined}
      onOpenChange={(open) => {
        setInput(open ? "" : undefined);
        if (open) setNetwork("ethereum");
      }}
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
            onSubmit(address, name ? { name, network } : undefined);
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
              Wallet address or ENS name
            </label>
            <input
              id={fieldId}
              type="text"
              placeholder="0x… or name.eth"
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
                Enter a valid wallet address or ENS name.
              </p>
            ) : null}
            {name ? (
              <>
                <label
                  htmlFor={`${fieldId}-network`}
                  className="mt-1 text-sm font-medium"
                >
                  ENS network
                </label>
                <select
                  id={`${fieldId}-network`}
                  value={network}
                  onChange={(event) =>
                    setNetwork(
                      event.target.value === "sepolia" ? "sepolia" : "ethereum",
                    )
                  }
                  className="rounded-md border border-control-border bg-card px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <option value="ethereum">Ethereum Mainnet</option>
                  <option value="sepolia">Sepolia</option>
                </select>
                <div aria-live="polite" className="text-sm">
                  {ens.isFetching ? (
                    <p className="text-muted-foreground">Looking up ENS…</p>
                  ) : null}
                  {resolved ? (
                    <div className="grid gap-1">
                      <p className="text-muted-foreground">
                        Resolved wallet address
                      </p>
                      <p className="font-mono break-all" dir="ltr">
                        {resolved}
                      </p>
                    </div>
                  ) : null}
                  {noWallet ? (
                    <p className="text-error-ink">
                      This ENS name has no wallet address on the selected
                      network.
                    </p>
                  ) : null}
                  {ens.isError && !ens.isFetching ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-error-ink">ENS lookup failed.</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void ens.refetch()}
                      >
                        Retry lookup
                      </Button>
                    </div>
                  ) : null}
                </div>
              </>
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
