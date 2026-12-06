import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  getVisibleWalletConnectors,
  getWalletConnectionErrorMessage,
} from "./walletConnectUtils";

const connector = (id: string, name: string, type = "injected") => ({
  id,
  name,
  type,
  uid: `${id}-${name}`,
});

describe("getVisibleWalletConnectors", () => {
  test("shows every EIP-6963 wallet and hides the duplicate legacy fallback", () => {
    const result = getVisibleWalletConnectors([
      connector("injected", "Browser wallet"),
      connector("io.metamask", "MetaMask"),
      connector("io.rabby", "Rabby Wallet"),
      connector("walletConnect", "WalletConnect", "walletConnect"),
    ]);

    assert.deepEqual(
      result.map(({ name }) => name),
      ["MetaMask", "Rabby Wallet", "WalletConnect"],
    );
  });

  test("keeps the legacy injected fallback when no wallet announces EIP-6963", () => {
    const result = getVisibleWalletConnectors([
      connector("injected", "Browser wallet"),
    ]);

    assert.equal(result.length, 1);
    assert.equal(result[0]?.id, "injected");
  });

  test("deduplicates repeated announcements and keeps WalletConnect last", () => {
    const rabby = connector("io.rabby", "Rabby Wallet");
    const result = getVisibleWalletConnectors([
      connector("walletConnect", "WalletConnect", "walletConnect"),
      connector("io.metamask", "MetaMask"),
      rabby,
      rabby,
    ]);

    assert.deepEqual(
      result.map(({ name }) => name),
      ["MetaMask", "Rabby Wallet", "WalletConnect"],
    );
  });
});

describe("getWalletConnectionErrorMessage", () => {
  test("maps nested user rejection errors", () => {
    assert.equal(
      getWalletConnectionErrorMessage({ cause: { code: 4001 } }),
      "Connection request was cancelled.",
    );
  });

  test("maps the EIP-1193 request-pending code through a nested cause", () => {
    assert.equal(
      getWalletConnectionErrorMessage({
        message: "Connector request failed",
        cause: { code: -32002 },
      }),
      "A wallet request is already open. Check your wallet extension.",
    );
  });

  test("maps nested provider and timeout messages", () => {
    assert.equal(
      getWalletConnectionErrorMessage({
        cause: new Error("Provider not found"),
      }),
      "This wallet is not available. Install or unlock it and try again.",
    );
    assert.equal(
      getWalletConnectionErrorMessage({ cause: "Request timed out" }),
      "The wallet did not respond in time. Please try again.",
    );
  });

  test("handles cyclic error causes without recursing forever", () => {
    const error: { message: string; cause?: unknown } = {
      message: "Unknown connector failure",
    };
    error.cause = error;

    assert.equal(
      getWalletConnectionErrorMessage(error),
      "Could not connect to the wallet. Please try again.",
    );
  });

  test("does not leak unknown provider errors to the interface", () => {
    assert.equal(
      getWalletConnectionErrorMessage(new Error("internal rpc secret")),
      "Could not connect to the wallet. Please try again.",
    );
  });
});
