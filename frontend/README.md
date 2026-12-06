# Everhomie demo (AgentSeat flow)

The **DAO governance** tab shows proposals, approval counts, and proposed actions from both the [current Sepolia deployment](../deployments/sepolia.json) and the [original DAO](../deployments/sepolia-original.json). Anyone can open the tab and review proposals without connecting a wallet. Use **Connect Wallet** to sign eligible actions. The **Wrong network** button switches the active wallet to Sepolia. Aragon checks each action against the DAO that created the proposal.

WalletConnect uses Everstrat's public project ID by default. To use a different Reown project, set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` at build time and add the deployment's origin to that project's allowlist.

Review the proposed actions before confirming in your wallet. Direct multisig approvals may also execute the proposal. Human SPP proposals show the approvals, timelock and any ERC-8004 execution window. Agent proposals support guardian veto and execution when ready.

A guardian of the current DAO can choose **Add guardian** and enter a wallet address or ENS name. For ENS, select Ethereum Mainnet or Sepolia and check the resolved address before creating the proposal. The proposal records that wallet address and the proposer's first approval. Other eligible guardians can choose **Approve and try to execute**. The wallet joins when the proposal executes, with the approval threshold unchanged.

The **Agent demo** and **Governance demo** tabs run the original simulation with sample data. They work without a wallet or RPC access.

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

## Test paths

- **Agent proposals.** Open Demo settings to choose an operation and a scenario. For the full flow, start at Draft, simulate submission, fast-forward review, and confirm execution. Check the WETH budget and open Proposal details for the sample receipt.
- **Veto and pause.** Switch to Guardian to veto a pending proposal or pause the agent. Try executing while paused.
- **DAO governance.** Pick a change, approve as two distinct guardians, fast-forward the timelock, then execute. Use Resume agent to lift a pause. Try the budget change and check the new limit in Agent proposals.
- **Failures.** Open Demo settings and use the scenario picker to try a market move, a WETH budget limit, an exhausted execution count, cooldown, invalid intent, failed signature, or expiry.

`bun run check` runs linting and type checks. `bun test` runs the simulation tests.
