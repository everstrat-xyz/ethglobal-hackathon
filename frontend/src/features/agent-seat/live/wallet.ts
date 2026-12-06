"use client";

import { useEffect, useState } from "react";
import {
  type Address,
  type EIP1193Provider,
  getAddress,
  isAddress,
  numberToHex,
} from "viem";
import { sepolia } from "viem/chains";
import { rpcUrl } from "./contracts";

type WalletOption = { id: string; name: string; provider: EIP1193Provider };
type WalletAnnouncement = CustomEvent<{
  info: { uuid: string; name: string };
  provider: EIP1193Provider;
}>;

export type Connection = {
  wallet: WalletOption;
  account?: Address;
  chainId: number;
};

function parseAccount(value: unknown) {
  return typeof value === "string" && isAddress(value, { strict: false })
    ? getAddress(value)
    : undefined;
}

export async function readWallet(wallet: WalletOption): Promise<Connection> {
  const [accounts, chainId] = await Promise.all([
    wallet.provider.request({ method: "eth_accounts" }),
    wallet.provider.request({ method: "eth_chainId" }),
  ]);
  return {
    wallet,
    account: parseAccount(accounts[0]),
    chainId: Number(chainId),
  };
}

function hasCode(error: unknown, code: number): boolean {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && error.code === code) return true;
  return (
    "cause" in error && error.cause !== error && hasCode(error.cause, code)
  );
}

export function walletError(error: unknown) {
  if (hasCode(error, 4001)) return "You declined the request in your wallet.";
  if (hasCode(error, -32002))
    return "Complete the open request in your wallet.";
  if (
    error &&
    typeof error === "object" &&
    "shortMessage" in error &&
    typeof error.shortMessage === "string"
  ) {
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The wallet request failed.";
}

export function useWallet() {
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [connection, setConnection] = useState<Connection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const wallet = connection?.wallet;

  useEffect(() => {
    function announce(event: Event) {
      const detail = (event as WalletAnnouncement).detail;
      if (
        typeof detail?.info?.uuid !== "string" ||
        typeof detail.info.name !== "string" ||
        typeof detail.provider?.request !== "function"
      )
        return;
      setWallets((current) => {
        if (current.some((item) => item.id === detail.info.uuid))
          return current;
        return [
          ...current.filter((item) => item.provider !== detail.provider),
          {
            id: detail.info.uuid,
            name: detail.info.name.slice(0, 60),
            provider: detail.provider,
          },
        ];
      });
    }
    const injected = (window as Window & { ethereum?: EIP1193Provider })
      .ethereum;
    if (injected)
      setWallets([
        { id: "injected", name: "Browser wallet", provider: injected },
      ]);
    window.addEventListener("eip6963:announceProvider", announce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () =>
      window.removeEventListener("eip6963:announceProvider", announce);
  }, []);

  useEffect(() => {
    if (!wallet) return;
    const { provider } = wallet;
    const accountsChanged = (accounts: Address[]) => {
      setConnection(
        (current) =>
          current && { ...current, account: parseAccount(accounts[0]) },
      );
      setError("");
    };
    const chainChanged = (chainId: string) => {
      setConnection(
        (current) => current && { ...current, chainId: Number(chainId) },
      );
      setError("");
    };
    const disconnect = () => setConnection(undefined);
    provider.on?.("accountsChanged", accountsChanged);
    provider.on?.("chainChanged", chainChanged);
    provider.on?.("disconnect", disconnect);
    return () => {
      provider.removeListener?.("accountsChanged", accountsChanged);
      provider.removeListener?.("chainChanged", chainChanged);
      provider.removeListener?.("disconnect", disconnect);
    };
  }, [wallet]);

  async function connect(option: WalletOption) {
    setBusy(true);
    setError("");
    try {
      await option.provider.request({ method: "eth_requestAccounts" });
      const next = await readWallet(option);
      if (!next.account) throw new Error("Select an account in your wallet.");
      setConnection(next);
    } catch (error) {
      setError(walletError(error));
    } finally {
      setBusy(false);
    }
  }

  async function switchNetwork() {
    if (!wallet) return;
    setBusy(true);
    setError("");
    const chainId = numberToHex(sepolia.id);
    const switchChain = () =>
      wallet.provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId }],
      });
    try {
      try {
        await switchChain();
      } catch (error) {
        if (!hasCode(error, 4902)) throw error;
        await wallet.provider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId,
              chainName: sepolia.name,
              nativeCurrency: sepolia.nativeCurrency,
              rpcUrls: [rpcUrl],
              blockExplorerUrls: [sepolia.blockExplorers.default.url],
            },
          ],
        });
        await switchChain();
      }
      setConnection(await readWallet(wallet));
    } catch (error) {
      setError(walletError(error));
    } finally {
      setBusy(false);
    }
  }

  return {
    wallets,
    connection,
    busy,
    error,
    connect,
    switchNetwork,
    disconnect() {
      setConnection(undefined);
      setError("");
    },
  };
}
