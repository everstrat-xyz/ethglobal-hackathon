import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promptLine } from "./prompts.mjs";
import {
  client, decodeAddress, decodeBytesAt, decodeUint, dnsEncode, encodeDynamic, encodeStatic,
  keccak256, namehash, sameAddr, strip, word,
} from "../chain.mjs";
import { readKey } from "./secrets.mjs";

export const DEFAULT_ENS_RPC = "https://ethereum-rpc.publicnode.com";
const REGISTRAR = "0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81";
const REGISTRY = "0xf60aba43e1f7f3dab1186ff03b561401c9df85e2";
const FACTORY = "0x77510ba162dfea3d8989e3f0928a691b345730d2";
const RESOLVER_IMPL = "0x565b0f456a04ac9b48758190e90030623cff57c5";
const RESOLVER_ROOT = "0x1000000000000000000000001111111110000000000000000000000011111111";
const UNIVERSAL = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
export const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const ZERO = "0x" + "00".repeat(20);
const EMPTY_REF = "0x" + "00".repeat(32);
const YEAR = 31536000n;

function bytesTail(bytes) {
  const length = bytes.length / 2;
  return word(length) + bytes.padEnd(Math.ceil(length / 32) * 64, "0");
}

function labelCall(signature, label, ...args) {
  return encodeStatic(signature, BigInt(32 * (args.length + 1)), ...args) + bytesTail(Buffer.from(label).toString("hex"));
}

function normalizeName(input) {
  if (typeof input !== "string") throw new Error("supply a name with --ens <name.eth>");
  const name = input.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.eth$/.test(name) || name.slice(0, -4).includes("--")) {
    throw new Error("choose a .eth name with 3–63 letters, digits or single internal hyphens");
  }
  return name;
}

export const usdc = (n) => `${n / 1_000_000n}.${String(n % 1_000_000n).padStart(6, "0")}`;

function priceCap(value) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(String(value))) throw new Error("--ens-max-usdc takes a USDC amount (up to six decimal places)");
  const [whole, fraction = ""] = String(value).split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

export async function planEns(ctx) {
  const ens = client(ctx.ensRpc);
  if (BigInt(await ens.rpc("eth_chainId", [])) !== 1n) throw new Error("--ens-rpc must point to Ethereum Mainnet");
  const name = normalizeName(ctx.opt.ens ?? ctx.state.operatorEns ?? await promptLine(
    "Agent ENS name (example.eth): ", "supply the agent's new .eth name with --ens <name.eth>",
  ));
  if (ctx.state.operatorEns && ctx.state.operatorEns !== name) {
    throw new Error(`state belongs to ${ctx.state.operatorEns}; use a different local agent name for ${name}`);
  }
  const label = name.slice(0, -4);
  const registrar = (signature, ...args) => ens.call(REGISTRAR, encodeStatic(signature, ...args));
  const ownerOfName = async () => decodeAddress(await ens.call(REGISTRY, encodeStatic("getOwner(uint256)", keccak256(label))));
  const available = decodeUint(await ens.call(REGISTRAR, labelCall("isAvailable(string)", label))) === 1n;
  const owner = available ? ZERO : await ownerOfName();
  const resolveName = async () => {
    const data = encodeDynamic("resolve(bytes,bytes)", dnsEncode(name), encodeStatic("addr(bytes32)", namehash(name)));
    const result = await ens.call(UNIVERSAL, data);
    return { address: decodeAddress(decodeBytesAt(result)), resolver: decodeAddress(result, 1) };
  };
  const quote = async () => {
    const raw = await ens.call(REGISTRAR, labelCall("getRegisterPrice(string,uint64,address)", label, YEAR, USDC));
    return decodeUint(raw) + decodeUint(raw, 1);
  };
  const price = async (includeBuffer = false) => {
    if (!available) return 0n;
    const cap = priceCap(ctx.opt["ens-max-usdc"] ?? "9");
    const fee = await quote();
    if (fee > cap) throw new Error(`${name} costs ${usdc(fee)} USDC, above the ${usdc(cap)} USDC cap (--ens-max-usdc)`);
    if (!includeBuffer) return fee;
    const buffered = fee + (fee + 999n) / 1000n;
    return buffered < cap ? buffered : cap;
  };
  if (available) ctx.log(`    ENS ${name} is available — ${usdc(await price())} USDC for one year, plus Ethereum gas`);
  return { name, label, owner, available, ens, registrar, ownerOfName, resolveName, price };
}

export async function registerEns(ctx, plan, approvedPrice) {
  const { name, label, available, ens, registrar, price, ownerOfName, resolveName } = plan;
  const { sendWith } = await ctx.keydLib();
  const address = ctx.operator;
  if (!available && sameAddr((await resolveName()).address, address)) {
    ctx.log(`    ENS verified: ${name} is owned by and resolves to ${address}`);
    return;
  }
  const salt = keccak256(`everfleet resolver for ${name}`);
  const resolver = decodeAddress(await ens.call(FACTORY, encodeStatic("predictProxyAddress(address,uint256)", address, salt)));
  const send = async (to, data, description) => {
    const receipt = await sendWith(ctx.operatorKey, to, data, ctx.ensRpc);
    if (receipt.status !== "success") throw new Error(`${description} failed: ${receipt.hash}`);
    ctx.log(`    ${description}: ${receipt.hash}`);
  };
  if (available) {
    const initialPrice = await price();
    if (initialPrice > approvedPrice) return "ENS price increased. Rerun to review the new budget.";
    const balance = decodeUint(await ens.call(USDC, encodeStatic("balanceOf(address)", address)));
    const gas = BigInt(await ens.rpc("eth_getBalance", [address, "latest"]));
    if (balance < initialPrice || gas === 0n) {
      return `wallet ${address} needs ${usdc(initialPrice)} USDC and Ethereum Mainnet gas to register ${name}`;
    }

    const path = join(ctx.dir, "ens-commitment.secret");
    if (!existsSync(path)) writeFileSync(path, "0x" + randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    const secret = "0x" + Buffer.from(readKey(path)).toString("hex");
    const args = [address, secret, ZERO, resolver, YEAR];
    const commitment = await ens.call(REGISTRAR, labelCall("makeCommitment(string,address,bytes32,address,address,uint64,bytes32)", label, ...args, EMPTY_REF));
    const timestamp = async () => BigInt((await ens.rpc("eth_getBlockByNumber", ["latest", false])).timestamp);
    const [recordedAt, minAge, maxAge, now] = await Promise.all([
      registrar("commitmentAt(bytes32)", commitment).then(decodeUint),
      registrar("MIN_COMMITMENT_AGE()").then(decodeUint),
      registrar("MAX_COMMITMENT_AGE()").then(decodeUint),
      timestamp(),
    ]);
    let readyAt = recordedAt + minAge;
    if (!recordedAt || now >= recordedAt + maxAge) {
      await send(REGISTRAR, encodeStatic("commit(bytes32)", commitment), "ENS commitment");
      readyAt = decodeUint(await registrar("commitmentAt(bytes32)", commitment)) + minAge;
    }
    // Let an ordinary invocation finish the commit/reveal. Persisted wallet and secret also allow an interrupted run to resume.
    for (let waits = 0; await timestamp() < readyAt; waits++) {
      if (waits >= 36) return `ENS commitment is still maturing; rerun to finish registering ${name}`;
      await ctx.sleep(5000);
    }
    const finalPrice = await price();
    if (finalPrice > balance || finalPrice > approvedPrice) return "ENS price increased. Rerun to review the new budget.";
    const allowance = decodeUint(await ens.call(USDC, encodeStatic("allowance(address,address)", address, REGISTRAR)));
    if (allowance !== approvedPrice) await send(USDC, encodeStatic("approve(address,uint256)", REGISTRAR, approvedPrice), "ENS payment approval");
    if (await ens.code(resolver) === "0x") {
      // initialize([(wallet, rootRoles)], []) on the agent's dedicated PermissionedResolver.
      const init = encodeStatic("initialize((address,uint256)[],bytes[])", 64n, 160n, 1n, address, RESOLVER_ROOT, 0n);
      const deploy = encodeStatic("deployProxy(address,uint256,bytes)", RESOLVER_IMPL, salt, 96n) + bytesTail(strip(init));
      await send(FACTORY, deploy, "ENS resolver deployment");
    }
    await send(REGISTRAR, labelCall("register(string,address,bytes32,address,address,uint64,address,bytes32)", label, ...args, USDC, EMPTY_REF), "ENS registration");
  }

  if (!sameAddr(await ownerOfName(), address)) throw new Error(`${name} is owned by a different wallet`);
  const record = await resolveName();
  if (!sameAddr(record.address, address)) {
    if (!sameAddr(record.resolver, resolver) || (record.address !== ZERO && record.address !== "0x")) {
      throw new Error(`set the Ethereum address of ${name} to ${address} in the ENS app, then rerun`);
    }
    const dns = bytesTail(strip(dnsEncode(name)));
    const data = encodeStatic("setAddress(bytes,uint256,bytes)", 96n, 60n, 96n + BigInt(dns.length / 2))
      + dns + bytesTail(strip(address));
    await send(record.resolver, data, "ENS address record");
  }
  if (!sameAddr((await resolveName()).address, address)) throw new Error(`${name} does not resolve to ${address}`);
  ctx.log(`    ENS verified: ${name} is owned by and resolves to ${address}`);
}
