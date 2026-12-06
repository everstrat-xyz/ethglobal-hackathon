// everfleet verify: recompute every identity and key link of an agent from chain state, starting at its ENS name.
import { readFileSync } from "node:fs";
import {
  client, keccak256, namehash, dnsEncode, erc7930, encodeStatic, encodeDynamic,
  decodeAddress, decodeWord, decodeUint, decodeBytesAt, decodeString, sameAddr, selector, strip,
} from "./chain.mjs";

/** @param {object} d deployment JSON  @param {string} rpc  @param {string} verifierHex path to MlDsa44.hex */
export async function verify(name, d, rpc, verifierHex, log = console.log) {
  const c = client(rpc);
  const results = [];
  const link = (id, pass, detail) => {
    results.push({ id, pass: !!pass, detail });
    log(`${pass ? "PASS" : "FAIL"}  ${id.padEnd(34)} ${detail}`);
  };
  const tryCall = async (to, data) => { try { return await c.call(to, data); } catch (e) { return { error: e.message }; } };
  const node = namehash(name);
  const dns = dnsEncode(name);

  // ENS via the Universal Resolver: resolve(bytes name, bytes data) → (bytes result, address resolver)
  const ur = async (inner) => {
    const r = await tryCall(d.universalResolver, encodeDynamic("resolve(bytes,bytes)", dns, inner));
    if (r.error) return r;
    return { result: decodeBytesAt(r, 0), resolver: decodeAddress(r, 1) };
  };
  const text = async (key) => {
    const r = await ur(encodeTextCall(node, key));
    return r.error ? r : { value: decodeString(r.result, 0), resolver: r.resolver };
  };

  const addr = await ur(encodeStatic("addr(bytes32)", node));
  const ensAddr = addr.error ? null : decodeAddress(addr.result, 0);
  link("ens: name resolves (UR addr)", !addr.error, addr.error ? `Universal Resolver: ${addr.error}` : `${name} → ${ensAddr} (resolver ${addr.resolver})`);
  link("ens: addr == agentWallet", sameAddr(ensAddr, d.agentWallet), `ens ${ensAddr ?? "-"} vs ${d.agentWallet}`);

  const regKey = `agent-registration[${erc7930(d.chainId, d.identityRegistry)}][${d.agentId}]`;
  const reg = await text(regKey);
  link("ens: ENSIP-25 registration record", !reg.error && reg.value === "1", `${regKey} = ${reg.error ? reg.error : JSON.stringify(reg.value)}`);
  for (const [k, want] of [["agent.seat", d.agentSeat], ["agent.envelope", d.envelope]]) {
    const t = await text(k);
    const v = t.error ? null : t.value;
    link(`ens: ${k}`, v && v.toLowerCase() === `eip155:${d.chainId}:${want}`.toLowerCase(), t.error ? t.error : `${JSON.stringify(v)} want eip155:${d.chainId}:${want}`);
  }

  // ERC-8004
  const owner = decodeAddress(await c.call(d.identityRegistry, encodeStatic("ownerOf(uint256)", BigInt(d.agentId))));
  link("8004: ownerOf(agentId) == DAO", sameAddr(owner, d.dao), `agentId ${d.agentId} owner ${owner}`);
  const wallet = decodeAddress(await c.call(d.identityRegistry, encodeStatic("getAgentWallet(uint256)", BigInt(d.agentId))));
  link("8004: getAgentWallet == agentWallet", sameAddr(wallet, d.agentWallet), `${wallet} vs ${d.agentWallet}`);

  // AgentSeat immutables and keys
  const seat = d.agentSeat;
  const rd = async (sig) => c.call(seat, selector(sig));
  const imm = { dao: d.dao, spp: d.agentSpp, identity: d.identityRegistry, envelope: d.envelope, guard: d.guardianRelay, verifier: d.verifier };
  const bad = [];
  for (const [k, want] of Object.entries(imm)) {
    const got = decodeAddress(await rd(`${k}()`));
    if (!sameAddr(got, want)) bad.push(`${k}=${got}≠${want}`);
  }
  link("seat: immutables match deployment", bad.length === 0, bad.length ? bad.join(" ") : `seat ${seat}: dao spp identity envelope guard verifier`);
  const runtime = "0x" + readFileSync(verifierHex, "utf8").trim().replace(/^0x/, "");
  const vcode = await c.code(d.verifier);
  link("seat: verifier code == MlDsa44.hex", keccak256(vcode) === keccak256(runtime), `${d.verifier} ${(vcode.length - 2) / 2} bytes`);
  const pqMode = Number(decodeUint(await rd("pqMode()")));
  link("seat: pqMode Enforced (a)", pqMode === 0, `pqMode ${pqMode}`);
  const seatAgentId = decodeUint(await rd("agentId()"));
  const seatPk = decodeWord(await rd("pqPkHash()"));
  const epoch = decodeUint(await rd("keyEpoch()"));
  link("seat: agentId / pqPkHash / epoch", seatAgentId === BigInt(d.agentId) && seatPk === d.pqPkHash.toLowerCase() && epoch >= 1n,
    `agentId ${seatAgentId} pqPkHash ${seatPk} epoch ${epoch}`);
  const seatNode = decodeWord(await rd("ensNode()"));
  link("seat: ensNode == namehash(name)", seatNode === node, `${seatNode} vs ${node}`);
  const cp = keccak256("CREATE_PROPOSAL_PERMISSION");
  const canPropose = decodeUint(await c.call(d.dao, encodeStatic("hasPermission(address,address,bytes32,bytes)", d.agentSpp, seat, cp, 0x80n, 0n))) === 1n;
  link("dao: seat holds CREATE_PROPOSAL on agentSPP", canPropose, `${seat}`);
  const relayWallet = decodeAddress(await c.call(d.guardianRelay, selector("agentWallet()")));
  link("relay: agentWallet (self-pause)", sameAddr(relayWallet, d.agentWallet), relayWallet);

  // ENS PQ key ↔ seat
  const pk = await text("agent.pq.pk");
  let pkHash = null;
  if (!pk.error && pk.value.startsWith("base64:")) pkHash = keccak256(Buffer.from(pk.value.slice(7), "base64"));
  link("ens: keccak(agent.pq.pk) == seat.pqPkHash", pkHash && pkHash === seatPk, pk.error ? pk.error : `${pkHash ?? "no base64 pk"} vs ${seatPk}`);

  // Events
  const from = "0x" + (d.agentSeatDeployedBlock ?? d.daoCreatedBlock).toString(16);
  const keysSet = await c.logs({ address: seat, fromBlock: from, toBlock: "latest", topics: [keccak256("KeysSet(uint256,bytes32,uint64)"), "0x" + BigInt(d.agentId).toString(16).padStart(64, "0")] });
  const matching = keysSet.filter((l) => decodeWord(l.data, 0) === seatPk);
  link("events: KeysSet(agentId, pqPkHash)", matching.length > 0, `${keysSet.length} KeysSet log(s), ${matching.length} for the current key${matching[0] ? `, tx ${matching[0].transactionHash}` : ""}`);
  const attested = await c.logs({ address: seat, fromBlock: from, toBlock: "latest", topics: [keccak256("PQAttested(address,bytes32,bytes32)"), "0x" + strip(d.agentWallet).toLowerCase().padStart(64, "0")] });
  link("events: PQAttested by agentWallet", attested.length > 0, `${attested.length} log(s)${attested[0] ? `, first tx ${attested[0].transactionHash}` : ""}`);

  const paused = decodeUint(await c.call(d.guardianRelay, selector("paused()"))) === 1n;
  log(`info  relay.paused = ${paused}`);
  const failed = results.filter((r) => !r.pass);
  log(`\n${results.length - failed.length}/${results.length} links PASS`);
  return failed.length ? 1 : 0;
}

function encodeTextCall(node, key) {
  // text(bytes32,string): node (static) + offset + string
  const k = Buffer.from(key, "utf8");
  const body = k.toString("hex").padEnd(Math.ceil(k.length / 32) * 64, "0");
  return selector("text(bytes32,string)") + strip(node) + (64n).toString(16).padStart(64, "0") + BigInt(k.length).toString(16).padStart(64, "0") + body;
}

