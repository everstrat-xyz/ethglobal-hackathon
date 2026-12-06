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

## Chat with Homie

The **Chat with Homie** tab sends each message to `/api/homie/chat/`, a server route in this app. The route forwards it to the agent's chat gateway on the VM ([`cli/vm/homie-chat`](../cli/vm/homie-chat)) and passes back Homie's reply, the proposal draft with its validation result and, once a proposal is submitted, its progress: the attestPQ and propose transactions and the proposal ID.

Set these server-only variables in the Vercel project (never with a `NEXT_PUBLIC_` prefix):

| Variable | Value |
| --- | --- |
| `HOMIE_CHAT_URL` | Base URL of the gateway, for example `http://<vm-ipv4>:<mapped-port>` |
| `HOMIE_CHAT_TOKEN` | The bearer token from `/etc/homie-chat.env` on the VM |

Without them the tab shows an offline notice and the rest of the site works as before. The route accepts same-origin requests only, caps messages at 600 characters, allows each visitor 6 messages per 10 minutes and everyone 60 per hour (per server instance), and gives up on the gateway after 55 seconds. The gateway applies its own limits, which are the ones that count.

## Build and deploy

`bun run build` produces a Next.js server build. The chat needs a server route, so the static `out/` export is gone: deploy with the Next.js framework preset on Vercel, with no Output Directory override.

`bun run check` runs linting and type checks. `bun test` runs the unit tests.
