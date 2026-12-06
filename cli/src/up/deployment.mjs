import { readFileSync } from "node:fs";
import { sameAddr } from "../chain.mjs";
import { promptLine } from "./prompts.mjs";

const REQUIRED_ADDRESSES = [
  "dao", "agentSeat", "identityRegistry", "humanSpp", "agentSpp", "multisig", "guardianRelay",
  "envelope", "verifier", "universalResolver",
];
const OPTIONAL_ADDRESSES = ["agentSeatRetired", "psp"];
const ZERO_ADDRESS = "0x" + "0".repeat(40);

function address(value, label) {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^0x[\da-f]{40}$/.test(normalized) || normalized === ZERO_ADDRESS) {
    throw new Error(`${label} must be a nonzero Ethereum address (0x followed by 40 hex digits)`);
  }
  return normalized;
}

function loadManifest(path) {
  if (typeof path !== "string" || !path.trim()) throw new Error("supply a deployment manifest path with --deployment");
  return JSON.parse(readFileSync(path.trim(), "utf8"));
}

/** Copy only the public fields used by the setup and governance commands. */
function deploymentSnapshot(data, dao) {
  if (!sameAddr(address(data?.dao, "manifest dao"), dao)) throw new Error(`manifest dao ${data.dao} does not match ${dao}`);
  if (!Number.isSafeInteger(data.chainId) || data.chainId <= 0) throw new Error("manifest chainId must be a positive integer");
  const id = typeof data.agentId === "string" || Number.isSafeInteger(data.agentId) ? String(data.agentId) : "";
  const name = typeof data.ensName === "string" ? data.ensName.trim() : "";
  if (!/^[1-9]\d*$/.test(id) || BigInt(id) >= (1n << 256n)
    || !name.includes(".") || name.split(".").some((label) => !label || Buffer.byteLength(label) > 255)) {
    throw new Error(`DAO ${dao} needs a configured ERC-8004 agentId and ENS name. Supply a complete manifest with --deployment.`);
  }
  const start = data.agentSeatDeployedBlock ?? data.daoCreatedBlock;
  if (!Number.isSafeInteger(start) || start < 0) throw new Error("manifest must include agentSeatDeployedBlock or daoCreatedBlock");

  const snapshot = { chainId: data.chainId, agentId: id, ensName: name, agentSeatDeployedBlock: start };
  for (const key of REQUIRED_ADDRESSES) snapshot[key] = address(data[key], `manifest ${key}`);
  for (const key of OPTIONAL_ADDRESSES) {
    if (data[key] != null) snapshot[key] = address(data[key], `manifest ${key}`);
  }
  return snapshot;
}

export async function selectDeployment({ opt, saved, builtins, ask = promptLine }) {
  const explicit = opt.deployment === undefined ? undefined : loadManifest(opt.deployment);
  const requested = opt.dao ?? explicit?.dao ?? saved?.dao
    ?? await ask("DAO address (0x…): ", "supply the DAO address with --dao or pass --deployment <file>");
  const dao = address(requested, "DAO address");
  if (saved && !sameAddr(saved.dao, dao)) throw new Error(`profile is bound to DAO ${saved.dao}; select a new profile for ${dao}`);

  const bundled = builtins.find((manifest) => sameAddr(manifest.dao, dao));
  const data = explicit ?? saved ?? bundled ?? loadManifest(await ask(
    "Deployment manifest path for this DAO: ", `supply a deployment manifest for ${dao} with --deployment <file>`,
  ));
  return deploymentSnapshot(data, dao);
}
