import { existsSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256 } from "../chain.mjs";
import { readSecretFile } from "./secrets.mjs";

const journalPath = (ctx) => join(ctx.dir, "mainnet-payment.json");

/** Retry the same signed transaction after an interruption. Only one payment can be in flight per profile. */
export async function resumeMainnetPayment(ctx, ens) {
  const path = journalPath(ctx);
  if (!existsSync(path)) return;
  const payment = JSON.parse(readSecretFile(path, "mainnet payment journal"));
  const { action, hash, raw, deadline } = payment;
  if (!["swap", "aleph"].includes(action) || !/^0x[\da-f]+$/i.test(raw) || hash !== keccak256(raw)) {
    throw new Error("invalid pending mainnet payment journal");
  }
  const receiptFor = () => ens.rpc("eth_getTransactionReceipt", [hash]);
  let receipt = await receiptFor();
  if (!receipt && !await ens.rpc("eth_getTransactionByHash", [hash])) {
    const now = BigInt((await ens.rpc("eth_getBlockByNumber", ["latest", false])).timestamp);
    if (deadline && now >= BigInt(deadline)) {
      unlinkSync(path);
      throw new Error(`the unconfirmed swap quote expired. Rerun to review a fresh quote (${hash})`);
    }
    try {
      const submitted = await ens.rpc("eth_sendRawTransaction", [raw]);
      if (submitted !== hash) throw new Error("unexpected transaction hash");
    } catch (error) {
      // An RPC may return an error after another replica accepted the transaction.
      if (!await ens.rpc("eth_getTransactionByHash", [hash]) && !await receiptFor()) {
        throw new Error(`Mainnet ${action} ${hash} could not be confirmed (${error.message}). Rerun to resume the same payment.`);
      }
    }
  }
  ctx.log(`    Mainnet ${action} transaction ${hash}`);
  for (let attempt = 0; !receipt && attempt < 24; attempt++) {
    receipt = await receiptFor();
    if (!receipt) await ctx.sleep(5000);
  }
  if (!receipt) return `waiting for Mainnet ${action} ${hash} to confirm. Rerun to resume the same payment.`;
  if (receipt.status === "0x1" && action === "aleph") {
    ctx.state.alephCreditPayment = hash;
    ctx.save();
  }
  unlinkSync(path);
  if (receipt.status !== "0x1") throw new Error(`Mainnet ${action} reverted (${hash}). Rerun to review a new quote.`);
}

export async function sendMainnetPayment(ctx, ens, { action, to, data, value = 0n, deadline }) {
  const path = journalPath(ctx);
  if (existsSync(path)) throw new Error("resume the pending mainnet payment before starting a new one");
  const { buildSignedTransaction } = await ctx.keydLib();
  const raw = await buildSignedTransaction(ctx.operatorKey, to, data, ctx.ensRpc, value);
  const payment = { action, hash: keccak256(raw), raw, ...(deadline && { deadline: String(deadline) }) };
  writeFileSync(path + ".tmp", JSON.stringify(payment), { mode: 0o600 });
  renameSync(path + ".tmp", path);
  return resumeMainnetPayment(ctx, ens);
}
