import assert from "node:assert/strict";
import { test } from "node:test";
import type { Connector } from "wagmi";
import {
  connectInjectedWallet,
  WalletConnectTimeoutError,
} from "./connectInjectedWallet";

const account = "0x0000000000000000000000000000000000000001";

test("imToken asks for account access before Wagmi adopts the session", async () => {
  const methods: string[] = [];
  const connector = {
    id: "im.token",
    getProvider: async () => ({
      request: async ({ method }: { method: string }) => {
        methods.push(method);
        return [account];
      },
    }),
    connect: async ({ isReconnecting }: { isReconnecting?: boolean }) => {
      assert.equal(isReconnecting, true);
      return { accounts: [account], chainId: 11155111 };
    },
  } as unknown as Connector;
  const session = await connectInjectedWallet({
    connector,
    connect: (guarded) => guarded.connect(),
  });
  assert.deepEqual(methods, ["eth_requestAccounts"]);
  assert.deepEqual(session.accounts, [account]);
});

test("a late authorization cannot start adoption after the attempt times out", async () => {
  let release!: (accounts: string[]) => void;
  let adopted = false;
  const authorization = new Promise<string[]>((resolve) => {
    release = resolve;
  });
  const connector = {
    id: "im.token",
    getProvider: async () => ({ request: () => authorization }),
    connect: async () => {
      adopted = true;
      return { accounts: [account], chainId: 11155111 };
    },
  } as unknown as Connector;
  await assert.rejects(
    connectInjectedWallet({
      connector,
      connect: (guarded) => guarded.connect(),
      timeoutMs: 10,
    }),
    WalletConnectTimeoutError,
  );
  release([account]);
  await authorization;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(adopted, false);
});
