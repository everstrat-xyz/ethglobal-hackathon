import { isAddress } from "viem";
import type { Connector } from "wagmi";

// One deadline for provider discovery, authorization, and session adoption.
export const WALLET_CONNECT_TIMEOUT_MS = 60_000;

export class WalletConnectTimeoutError extends Error {
  constructor() {
    super("The wallet request timed out.");
    this.name = "WalletConnectTimeoutError";
  }
}

export async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new WalletConnectTimeoutError();
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

interface AccountsProvider {
  request(args: { method: "eth_requestAccounts" }): Promise<unknown>;
}

/**
 * imToken's in-app provider never answers `wallet_requestPermissions`, which
 * wagmi's injected connector sends before `eth_requestAccounts`, so connecting
 * hangs without a prompt. Provider flags are untrusted; read them defensively.
 */
export function skipsPermissionsRequest(
  connector: { id: string },
  provider: unknown,
) {
  if (connector.id.toLowerCase() === "im.token") return true;
  try {
    return (provider as { isImToken?: unknown } | null)?.isImToken === true;
  } catch {
    return false;
  }
}

export async function connectInjectedWallet<T>({
  connector,
  connect,
  timeoutMs = WALLET_CONNECT_TIMEOUT_MS,
}: {
  connector: Connector;
  connect: (connector: Connector) => Promise<T>;
  timeoutMs?: number;
}) {
  // Bound the connector method, not the wagmi mutation: wagmi must receive the
  // rejection before it commits a connection, including after a late response.
  // Keep the original uid/emitter so disconnect and provider events still work.
  const guardedConnector: Connector = {
    ...connector,
    async connect<withCapabilities extends boolean = false>(
      parameters?: Parameters<Connector["connect"]>[0],
    ) {
      return withTimeout(async (signal) => {
        const provider = await connector.getProvider();
        signal.throwIfAborted();
        const isReconnecting = skipsPermissionsRequest(connector, provider);

        if (isReconnecting) {
          const accounts = await (provider as AccountsProvider).request({
            method: "eth_requestAccounts",
          });
          // EIP-1193 requests cannot be cancelled. Prevent a late authorization
          // from starting adoption after this attempt has already timed out.
          signal.throwIfAborted();
          assertAccounts(accounts);
        }

        const session = await connector.connect<withCapabilities>({
          ...parameters,
          isReconnecting,
        });
        signal.throwIfAborted();
        // The injected reconnect path can swallow eth_accounts errors and
        // return []. Validate the actual session before wagmi marks connected.
        assertAccounts(session.accounts);
        return session;
      }, timeoutMs);
    },
  };

  return connect(guardedConnector);
}

function assertAccounts(accounts: unknown) {
  if (!Array.isArray(accounts) || accounts.length === 0)
    throw new Error("The wallet returned no accounts.");
  if (
    !accounts.every((account) => {
      const address =
        typeof account === "object" && account !== null
          ? account.address
          : account;
      return typeof address === "string" && isAddress(address);
    })
  )
    throw new Error("The wallet returned invalid accounts.");
}
