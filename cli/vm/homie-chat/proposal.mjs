// Pure helpers for the Homie chat gateway: the AgentSeat proposal digest and calldata, the intent the
// gateway builds from the model's two numbers, and the parser for the model's reply. No I/O here.
import { keccak_256 } from "@noble/hashes/sha3.js";

export const strip = (h) => h.replace(/^0x/, "").toLowerCase();
export const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const addrWord = (a) => strip(a).padStart(64, "0");
export const keccak = (hex) => "0x" + Buffer.from(keccak_256(Buffer.from(strip(hex), "hex"))).toString("hex");
export const keccakText = (s) => "0x" + Buffer.from(keccak_256(Buffer.from(s, "utf8"))).toString("hex");
export const selector = (sig) => keccakText(sig).slice(0, 10);

export const TYPEHASH = keccakText(
  "AgentProposal(uint256 chainId,address seat,address spp,uint256 agentId,uint64 keyEpoch,uint256 nonce,bytes32 actionsHash,bytes32 metadataHash,uint64 deadline)",
);
export const SEL_ATTEST = selector("attestPQ(bytes32,bytes,uint64)");
export const SEL_PROPOSE = selector("propose((address,uint256,bytes)[],bytes,uint64,bytes,bytes,bytes)");
export const PK_LEN = 1312;
export const SIG_LEN = 2420;

function bytesTail(hex) {
  const data = strip(hex);
  const len = data.length / 2;
  return word(len) + data.padEnd(Math.ceil(len / 32) * 64, "0");
}

/** ABI body of `(address,uint256,bytes)[]` (length, element offsets, tuples), without the outer offset. */
export function actionsArray(actions) {
  const bodies = actions.map((a) => addrWord(a.to) + word(a.value) + word(0x60) + bytesTail(a.data));
  const offsets = [];
  let at = 32 * actions.length;
  for (const body of bodies) {
    offsets.push(word(at));
    at += body.length / 2;
  }
  return word(actions.length) + offsets.join("") + bodies.join("");
}

/** keccak256(abi.encode(actions)), as AgentSeat.propose hashes them. */
export const actionsHash = (actions) => keccak(word(0x20) + actionsArray(actions));

/** The digest AgentSeat.propose rebuilds and attestPQ must have approved (see AgentSeat.sol). */
export function proposalDigest({ chainId, seat, spp, agentId, keyEpoch, nonce, actions, metadata, deadline }) {
  return keccak(
    strip(TYPEHASH) + word(chainId) + addrWord(seat) + addrWord(spp) + word(agentId) + word(keyEpoch) + word(nonce)
      + strip(actionsHash(actions)) + strip(keccak(metadata)) + word(deadline),
  );
}

export function attestCalldata(digest, pkSigMsg, deadline) {
  return SEL_ATTEST + strip(digest) + word(0x60) + word(deadline) + bytesTail(pkSigMsg);
}

/** propose(actions, metadata, deadline, pqPk, pqSig, verifiedOn) */
export function proposeCalldata({ actions, metadata, deadline, pk, sig, verifiedOn = "0x" }) {
  const tails = [actionsArray(actions), bytesTail(metadata), null, bytesTail(pk), bytesTail(sig), bytesTail(verifiedOn)];
  let at = 32 * tails.length;
  const head = tails.map((tail) => {
    if (tail === null) return word(deadline);
    const offset = word(at);
    at += tail.length / 2;
    return offset;
  });
  return SEL_PROPOSE + head.join("") + tails.filter((t) => t !== null).join("");
}

/** Split keyd's `pk ‖ sig ‖ digest` into the two pieces propose takes. */
export function splitPkSigMsg(pkSigMsg, digest) {
  const raw = strip(pkSigMsg);
  if (raw.length !== 2 * (PK_LEN + SIG_LEN + 32)) throw new Error("pq-sign returned the wrong length");
  if (raw.slice(2 * (PK_LEN + SIG_LEN)) !== strip(digest)) throw new Error("pq-sign signed a different digest");
  return { pk: "0x" + raw.slice(0, 2 * PK_LEN), sig: "0x" + raw.slice(2 * PK_LEN, 2 * (PK_LEN + SIG_LEN)) };
}

export const utf8Hex = (s) => "0x" + Buffer.from(s, "utf8").toString("hex");

const SPACING = { 100: 1, 500: 10, 3000: 60, 10000: 200 };
const Q96 = 2 ** 96;

/** "0.0025" (WETH) → wei as a decimal string, or null if it is not a plain positive decimal. */
export function parseWeth(value) {
  const s = typeof value === "number" ? String(value) : value;
  if (typeof s !== "string" || !/^\d{1,6}(\.\d{1,18})?$/.test(s.trim())) return null;
  const [whole, frac = ""] = s.trim().split(".");
  const wei = BigInt(whole) * 10n ** 18n + BigInt(frac.padEnd(18, "0"));
  return wei > 0n ? wei : null;
}

/**
 * The model only chooses how much WETH and how wide. Everything else comes from dao.json and chain
 * reads: the pool, the centre (the pool's TWAP, which the envelope measures against), the other
 * token's amount at the current price, the recipient and the deadline.
 */
export function buildMintIntent({ cfg, pool, twapTick, sqrtPriceX96, wethWei, widthTicks, now, deadlineSeconds }) {
  const spacing = SPACING[pool.fee];
  if (!spacing) throw new Error(`pool fee ${pool.fee} has no known tick spacing`);
  const width = Math.round(widthTicks / spacing) * spacing;
  const lower = Math.round((twapTick - width / 2) / spacing) * spacing;
  const upper = lower + width;
  const weth = cfg.weth.toLowerCase();
  const wethIs0 = pool.token0.toLowerCase() === weth;
  if (!wethIs0 && pool.token1.toLowerCase() !== weth) throw new Error("pool has no WETH leg");

  const sqrtP = Number(BigInt(sqrtPriceX96)) / Q96;
  const sqrtA = Math.sqrt(1.0001 ** lower);
  const sqrtB = Math.sqrt(1.0001 ** upper);
  if (!(sqrtA < sqrtP && sqrtP < sqrtB)) throw new Error("the current price is outside the range around the TWAP; the pool is moving, try again later");
  const w = Number(wethWei);
  // Liquidity from the WETH side, then the other token's amount for that liquidity at the current price.
  const other = wethIs0
    ? (w * sqrtP * sqrtB) / (sqrtB - sqrtP) * (sqrtP - sqrtA)
    : (w / (sqrtP - sqrtA)) * (sqrtB - sqrtP) / (sqrtP * sqrtB);
  const otherAmount = BigInt(Math.ceil(other)).toString();
  const wethAmount = wethWei.toString();

  return {
    schema: "everstrat/proposal-intent/v1",
    kind: "lp-mint",
    chainId: cfg.chainId,
    pool: { token0: pool.token0, token1: pool.token1, fee: pool.fee },
    range: { tickLower: lower, tickUpper: upper },
    amounts: { amount0: wethIs0 ? wethAmount : otherAmount, amount1: wethIs0 ? otherAmount : wethAmount },
    recipient: cfg.dao,
    deadline: now + deadlineSeconds,
    notionalWeth: wethAmount,
    metadata: {
      summary: `Homie web chat: open a Uniswap v3 position, ${formatWeth(wethWei)} WETH, ticks ${lower} to ${upper} around the pool TWAP. The DAO receives the position.`,
    },
  };
}

export function formatWeth(wei) {
  const s = BigInt(wei).toString().padStart(19, "0");
  const frac = s.slice(-18).replace(/0+$/, "");
  return `${s.slice(0, -18).replace(/^0+(?=\d)/, "")}${frac ? "." + frac : ""}`;
}

const BLOCK = /```homie-intent\s*\n([\s\S]*?)```/g;

/**
 * The model ends its answer with a fenced `homie-intent` block when, and only when, it asks for a
 * position. Returns the visible reply (block removed) and the request it carried, if any.
 */
export function parseModelReply(stdout) {
  const text = stdout.replace(/\r/g, "").replace(/\n*session_id:.*$/s, "").trim();
  const blocks = [...text.matchAll(BLOCK)];
  const reply = text.replace(BLOCK, "").trim();
  if (!blocks.length) return { reply, request: null };
  let raw;
  try { raw = JSON.parse(blocks.at(-1)[1]); }
  catch { return { reply, request: null, error: "the model's intent block is not valid JSON" }; }
  const keys = Object.keys(raw ?? {}).sort().join(",");
  if (keys !== "action,wethAmount,widthTicks" || raw.action !== "open-position") {
    return { reply, request: null, error: "the model's intent block has unexpected fields" };
  }
  const wethWei = parseWeth(raw.wethAmount);
  if (wethWei === null || !Number.isInteger(raw.widthTicks) || raw.widthTicks <= 0) {
    return { reply, request: null, error: "the model's intent block has an invalid amount or width" };
  }
  return { reply, request: { wethWei, widthTicks: raw.widthTicks } };
}
