"use client";

import {
  AlertTriangle,
  ChevronRight,
  LoaderCircle,
  ScanLine,
  WalletCards,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useMemo, useState } from "react";
import { sepolia } from "viem/chains";
import {
  type Connector,
  useConnect,
  useConnection,
  useConnectors,
  useDisconnect,
  useSwitchChain,
} from "wagmi";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CopyValue } from "../agent-seat/ledger";
import { connectInjectedWallet } from "./connectInjectedWallet";
import {
  getVisibleWalletConnectors,
  getWalletConnectionErrorMessage,
  isWalletConnectConnector,
} from "./walletConnectUtils";

const pill =
  "h-[35px] min-w-[156px] rounded-full px-[21px] text-base leading-none max-sm:min-w-0 max-sm:px-3 max-sm:text-xs";
const walletDialog =
  "top-auto bottom-0 left-0 w-full max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-t-[24px] rounded-b-none border-0 bg-popover p-0 shadow-xl sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[min(460px,calc(100vw-2rem))] sm:max-w-[460px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[24px]";

function ConnectorIcon({ connector }: { connector: Connector }) {
  if (
    connector.icon &&
    /^data:image\/(?:svg\+xml|png|jpe?g|webp)[;,]/i.test(connector.icon)
  ) {
    return (
      // biome-ignore lint/performance/noImgElement: EIP-6963 supplies the icon as an in-memory image URL.
      <img
        alt=""
        src={connector.icon}
        width={42}
        height={42}
        className="size-[42px] shrink-0 rounded-xl object-cover"
      />
    );
  }
  const qr = isWalletConnectConnector(connector);
  const Icon = qr ? ScanLine : WalletCards;
  return (
    <span
      className={cn(
        "grid size-[42px] shrink-0 place-items-center rounded-xl",
        qr
          ? "bg-primary text-primary-foreground"
          : "bg-success-surface text-success-ink",
      )}
    >
      <Icon aria-hidden="true" className="size-5" />
    </span>
  );
}

function WalletSelection() {
  const { resolvedTheme } = useTheme();
  const connectors = useConnectors();
  const connect = useConnect();
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState<{
    list: readonly Connector[];
    ready: Connector[];
  }>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const visible = useMemo(
    () => getVisibleWalletConnectors(connectors),
    [connectors],
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    async function detect() {
      const results = await Promise.all(
        visible.map(async (connector) => {
          if (isWalletConnectConnector(connector)) return connector;
          try {
            return (await connector.getProvider()) ? connector : undefined;
          } catch {
            return undefined;
          }
        }),
      );
      if (active)
        setAvailable({
          list: visible,
          ready: results.filter((result) => result !== undefined),
        });
    }
    void detect();
    return () => {
      active = false;
    };
  }, [open, visible]);

  const results = available?.list === visible ? available.ready : undefined;

  async function connectTo(connector: Connector) {
    if (pending) return;
    setPending(connector.uid);
    setError("");
    const qr = isWalletConnectConnector(connector);
    if (qr) setOpen(false);
    const authorize = (selected: Connector) =>
      connect.mutateAsync({ connector: selected, chainId: sepolia.id });
    try {
      if (qr) {
        const provider = (await connector.getProvider()) as
          | { modal?: { setThemeMode?: (mode: "dark" | "light") => void } }
          | undefined;
        provider?.modal?.setThemeMode?.(
          resolvedTheme === "dark" ? "dark" : "light",
        );
        await authorize(connector);
      } else {
        await connectInjectedWallet({ connector, connect: authorize });
      }
      setOpen(false);
    } catch (error) {
      setError(getWalletConnectionErrorMessage(error));
      if (qr) setOpen(true);
    } finally {
      setPending(undefined);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setAvailable(undefined);
          setError("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className={pill} disabled={!!pending}>
          {pending ? "Connecting…" : "Connect Wallet"}
        </Button>
      </DialogTrigger>
      <DialogContent
        className={walletDialog}
        closeButtonClassName="top-4 right-4 sm:top-5 sm:right-5"
      >
        <DialogHeader className="gap-1.5 border-b border-border px-5 pt-5 pb-4 pr-12 text-left sm:px-6 sm:pr-14">
          <DialogTitle className="text-2xl tracking-tight">
            Connect wallet
          </DialogTitle>
          <DialogDescription>
            Choose a browser wallet or connect from a mobile device.
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[66dvh] flex-col gap-2 overflow-y-auto p-3 pb-[calc(12px+env(safe-area-inset-bottom))] sm:p-4">
          {results ? (
            results.map((connector) => {
              const opening = pending === connector.uid;
              const qr = isWalletConnectConnector(connector);
              return (
                <button
                  key={connector.uid}
                  type="button"
                  disabled={!!pending}
                  aria-busy={opening}
                  onClick={() => connectTo(connector)}
                  className="flex min-h-[70px] w-full cursor-pointer items-center gap-3 rounded-[18px] border border-transparent bg-page p-3 text-left transition-colors hover:border-border hover:bg-success-surface focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70"
                >
                  <ConnectorIcon connector={connector} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {opening ? `Opening ${connector.name}…` : connector.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {qr
                        ? "Scan with a compatible mobile wallet"
                        : "Installed in this browser"}
                    </span>
                  </span>
                  {opening ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="size-5 animate-spin"
                    />
                  ) : (
                    <ChevronRight
                      aria-hidden="true"
                      className="size-5 text-muted-foreground"
                    />
                  )}
                </button>
              );
            })
          ) : (
            <p
              role="status"
              className="py-6 text-center text-sm text-muted-foreground"
            >
              Detecting wallets…
            </p>
          )}
          {results &&
          !results.some((connector) => !isWalletConnectConnector(connector)) ? (
            <p className="px-2 py-2 text-sm text-muted-foreground">
              No browser wallet detected. Use WalletConnect or open this page
              with an Ethereum wallet extension.
            </p>
          ) : null}
          {error ? (
            <p
              role="alert"
              className="rounded-xl bg-error-surface px-3 py-2 text-sm text-error-ink"
            >
              {error}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function WalletAccount({ address }: { address: `0x${string}` }) {
  const disconnect = useDisconnect();
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={`Open account details for ${short}`}
          className="h-10 gap-2 rounded-full px-1.5 text-muted-foreground sm:gap-3"
        >
          <span className="text-xs sm:hidden">{address.slice(0, 6)}</span>
          <span className="hidden sm:inline">{short}</span>
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand sm:size-9">
            {/* biome-ignore lint/performance/noImgElement: Everstrat's static wallet mark needs no image optimization. */}
            <img
              src="/ui-elements/wallet-orb-mark.svg"
              alt=""
              width={21}
              height={21}
            />
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent className="rounded-2xl">
        <DialogHeader>
          <DialogTitle>Wallet account</DialogTitle>
          <DialogDescription>Connected to Sepolia.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 rounded-xl bg-surface-soft p-3">
          <code className="text-sm wrap-anywhere">{address}</code>
          <div className="flex flex-wrap items-center gap-3">
            <CopyValue
              label="wallet address"
              value={address}
              display="Copy address"
            />
            <a
              className="text-sm underline underline-offset-4"
              href={`${sepolia.blockExplorers.default.url}/address/${address}`}
              target="_blank"
              rel="noreferrer"
            >
              View on Etherscan
            </a>
          </div>
        </div>
        {disconnect.error ? (
          <p role="alert" className="text-sm text-error-ink">
            {getWalletConnectionErrorMessage(disconnect.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
          >
            {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConnectWalletButton() {
  const { address, chainId, isConnected } = useConnection();
  const switchChain = useSwitchChain();

  if (!isConnected || !address) return <WalletSelection />;
  if (chainId === sepolia.id) return <WalletAccount address={address} />;

  return (
    <div className="relative">
      <Button
        type="button"
        variant="destructive"
        className={pill}
        disabled={switchChain.isPending}
        onClick={() => switchChain.mutate({ chainId: sepolia.id })}
      >
        {switchChain.isPending ? (
          <LoaderCircle className="animate-spin" aria-hidden="true" />
        ) : (
          <AlertTriangle aria-hidden="true" />
        )}
        {switchChain.isPending ? "Switching…" : "Wrong network"}
      </Button>
      {switchChain.error ? (
        <p
          role="alert"
          className="absolute top-full right-0 z-10 mt-2 w-52 rounded-lg border border-border bg-popover p-2 text-xs text-error-ink"
        >
          Switch to Sepolia in your wallet and try again.
        </p>
      ) : null}
    </div>
  );
}
