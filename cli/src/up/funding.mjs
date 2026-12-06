import { checksumAddress, decodeUint, encodeStatic, sameAddr, selector, strip, word } from "../chain.mjs";
import { registerEns, USDC, usdc } from "./ens.mjs";
import { resumeMainnetPayment, sendMainnetPayment } from "./mainnet-tx.mjs";
import { promptLine } from "./prompts.mjs";
import { prepareVenice } from "./secrets.mjs";
import { ok } from "./ssh.mjs";

// Ethereum Mainnet deployments from the Uniswap v3 docs, Chainlink's data
// feeds and Aleph CLI's mainnet settlement configuration.
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const QUOTER = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
const ROUTER = "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45";
const ETH_USD = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";
const USDC_USD = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";
const ALEPH_CREDITS = "0x6b55F32Ea969910838defd03746Ced5E2AE8cB8B";
const POOL_FEE = 500n;
const ONE_ETH = 10n ** 18n;
const FEE_BPS = 10000n;
export const formatEth = (wei) => `${wei / ONE_ETH}.${String(wei % ONE_ETH).padStart(18, "0").replace(/0+$/, "") || "0"}`;
const ceilDiv = (value, divisor) => (value + divisor - 1n) / divisor;
const balanceOfEth = async (ens, address) => BigInt(await ens.rpc("eth_getBalance", [address, "latest"]));
export const balanceOfUsdc = async (ens, address) => decodeUint(await ens.call(USDC, encodeStatic("balanceOf(address)", address)));

async function feedPrice(ens, feed, now, maxAge) {
  const result = await ens.call(feed, selector("latestRoundData()"));
  const price = decodeUint(result, 1);
  const updated = decodeUint(result, 3);
  if (!price || price >= (1n << 255n) || !updated || updated > now || now - updated > maxAge) {
    throw new Error("the independent Chainlink ETH/USDC price is stale or invalid");
  }
  return price;
}

export async function quoteSwap(ens, amount, now) {
  const [quoted, ethPrice, usdcPrice] = await Promise.all([
    ens.call(QUOTER, encodeStatic("quoteExactOutputSingle((address,address,uint256,uint24,uint160))",
      WETH, USDC, amount, POOL_FEE, 0n)).then(decodeUint),
    feedPrice(ens, ETH_USD, now, 7200n),
    feedPrice(ens, USDC_USD, now, 93600n),
  ]);
  // Both USD feeds have eight decimals. The difference between wei and
  // six-decimal USDC units supplies the remaining factor of 10^12.
  const fair = ceilDiv(amount * 10n ** 12n * usdcPrice, ethPrice);
  if (!quoted || quoted * 100n < fair * 98n || quoted * 100n > fair * 102n) {
    throw new Error("Uniswap's quote is more than 2% away from the Chainlink ETH/USDC price");
  }
  return quoted;
}

// SwapRouter02's deadline multicall atomically buys the exact USDC amount
// and refunds unused native ETH. Keep both calls together.
export function swapData(address, amount, maxWei, deadline) {
  const calls = [
    encodeStatic("exactOutputSingle((address,address,uint24,address,uint256,uint256,uint160))",
      WETH, USDC, POOL_FEE, address, amount, maxWei, 0n),
    selector("refundETH()"),
  ];
  let head = "", tail = "";
  for (const call of calls) {
    const bytes = strip(call);
    head += word(64 + tail.length / 2);
    tail += word(bytes.length / 2) + bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  }
  return encodeStatic("multicall(uint256,bytes[])", deadline, 64n) + word(calls.length) + head + tail;
}

function alephJson(ctx, args, label) {
  return JSON.parse(ok(ctx.spawn("aleph", args, { timeout: 20000 }), label).stdout);
}

function creditBalance(ctx, address) {
  const { credits } = alephJson(ctx, ["account", "balance", address, "--json"], "Aleph credit balance");
  if (!Number.isSafeInteger(credits) || credits < 0) throw new Error("unexpected Aleph credit balance");
  return BigInt(credits);
}

async function requiredCredits(ctx, address) {
  const { total_credits_per_hour: hourly } = alephJson(
    ctx, ["instance", "price", "--size", ctx.opt.size ?? "1vcpu-2gb", "--json"], "Aleph price",
  );
  const response = await (ctx.costsFetch ?? fetch)(
    `https://official.aleph.cloud/api/v0/costs?address=${address}&payment_type=credit`,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok) throw new Error(`Aleph's running-cost check returned HTTP ${response.status}`);
  const { summary } = await response.json();
  const existing = Number(summary?.total_cost_credit ?? NaN);
  const daily = Math.ceil(hourly * 24 + existing * 86400);
  if (!Number.isFinite(hourly) || hourly <= 0 || !Number.isFinite(existing) || existing < 0
    || !Number.isSafeInteger(daily)) throw new Error("unexpected Aleph VM price or running cost");
  ctx.log(`    Aleph VM price: ${hourly} credits per hour, ${daily} credits required for launch`);
  return BigInt(daily);
}

async function waitForCredits(ctx, address, required) {
  for (let attempt = 0; attempt < 18; attempt++) {
    if (creditBalance(ctx, address) >= required) return;
    await ctx.sleep(5000);
  }
  return `waiting for Aleph to credit Mainnet payment ${ctx.state.alephCreditPayment}. Rerun to recheck the balance.`;
}

function parseEthBudget(input) {
  const value = typeof input === "string" ? input : "";
  if (!/^\d+(?:\.\d{1,18})?$/.test(value)) throw new Error("--mainnet-max-eth takes an ETH amount");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * ONE_ETH + BigInt(fraction.padEnd(18, "0"));
}

async function calculateQuote(ctx, plan, creditsToBuy) {
  const { ens } = plan;
  const [ensFee, currentUsdc, currentEth, record] = await Promise.all([
    plan.price(true), balanceOfUsdc(ens, ctx.operator), balanceOfEth(ens, ctx.operator),
    plan.available ? null : plan.resolveName(),
  ]);
  const ensWrites = plan.available || !sameAddr(record?.address, ctx.operator);
  const total = ensFee + creditsToBuy;
  const shortfall = total > currentUsdc ? total - currentUsdc : 0n;
  if (!ensWrites && !creditsToBuy && !shortfall) {
    return { currentEth, ensFee, creditsToBuy, shortfall, maxWei: 0n, gas: 0n, target: 0n };
  }

  const { feeCaps } = await ctx.keydLib();
  const [latest, fees] = await Promise.all([ens.rpc("eth_getBlockByNumber", ["latest", false]), feeCaps(ens.rpc)]);
  const now = BigInt(latest.timestamp);
  const maxWei = shortfall ? ceilDiv(await quoteSwap(ens, shortfall, now) * (FEE_BPS + 100n), FEE_BPS) : 0n;
  const gasUnits = (plan.available ? 1_500_000n : ensWrites ? 150_000n : 0n)
    + (shortfall ? 250_000n : 0n) + (creditsToBuy ? 90_000n : 0n);
  const gas = gasUnits * fees.maxFeePerGas;
  return { currentEth, ensFee, creditsToBuy, shortfall, maxWei, gas, target: maxWei + gas };
}

function printQuote(ctx, quote) {
  if (!quote.target) return;
  ctx.log(`    Mainnet budget: ${formatEth(quote.target)} ETH including estimated gas. ENS up to ${usdc(quote.ensFee)} USDC, Aleph ${usdc(quote.creditsToBuy)} USDC, swap max ${formatEth(quote.maxWei)} ETH`);
}

/** Fund and configure providers before starting a VM. Returns a pending reason when funds or indexing are outstanding. */
export async function prepareProviders(ctx, plan, needsAleph) {
  const { ens } = plan;
  // Aleph stores credit balances against the EIP-55 address and its APIs compare case.
  const alephAddress = checksumAddress(ctx.operator);
  if (ctx.arm) {
    const waiting = await resumeMainnetPayment(ctx, ens);
    if (waiting) return waiting;
  }

  let required = 0n, buy = 0n;
  if (needsAleph) {
    required = await requiredCredits(ctx, alephAddress);
    let balance = creditBalance(ctx, alephAddress);
    ctx.log(`    Aleph balance: ${balance} credits`);
    if (balance < required && ctx.state.alephCreditPayment && ctx.arm) {
      const waiting = await waitForCredits(ctx, alephAddress, required);
      if (waiting) return waiting;
      balance = creditBalance(ctx, alephAddress);
    }
    // USDC raw units map 1:1 to Aleph credits. Round up to cents to leave
    // a small margin over the 24-hour minimum.
    if (balance < required) buy = ceilDiv(required - balance, 10000n) * 10000n;
  }

  let quote = await calculateQuote(ctx, plan, buy);
  printQuote(ctx, quote);
  if (!ctx.arm) {
    ctx.log(`    Venice: ${await prepareVenice(ctx)}`);
    return;
  }

  const cap = ctx.opt["mainnet-max-eth"] === undefined ? undefined : parseEthBudget(ctx.opt["mainnet-max-eth"]);
  const fundingMessage = (q) => {
    const deficit = q.target - q.currentEth;
    const buffered = deficit + ceilDiv(q.target, 20n);
    const rounded = ceilDiv(buffered, 10n ** 12n) * 10n ** 12n;
    return `send about ${formatEth(rounded)} ETH on Ethereum Mainnet to ${ctx.operator} (one transfer for ENS, Aleph and gas, with a 5% buffer)`;
  };
  if (cap !== undefined && quote.target > cap) throw new Error(`Mainnet budget exceeds --mainnet-max-eth (${formatEth(cap)} ETH)`);
  if (quote.currentEth < quote.target) {
    const request = fundingMessage(quote);
    if (!ctx.interactive) return `${request}. Rerun everfleet up after it arrives.`;
    ctx.log(`    Funding: ${request}. Waiting for the transfer (Ctrl+C to exit and resume later).`);
    for (let attempt = 0; quote.currentEth < quote.target && attempt < 120; attempt++) {
      await ctx.sleep(5000);
      quote.currentEth = await balanceOfEth(ens, ctx.operator);
    }
    if (quote.currentEth < quote.target) return `${fundingMessage(quote)}. Rerun everfleet up after it arrives.`;
    quote = await calculateQuote(ctx, plan, buy);
    printQuote(ctx, quote);
    if (cap !== undefined && quote.target > cap) throw new Error(`refreshed Mainnet budget exceeds --mainnet-max-eth (${formatEth(cap)} ETH)`);
    if (quote.currentEth < quote.target) return "the refreshed quote exceeds the wallet balance. Rerun to review when fees or prices change.";
  }

  if ((quote.target || needsAleph) && cap === undefined) {
    if (!ctx.interactive) return `run interactively or approve the Mainnet budget with --mainnet-max-eth ${formatEth(quote.target)}`;
    const answer = await (ctx.ask ?? promptLine)(needsAleph ? "Confirm the Mainnet setup and launch the VM? [y/N]: " : "Confirm the Mainnet setup? [y/N]: ");
    if (!/^y(?:es)?$/i.test(answer)) return "Mainnet payments cancelled";
  }
  ctx.log(`    Venice: ${await prepareVenice(ctx)}`);

  if (quote.shortfall) {
    const latest = await ens.rpc("eth_getBlockByNumber", ["latest", false]);
    const now = BigInt(latest.timestamp);
    if (await quoteSwap(ens, quote.shortfall, now) > quote.maxWei) return "Uniswap quote moved above the approved ETH limit. Rerun to review.";
    const deadline = now + 300n;
    const waiting = await sendMainnetPayment(ctx, ens, {
      action: "swap", to: ROUTER, value: quote.maxWei, deadline,
      data: swapData(ctx.operator, quote.shortfall, quote.maxWei, deadline),
    });
    if (waiting) return waiting;
  }

  const ensWaiting = await registerEns(ctx, plan, quote.ensFee);
  if (ensWaiting) return ensWaiting;

  if (buy && creditBalance(ctx, alephAddress) < required) {
    // This is the ERC-20 transfer used by Aleph's official credit buy command.
    // Paying from the agent wallet credits the same address that creates the VM.
    if (await balanceOfUsdc(ens, ctx.operator) < buy) return "USDC balance is short after ENS registration. Rerun to review the remainder.";
    const waiting = await sendMainnetPayment(ctx, ens, {
      action: "aleph", to: USDC, data: encodeStatic("transfer(address,uint256)", ALEPH_CREDITS, buy),
    });
    return waiting ?? await waitForCredits(ctx, alephAddress, required);
  }
}
