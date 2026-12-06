# Everhomie demo (AgentSeat flow)

The [original Sepolia DAO](../deployments/sepolia-original.json) is active in the **DAO governance** tab. The tab also shows proposal history from the [redeployed DAO](../deployments/sepolia.json). Anyone can review proposals and approval counts without connecting a wallet. Use **Connect Wallet** to sign eligible actions. The **Wrong network** button switches the active wallet to Sepolia. Aragon checks each action against the DAO that created the proposal.

WalletConnect uses Everstrat's public project ID by default. To use a different Reown project, set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` at build time and add the deployment's origin to that project's allowlist.

Review the proposed actions before confirming in your wallet. Direct multisig approvals may also execute the proposal. Human SPP proposals show the approvals, timelock and any ERC-8004 execution window. Agent proposals support guardian veto and execution when ready.

A guardian of the current DAO can choose **Add guardian** and enter a wallet address or ENS name. For ENS, select Ethereum Mainnet or Sepolia and check the resolved address before creating the proposal. The proposal records that wallet address and the proposer's first approval. Other eligible guardians can choose **Approve and try to execute**. The wallet joins when the proposal executes, with the approval threshold unchanged.

## Run from source

```sh
bun install --frozen-lockfile
bun run dev
```

Open [Agent Seat](http://localhost:3000/agent-seat/).

## Share the demo

Run `bun run build` to generate the static site in `out/`. Serve that directory at the root of a static HTTP host, or share the zip and have testers run the following command from the extracted directory.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [the local demo](http://127.0.0.1:8080/). The exported site needs only a static HTTP server. No Bun install, wallet, RPC URL, or credentials are required for testers.

`bun run check` runs linting and type checks. `bun test` runs the unit tests.
