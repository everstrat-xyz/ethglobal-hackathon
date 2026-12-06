// audit-permissions: rebuild the DAO's permission matrix from Granted/Revoked logs, re-check it with
// live calls, assert the DESIGN §2.6 invariants, write docs/evidence/permissions.json.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { client, keccak256, decodeAddress, decodeWord, decodeUint, encodeStatic, sameAddr, strip, word, selector } from "./chain.mjs";

const ANY = "0xffffffffffffffffffffffffffffffffffffffff";
const ALLOW_FLAG = "0x0000000000000000000000000000000000000002"; // OSx PermissionManager: unconditional grant
const T_GRANTED = keccak256("Granted(bytes32,address,address,address,address)");
const T_REVOKED = keccak256("Revoked(bytes32,address,address,address)");

const PERMISSION_NAMES = [
  "ROOT", "EXECUTE", "UPGRADE_DAO", "SET_METADATA", "SET_TRUSTED_FORWARDER", "REGISTER_STANDARD_CALLBACK",
  "SET_SIGNATURE_VALIDATOR", "VALIDATE_SIGNATURE", "APPLY_INSTALLATION", "APPLY_UNINSTALLATION", "APPLY_UPDATE",
  "CREATE_PROPOSAL", "EXECUTE_PROPOSAL", "UPDATE_STAGES", "SET_TARGET_CONFIG", "UPGRADE_PLUGIN", "UPDATE_RULES",
  "CANCEL", "EDIT", "ADVANCE", "UPDATE_MULTISIG_SETTINGS", "MANAGE_MEMBERSHIP", "SET_AGENT_KEYS", "MANAGE_ENVELOPE",
  "MANAGE_SELECTORS", "SET_BUDGET", "VETO", "PAUSE", "UNPAUSE", "SET_AGENT",
];
const ID = Object.fromEntries(PERMISSION_NAMES.map((n) => [keccak256(`${n}_PERMISSION`), n]));
const idOf = (name) => keccak256(`${name}_PERMISSION`);

export async function audit({ rpc, deployment, out }) {
  const c = client(rpc);
  const d = deployment;
  const labels = {
    [d.dao.toLowerCase()]: "DAO", [d.humanSpp.toLowerCase()]: "humanSPP", [d.agentSpp.toLowerCase()]: "agentSPP",
    [d.multisig.toLowerCase()]: "Multisig", [d.agentSeat.toLowerCase()]: "AgentSeat",
    ...(d.agentSeatRetired && { [d.agentSeatRetired.toLowerCase()]: "AgentSeat(retired)" }),
    [d.envelope.toLowerCase()]: "EnvelopeCondition", [d.meter.toLowerCase()]: "ExecMeter", [d.guardianRelay.toLowerCase()]: "GuardianRelay",
    [d.multisigMemberCondition.toLowerCase()]: "MultisigMemberCondition", [d.selectorCondition.toLowerCase()]: "ExecuteSelectorCondition",
    [d.psp.toLowerCase()]: "PSP", [d.adminPluginUninstalled.toLowerCase()]: "AdminPlugin(uninstalled)", [ANY]: "ANY_ADDR",
    [ALLOW_FLAG]: "none", "0xe595f35d2c680f74f7464da6f9f8ed298a8855b5": "Multisig listed-member condition",
  };
  const label = (a) => labels[a.toLowerCase()] ?? a;

  const logs = await c.logs({ address: d.dao, fromBlock: "0x" + d.daoCreatedBlock.toString(16), toBlock: "latest", topics: [[T_GRANTED, T_REVOKED]] });
  const state = new Map();
  let lastChange = 0;
  for (const l of logs) {
    const perm = l.topics[1], who = decodeAddress(l.topics[3]), where = decodeAddress(l.data, 0);
    const key = `${where}|${who}|${perm}`;
    if (l.topics[0] === T_GRANTED) state.set(key, { where, who, perm, condition: decodeAddress(l.data, 1) });
    else state.delete(key);
    lastChange = Math.max(lastChange, parseInt(l.blockNumber, 16));
  }

  const has = async (where, who, perm) =>
    decodeUint(await c.call(d.dao, encodeStatic("hasPermission(address,address,bytes32,bytes)", where, who, perm, 0x80n, 0n))) === 1n;

  const matrix = [];
  for (const g of state.values()) {
    const unconditional = sameAddr(g.condition, ALLOW_FLAG);
    matrix.push({
      where: label(g.where), whereAddr: g.where, who: label(g.who), whoAddr: g.who,
      permission: ID[g.perm] ?? g.perm, condition: unconditional ? "none" : label(g.condition),
      // A conditional grant is evaluated with empty data here; only unconditional rows must read true.
      live: unconditional ? await has(g.where, g.who, g.perm) : "conditional",
    });
  }
  matrix.sort((a, b) => (a.where + a.permission + a.who).localeCompare(b.where + b.permission + b.who));

  const rand = "0x000000000000000000000000000000000000beef";
  const checks = [];
  const check = (id, pass, detail) => checks.push({ id, pass: !!pass, detail });
  const holders = (whereAddr, name) => matrix.filter((r) => sameAddr(r.whereAddr, whereAddr) && r.permission === name);

  const roots = holders(d.dao, "ROOT");
  check("ROOT only DAO", roots.length === 1 && sameAddr(roots[0].whoAddr, d.dao), roots.map((r) => r.who).join(", "));
  check("deployer/PSP/Admin hold no ROOT", !(await has(d.dao, d.psp, idOf("ROOT"))) && !(await has(d.dao, d.adminPluginUninstalled, idOf("ROOT"))) &&
    !(await Promise.all(d.guardians.map((g) => has(d.dao, g, idOf("ROOT"))))).some(Boolean), "PSP, Admin plugin, guardians");
  check("humanSPP EXECUTE on DAO, unconditional", holders(d.dao, "EXECUTE").some((r) => sameAddr(r.whoAddr, d.humanSpp) && r.condition === "none"), "");
  const agentExec = holders(d.dao, "EXECUTE").filter((r) => sameAddr(r.whoAddr, d.agentSpp));
  check("agentSPP EXECUTE only via EnvelopeCondition", agentExec.length === 1 && agentExec[0].condition === "EnvelopeCondition", agentExec.map((r) => r.condition).join(", "));
  check("random address cannot create agent proposals", !(await has(d.agentSpp, rand, idOf("CREATE_PROPOSAL"))), rand);
  const seatCp = holders(d.agentSpp, "CREATE_PROPOSAL");
  check("agentSPP CREATE_PROPOSAL: AgentSeat only", seatCp.length === 1 && sameAddr(seatCp[0].whoAddr, d.agentSeat), seatCp.map((r) => r.who).join(", "));
  for (const p of ["EDIT", "CANCEL"]) check(`agentSPP ${p} granted to nobody`, holders(d.agentSpp, p).length === 0, holders(d.agentSpp, p).map((r) => r.who).join(", "));
  for (const spp of [d.humanSpp, d.agentSpp]) for (const p of ["UPDATE_STAGES", "SET_TARGET_CONFIG", "UPGRADE_PLUGIN", "SET_TRUSTED_FORWARDER", "UPDATE_RULES"]) {
    const h = holders(spp, p);
    check(`${label(spp)} ${p}: DAO or nobody`, h.every((r) => sameAddr(r.whoAddr, d.dao)), h.map((r) => r.who).join(", ") || "nobody");
  }
  const hcp = holders(d.humanSpp, "CREATE_PROPOSAL");
  check("humanSPP CREATE_PROPOSAL: ANY_ADDR via MultisigMemberCondition", hcp.length === 1 && hcp[0].who === "ANY_ADDR" && hcp[0].condition === "MultisigMemberCondition", hcp.map((r) => `${r.who}/${r.condition}`).join(", "));
  check("Multisig CREATE_PROPOSAL includes humanSPP (else humanSPP.createProposal reverts)", holders(d.multisig, "CREATE_PROPOSAL").some((r) => sameAddr(r.whoAddr, d.humanSpp)), holders(d.multisig, "CREATE_PROPOSAL").map((r) => `${r.who}/${r.condition}`).join(", "));
  for (const [where, p, cond] of [[d.guardianRelay, "VETO", "MultisigMemberCondition"], [d.guardianRelay, "PAUSE", "MultisigMemberCondition"]]) {
    const h = holders(where, p);
    check(`GuardianRelay ${p}: ANY_ADDR via ${cond}`, h.some((r) => r.who === "ANY_ADDR" && r.condition === cond), h.map((r) => `${r.who}/${r.condition}`).join(", "));
  }

  for (const spp of [d.humanSpp, d.agentSpp]) {
    // getCurrentTargetConfig() is the stored value (zero = unset); getTargetConfig() is the effective one, falling back to (DAO, Call).
    const tc = await c.call(spp, selector("getTargetConfig()"));
    check(`${label(spp)} effective target = (DAO, Call)`, sameAddr(decodeAddress(tc, 0), d.dao) && decodeUint(tc, 1) === 0n, `${decodeAddress(tc, 0)} op ${decodeUint(tc, 1)}`);
    const fw = await c.call(spp, selector("getTrustedForwarder()"));
    check(`${label(spp)} trusted forwarder = 0`, BigInt(fw) === 0n, decodeAddress(fw));
    check(`${label(spp)} config index > 0`, decodeUint(await c.call(spp, selector("getCurrentConfigIndex()"))) > 0n, "");
  }

  const notes = [];
  const msExec = holders(d.dao, "EXECUTE").filter((r) => sameAddr(r.whoAddr, d.multisig));
  if (msExec.length) notes.push("Multisig holds EXECUTE on the DAO and can execute a direct Multisig proposal without the humanSPP timelock.");
  const relayDaoRows = matrix.filter((r) => sameAddr(r.whereAddr, d.guardianRelay) && r.who === "DAO");
  if (relayDaoRows.length) notes.push(`GuardianRelay authorises every call through MultisigMemberCondition, not the DAO's permission manager; the DAO grants (${relayDaoRows.map((r) => r.permission).join(", ")}) are recorded but the relay does not consult them.`);

  const body = { chainId: d.chainId, dao: d.dao, lastPermissionChangeBlock: lastChange, grants: matrix.length, matrix, checks, notes };
  const json = JSON.stringify(body, null, 1) + "\n";
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  return { body, sha256: createHash("sha256").update(json).digest("hex") };
}
