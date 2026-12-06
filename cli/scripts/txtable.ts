// Foundry broadcast JSON -> markdown tx table for the README and SUBMISSION.md.
//
//   pnpm txtable [broadcast.json ...]
//
// With no arguments it reads every contracts/broadcast/**/run-latest.json (dry runs skipped).
// Each transaction becomes one row: what it did, network, tx link, address, status, gas, block.
// Runs on Node >= 22.18 with no dependencies (native type stripping).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

type BroadcastTx = {
  hash: string | null;
  transactionType: string;
  contractName: string | null;
  contractAddress: string | null;
  function: string | null;
  transaction: { to?: string | null };
};

type Receipt = {
  transactionHash: string;
  status: string;
  blockNumber: string;
  gasUsed: string;
  contractAddress?: string | null;
};

type Broadcast = { transactions: BroadcastTx[]; receipts?: Receipt[]; chain: number };

export type Row = {
  what: string;
  network: string;
  tx: string;
  address: string;
  status: string;
  gas: string;
  block: string;
};

const NETWORKS: Record<number, { name: string; explorer: string }> = {
  1: { name: "Mainnet", explorer: "https://etherscan.io" },
  11155111: { name: "Sepolia", explorer: "https://sepolia.etherscan.io" },
  8453: { name: "Base", explorer: "https://basescan.org" },
  84532: { name: "Base Sepolia", explorer: "https://sepolia.basescan.org" },
};

const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;
const cell = (s: string) => s.replace(/\|/g, "\\|");
const hexNum = (h: string | undefined) => (h ? Number.parseInt(h, 16) : Number.NaN);

function link(explorer: string | undefined, kind: "tx" | "address", h: string | null | undefined): string {
  if (!h) return "";
  return explorer ? `[\`${short(h)}\`](${explorer}/${kind}/${h})` : `\`${short(h)}\``;
}

function describe(t: BroadcastTx): string {
  if (t.transactionType === "CREATE" || t.transactionType === "CREATE2") {
    return `deploy \`${t.contractName ?? "contract"}\``;
  }
  const fn = t.function ? t.function.split("(")[0] : "call";
  const target = t.contractName ?? (t.transaction.to ? short(t.transaction.to) : "?");
  return `\`${target}.${fn}\``;
}

export function rowsFrom(b: Broadcast): Row[] {
  const net = NETWORKS[b.chain];
  const receipts = new Map((b.receipts ?? []).map((r) => [r.transactionHash.toLowerCase(), r]));
  return b.transactions.map((t) => {
    const r = t.hash ? receipts.get(t.hash.toLowerCase()) : undefined;
    const status = !t.hash ? "not sent" : !r ? "no receipt" : hexNum(r.status) === 1 ? "ok" : "failed";
    const addr = t.contractAddress ?? r?.contractAddress ?? t.transaction.to ?? null;
    const gas = hexNum(r?.gasUsed);
    const block = hexNum(r?.blockNumber);
    return {
      what: describe(t),
      network: net?.name ?? `chain ${b.chain}`,
      tx: link(net?.explorer, "tx", t.hash),
      address: link(net?.explorer, "address", addr),
      status,
      gas: Number.isNaN(gas) ? "" : gas.toLocaleString("en-US"),
      block: Number.isNaN(block) ? "" : String(block),
    };
  });
}

export function render(rows: Row[]): string {
  const head = "| # | What | Network | Tx | Address | Status | Gas used | Block |\n|---|---|---|---|---|---|---|---|";
  const body = rows.map(
    (r, i) => `| ${i + 1} | ${cell(r.what)} | ${r.network} | ${r.tx} | ${r.address} | ${r.status} | ${r.gas} | ${r.block} |`,
  );
  return [head, ...body].join("\n");
}

function findRunLatest(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "dry-run") out.push(...findRunLatest(p));
    } else if (name === "run-latest.json") {
      out.push(p);
    }
  }
  return out;
}

function main(argv: string[]): number {
  const here = import.meta.dirname;
  const files = argv.length > 0 ? argv : findRunLatest(join(here, "..", "contracts", "broadcast"));
  if (files.length === 0) {
    console.error("No broadcast files. Usage: pnpm txtable [contracts/broadcast/<Script>.s.sol/<chainId>/run-latest.json ...]");
    return 1;
  }
  const rows = files.flatMap((f) => rowsFrom(JSON.parse(readFileSync(f, "utf8")) as Broadcast));
  console.log(render(rows));
  return 0;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
