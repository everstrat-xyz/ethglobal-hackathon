import { sepolia } from "viem/chains";
import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors/injected";
import { walletConnect } from "wagmi/connectors/walletConnect";
import { rpcUrl } from "../agent-seat/live/contracts";

const projectId =
  process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() ||
  "8e8225cb8aee8af5dbd455340267f0de";

export const walletConfig = createConfig({
  chains: [sepolia],
  ssr: true,
  ...(typeof window === "undefined" ? { storage: null } : {}),
  multiInjectedProviderDiscovery: true,
  transports: { [sepolia.id]: http(rpcUrl) },
  connectors: [
    injected({ shimDisconnect: true }),
    // WalletConnect uses IndexedDB during setup, which is only available in the browser.
    ...(typeof window === "undefined"
      ? []
      : [
          walletConnect({
            projectId,
            showQrModal: true,
            metadata: {
              name: "Everhomie · Everstrat",
              description: "Agent Seat governance on Sepolia",
              url: window.location.origin,
              icons: [`${window.location.origin}/favicon.ico`],
            },
          }),
        ]),
  ],
});
