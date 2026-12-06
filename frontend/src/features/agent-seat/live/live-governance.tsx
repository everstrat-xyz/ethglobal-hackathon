"use client";

import { useEffect, useRef, useState } from "react";
import {
  createWalletClient,
  custom,
  formatEther,
  type Hash,
  isAddressEqual,
} from "viem";
import { sepolia } from "viem/chains";
import {
  ANALYTICS_PANEL_CLASS,
  ANALYTICS_SECTION_CLASS,
} from "@/components/ui/analytics-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CopyValue, StatusMark } from "../ledger";
import { deployment, governanceClient } from "./contracts";
import { readGovernance, readProposal } from "./governance";
import {
  type Command,
  describeAction,
  kindLabels,
  type LiveProposal,
  type ProposalAction,
  proposalKey,
  shorten,
} from "./proposal";
import { readWallet, useWallet, walletError } from "./wallet";

const explorer = sepolia.blockExplorers.default.url;
const linkStyle =
  "w-fit font-medium text-foreground underline decoration-muted-foreground underline-offset-4 hover:decoration-current";
const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});
const rpcRefreshMs = 12_000;

type Snapshot = Awaited<ReturnType<typeof readGovernance>> & {
  refresh: number;
};
type Intent = { proposal: LiveProposal; command: Command };
type TransactionUpdate = {
  phase: "wallet" | "pending" | "success" | "error";
  message: string;
  hash?: Hash;
};

function dateLabel(value: bigint) {
  return dateFormat.format(new Date(Number(value) * 1_000));
}

function TransactionLink({ hash, children }: { hash: Hash; children: string }) {
  return (
    <a
      className={linkStyle}
      href={`${explorer}/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  );
}

function Actions({
  actions,
  detailed = false,
}: {
  actions: readonly ProposalAction[];
  detailed?: boolean;
}) {
  return (
    <ol className="list-decimal space-y-3 pl-5 text-sm wrap-break-word">
      {actions.map((action, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The index is the on-chain execution order and identical actions are valid.
        <li key={`${index}:${action.to}:${action.data}`}>
          {describeAction(action)}
          {action.value > 0n ? (
            <span className="ml-1">· {formatEther(action.value)} ETH</span>
          ) : null}
          {detailed ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <a
                className={linkStyle}
                href={`${explorer}/address/${action.to}`}
                target="_blank"
                rel="noreferrer"
                title={action.to}
              >
                {shorten(action.to)}
              </a>
              <CopyValue
                label="calldata"
                value={action.data}
                display="Calldata"
              />
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function ProposalCard({
  proposal,
  canSend,
  busy,
  onReview,
}: {
  proposal: LiveProposal;
  canSend: boolean;
  busy: boolean;
  onReview: (intent: Intent, button: HTMLButtonElement) => void;
}) {
  const { ref, vote, commands, readyAt, expiresAt, executionWindow } = proposal;
  const settled = ["Expired", "Executed", "Vetoed", "Canceled"].includes(
    proposal.status,
  );
  const showTiming =
    !settled && (readyAt !== undefined || expiresAt !== undefined);
  return (
    <article
      aria-label={proposal.title}
      className={cn(
        ANALYTICS_PANEL_CLASS,
        "flex min-w-0 flex-col gap-5 p-5 sm:p-6",
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">
            {kindLabels[ref.kind]}
          </p>
          <h3 className="mt-1 text-xl leading-tight font-semibold wrap-break-word">
            {proposal.title}
          </h3>
        </div>
        <StatusMark kind={proposal.tone}>{proposal.status}</StatusMark>
      </header>
      {vote || showTiming || executionWindow ? (
        <dl className="grid grid-cols-2 gap-3 rounded-xl bg-surface-soft p-3 sm:grid-cols-3">
          {vote ? (
            <div>
              <dt className="text-xs text-muted-foreground">Approvals</dt>
              <dd className="mt-1 font-semibold tabular-nums">
                {vote.approvals} of {vote.required}
              </dd>
            </div>
          ) : null}
          {vote ? (
            <div>
              <dt className="text-xs text-muted-foreground">Voting deadline</dt>
              <dd className="mt-1 text-sm">{dateLabel(vote.closes)}</dd>
            </div>
          ) : null}
          {readyAt && showTiming ? (
            <div>
              <dt className="text-xs text-muted-foreground">
                {ref.kind === "human" ? "Timelock ends" : "Review ends"}
              </dt>
              <dd className="mt-1 text-sm">{dateLabel(readyAt)}</dd>
            </div>
          ) : null}
          {expiresAt && showTiming && !vote ? (
            <div>
              <dt className="text-xs text-muted-foreground">Stage expires</dt>
              <dd className="mt-1 text-sm">{dateLabel(expiresAt)}</dd>
            </div>
          ) : null}
          {executionWindow ? (
            <div className="col-span-2">
              <dt className="text-xs text-muted-foreground">
                ERC-8004 execution window
              </dt>
              <dd className="mt-1 text-sm">
                {dateLabel(executionWindow.start)} –{" "}
                {dateLabel(executionWindow.end)}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <details className="min-w-0 rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Proposed actions ({proposal.actions.length})
        </summary>
        <div className="mt-3">
          <Actions actions={proposal.actions} detailed />
        </div>
      </details>
      <footer className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <TransactionLink hash={ref.transactionHash}>
            Creation transaction
          </TransactionLink>
          <CopyValue
            label="proposal ID"
            value={ref.id.toString()}
            display="Copy ID"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {vote?.hasApproved ? (
            <span className="text-muted-foreground">You approved</span>
          ) : null}
          {commands.map((command) => (
            <Button
              key={command.name}
              type="button"
              variant={command.name === "veto" ? "outline" : "default"}
              disabled={!canSend || busy}
              onClick={(event) =>
                onReview({ proposal, command }, event.currentTarget)
              }
            >
              {command.label}
            </Button>
          ))}
        </div>
      </footer>
    </article>
  );
}

function sameActions(
  a: readonly ProposalAction[],
  b: readonly ProposalAction[],
) {
  return (
    a.length === b.length &&
    a.every((action, index) => {
      const other = b[index];
      return (
        isAddressEqual(action.to, other.to) &&
        action.value === other.value &&
        action.data === other.data
      );
    })
  );
}

export function LiveGovernance({ active }: { active: boolean }) {
  const wallet = useWallet();
  const connection = wallet.connection;
  const account = connection?.account;
  const correctNetwork = connection?.chainId === deployment.chainId;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [readError, setReadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [intent, setIntent] = useState<Intent>();
  const [transaction, setTransaction] = useState<TransactionUpdate>();
  const sending = useRef(false);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const busy =
    transaction?.phase === "wallet" || transaction?.phase === "pending";
  const currentAccount = !!snapshot && snapshot.account === account;
  const canSend =
    !!account &&
    correctNetwork &&
    currentAccount &&
    snapshot.refresh === refresh &&
    !readError;

  useEffect(() => {
    if (!active) return;
    let running = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const fresh = await readGovernance(account);
        if (running) {
          setSnapshot({ ...fresh, refresh });
          setReadError("");
        }
      } catch {
        if (running)
          setReadError(
            "Sepolia data is unavailable. Try refreshing in a moment.",
          );
      } finally {
        if (running) timer = setTimeout(load, rpcRefreshMs);
      }
    }
    void load();
    return () => {
      running = false;
      clearTimeout(timer);
    };
  }, [account, active, refresh]);

  async function send() {
    if (!intent || !connection || !account || !canSend || sending.current)
      return;
    sending.current = true;
    setIntent(undefined);
    setTransaction({
      phase: "wallet",
      message: "Checking the proposal and requesting wallet confirmation…",
    });
    let hash: Hash | undefined;
    try {
      const current = await readProposal(intent.proposal.ref, account);
      const command = current.commands.find(
        ({ name }) => name === intent.command.name,
      );
      if (
        !command ||
        command.data !== intent.command.data ||
        !sameActions(current.actions, intent.proposal.actions)
      ) {
        throw new Error(
          "This proposal changed or the action is no longer available. Review its current status.",
        );
      }
      const request = {
        account,
        to: command.address,
        data: command.data,
      } as const;
      await governanceClient.call(request);
      const latest = await readWallet(connection.wallet);
      if (latest.chainId !== sepolia.id || latest.account !== account) {
        throw new Error(
          "Your wallet account or network changed. Review the proposal again.",
        );
      }
      const signer = createWalletClient({
        chain: sepolia,
        transport: custom(connection.wallet.provider),
      });
      hash = await signer.sendTransaction({ ...request, chain: sepolia });
      setTransaction({
        phase: "pending",
        message: "Waiting for Sepolia confirmation…",
        hash,
      });
      let canceled = false;
      const receipt = await governanceClient.waitForTransactionReceipt({
        hash,
        timeout: 120_000,
        onReplaced({ reason, transactionReceipt }) {
          hash = transactionReceipt.transactionHash;
          canceled = reason === "cancelled" || reason === "replaced";
        },
      });
      hash = receipt.transactionHash;
      if (canceled)
        throw new Error(
          "The requested transaction was replaced in your wallet.",
        );
      if (receipt.status !== "success")
        throw new Error("The transaction reverted on Sepolia.");
      setTransaction({
        phase: "success",
        message: "Transaction confirmed on Sepolia.",
        hash,
      });
    } catch (error) {
      setTransaction({ phase: "error", message: walletError(error), hash });
    } finally {
      setRefresh((value) => value + 1);
      sending.current = false;
    }
  }

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label="Live governance"
      className="flex flex-col gap-4"
    >
      <div
        className={cn(
          ANALYTICS_SECTION_CLASS,
          "flex flex-wrap items-center justify-between gap-3 p-4",
        )}
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <a
            className={linkStyle}
            href={`${explorer}/address/${deployment.dao}`}
            target="_blank"
            rel="noreferrer"
          >
            DAO on Etherscan
          </a>
          {snapshot ? (
            <span className="text-xs text-muted-foreground">
              Block {snapshot.block.toString()}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {account ? (
            <>
              <Badge variant="outline" title={account}>
                {shorten(account)}
              </Badge>
              {!correctNetwork ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={wallet.busy || busy}
                  onClick={wallet.switchNetwork}
                >
                  Switch to Sepolia
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={wallet.busy || busy}
                onClick={wallet.disconnect}
              >
                Disconnect
              </Button>
            </>
          ) : wallet.wallets.length ? (
            wallet.wallets.map((option) => (
              <Button
                key={option.id}
                type="button"
                size="sm"
                variant="outline"
                disabled={wallet.busy || busy}
                onClick={() => wallet.connect(option)}
              >
                {wallet.wallets.length === 1
                  ? "Connect wallet"
                  : `Connect ${option.name}`}
              </Button>
            ))
          ) : (
            <span className="text-sm text-muted-foreground">
              Open in a browser with an Ethereum wallet to vote.
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Refresh
          </Button>
        </div>
      </div>
      {wallet.error || readError ? (
        <p role="alert" className="px-1 text-sm text-error-ink">
          {wallet.error || readError}
        </p>
      ) : null}
      {transaction ? (
        <div
          role={transaction.phase === "error" ? "alert" : "status"}
          className={cn(
            ANALYTICS_SECTION_CLASS,
            "flex flex-wrap items-center gap-x-3 gap-y-1 p-4 text-sm",
            transaction.phase === "error" && "text-error-ink",
          )}
        >
          <span>{transaction.message}</span>
          {transaction.hash ? (
            <TransactionLink hash={transaction.hash}>
              View transaction
            </TransactionLink>
          ) : null}
        </div>
      ) : null}
      {snapshot ? (
        snapshot.proposals.length ? (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {snapshot.proposals.map((proposal) => (
              <ProposalCard
                key={proposalKey(proposal.ref)}
                proposal={proposal}
                canSend={canSend}
                busy={busy}
                onReview={(next, button) => {
                  reviewButton.current = button;
                  setIntent(next);
                }}
              />
            ))}
          </div>
        ) : (
          <p className="px-1 py-3 text-sm text-muted-foreground">
            No proposals found on Sepolia.
          </p>
        )
      ) : !readError ? (
        <p role="status" className="px-1 py-3 text-sm text-muted-foreground">
          Loading proposals from Sepolia…
        </p>
      ) : null}
      <Dialog
        open={!!intent}
        onOpenChange={(open) => {
          if (!open) setIntent(undefined);
        }}
      >
        {intent ? (
          <DialogContent
            className="max-h-[85dvh] overflow-y-auto rounded-2xl"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const button = reviewButton.current;
              if (button?.isConnected && !button.disabled) button.focus();
              else section.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>{intent.command.label}</DialogTitle>
              <DialogDescription>
                Review {intent.proposal.title}. Your wallet will confirm the
                transaction on Sepolia.
              </DialogDescription>
            </DialogHeader>
            {intent.proposal.ref.kind === "multisig" &&
            intent.command.name === "approve" ? (
              <p className="text-sm">
                If this approval meets the threshold, the transaction also tries
                to execute these actions.
              </p>
            ) : null}
            <Actions actions={intent.proposal.actions} detailed />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="button" disabled={!canSend || busy} onClick={send}>
                Confirm in wallet
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
