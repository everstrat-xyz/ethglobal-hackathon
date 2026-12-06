export interface WalletConnectorLike {
  id: string;
  name: string;
  type: string;
  uid: string;
}

export function isWalletConnectConnector(connector: WalletConnectorLike) {
  return (
    connector.type.toLowerCase() === "walletconnect" ||
    connector.id.toLowerCase() === "walletconnect"
  );
}

export function getVisibleWalletConnectors<T extends WalletConnectorLike>(
  connectors: readonly T[],
) {
  const uniqueConnectors = Array.from(
    new Map(connectors.map((connector) => [connector.uid, connector])).values(),
  );
  const walletConnectConnectors = uniqueConnectors.filter(
    isWalletConnectConnector,
  );
  const browserConnectors = uniqueConnectors.filter(
    (connector) => !isWalletConnectConnector(connector),
  );
  const announcedConnectors = browserConnectors.filter(
    (connector) => connector.id.toLowerCase() !== "injected",
  );

  const visibleBrowserConnectors =
    announcedConnectors.length > 0 ? announcedConnectors : browserConnectors;

  return [
    ...visibleBrowserConnectors.sort((first, second) =>
      first.name.localeCompare(second.name),
    ),
    ...walletConnectConnectors,
  ];
}

interface WalletErrorDetails {
  codes: Set<number>;
  messages: string[];
}

function getWalletErrorDetails(error: unknown): WalletErrorDetails {
  const details: WalletErrorDetails = {
    codes: new Set(),
    messages: [],
  };
  const visited = new Set<object>();

  const visit = (value: unknown) => {
    if (typeof value === "string") {
      details.messages.push(value.toLowerCase());
      return;
    }

    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    if ("code" in value && typeof value.code === "number") {
      details.codes.add(value.code);
    }

    if ("message" in value && typeof value.message === "string") {
      details.messages.push(value.message.toLowerCase());
    }

    if ("cause" in value) visit(value.cause);
  };

  visit(error);
  return details;
}

export function getWalletConnectionErrorMessage(error: unknown) {
  const { codes, messages } = getWalletErrorDetails(error);
  const hasMessage = (fragment: string) =>
    messages.some((message) => message.includes(fragment));

  if (codes.has(4001) || hasMessage("user rejected")) {
    return "Connection request was cancelled.";
  }

  if (
    codes.has(4900) ||
    hasMessage("provider not found") ||
    hasMessage("no provider")
  ) {
    return "This wallet is not available. Install or unlock it and try again.";
  }

  if (
    codes.has(-32002) ||
    hasMessage("already pending") ||
    hasMessage("request already pending")
  ) {
    return "A wallet request is already open. Check your wallet extension.";
  }

  if (hasMessage("timeout") || hasMessage("timed out")) {
    return "The wallet did not respond in time. Please try again.";
  }

  return "Could not connect to the wallet. Please try again.";
}

export function getWalletTransactionErrorMessage(error: unknown) {
  const { codes } = getWalletErrorDetails(error);
  if (codes.has(4001)) return "You declined the request in your wallet.";
  if (codes.has(-32002)) return "Complete the open request in your wallet.";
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
