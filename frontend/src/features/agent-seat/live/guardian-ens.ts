import { createPublicClient, http } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { governanceClient } from "./contracts";
import { parseGuardianAddress } from "./proposal";

type EnsNetwork = "ethereum" | "sepolia";

export type GuardianEnsName = {
  name: string;
  network: EnsNetwork;
};

const mainnetEnsClient = createPublicClient({
  chain: mainnet,
  transport: http("https://ethereum-rpc.publicnode.com", { timeout: 8_000 }),
});

export function parseGuardianEnsName(input: string) {
  const name = input.trim();
  if (!name.includes(".")) return undefined;
  try {
    return normalize(name);
  } catch {
    return undefined;
  }
}

export async function resolveGuardianEnsAddress({
  name,
  network,
}: GuardianEnsName) {
  const client = network === "sepolia" ? governanceClient : mainnetEnsClient;
  const address = await client.getEnsAddress({ name });
  return address ? (parseGuardianAddress(address) ?? null) : null;
}
