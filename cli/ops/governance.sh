#!/usr/bin/env bash
# Operator tooling for the two Sepolia governance batches (DESIGN §2.7, §3.6).
#
#   repair    Direct Multisig proposal P1: grant the human SPP CREATE_PROPOSAL on the Multisig plugin
#             and give human stage 0 a real approval window. Without both, humanSPP.createProposal
#             reverts (DaoUnauthorized) or opens a sub-proposal that closes in its creation block.
#   identity  humanSPP proposal H1: 8004 setAgentWallet, swap AgentSeat (old seat's verifier address
#             holds no verifier code), keys, ENS node, drop the PSP's leftover ROOT/APPLY_UNINSTALLATION.
#   approve-sub <sppId>     approve the Multisig sub-proposal of a humanSPP proposal
#   status <sppId>          SPP state, sub-proposal approvals, execute window
#   advance <sppId>         advanceProposal (stage 0 → 1, and stage 1 → executed once the timelock passed)
#
# Env: RPC (default publicnode Sepolia), DEPLOYER_KEY_FILE, AGENT_KEY_FILE, NEW_SEAT (identity),
#      AGENT_ADDRESS + AGENT_PQ_PK + AGENT_CONSENT_CMD (identity; instead of AGENT_KEY_FILE, when the agent's
#        keys live in the VM: AGENT_CONSENT_CMD is an executable that gets the typed-data JSON path and prints
#        the wallet's EIP-712 signature; `everfleet up` supplies all three),
#      DEADLINE_IN (identity; seconds from now for the 8004 signature deadline, default 10800).
# Keys are read from files and never printed. --dry-run prints calldata and eth_call results only.
set -euo pipefail
export PATH=$HOME/.foundry/bin:$PATH

RPC=${RPC:-https://ethereum-sepolia-rpc.publicnode.com}
DEPLOYER_KEY_FILE=${DEPLOYER_KEY_FILE:?set DEPLOYER_KEY_FILE to a guardian key file (Foundry JSON or bare 0x hex)}
keyhex() { local f=$1; if head -c1 "$f" | grep -q "{"; then jq -r '.data[0].private_key' "$f"; else tr -d "[:space:]" < "$f"; fi; }
AGENT_KEY_FILE=${AGENT_KEY_FILE:-}   # only for the legacy local-key flow; `everfleet up` uses AGENT_ADDRESS/AGENT_PQ_PK instead
DRY=0; [[ " $* " == *" --dry-run "* ]] && DRY=1
FROM_UNLOCKED=${FROM_UNLOCKED:-}   # fork rehearsal: send as this address with --unlocked

DAO=0x84c185A2a0d0AC0F98Dcfe3dc923308caD94001E
HSPP=0x0012d4db1a774accfebed040d87f7dc82fa8a373
ASPP=0x82A9dA2412b110F021bd0d9f03d315Ecb0A594FF
MS=0x74aB64373CEc06C74Ff7b7c0613F97d147a5551E
OLD_SEAT=0x12Edcc80763f9B3D4Fd254c860aF301C589F3811
IDR=0x8004A818BFB912233c491871b3d84c89A494BD9e
PSP=0xC24188a73dc09aA7C721f96Ad8857B469C01dC9f
AGENT_ID=11998
ENS_NAME=${ENS_NAME:-homie.everstrat-agents.eth}
STAGE0_VOTE=${STAGE0_VOTE:-259200}   # 3 days to collect Multisig approvals (< maxAdvance 7 days)

CP=$(cast keccak CREATE_PROPOSAL_PERMISSION)
SK=$(cast keccak SET_AGENT_KEYS_PERMISSION)
ACT_T='(address,uint256,bytes)[]'

send() { # send <to> <sig> args...
  if [[ -n $FROM_UNLOCKED ]]; then cast send --rpc-url "$RPC" --from "$FROM_UNLOCKED" --unlocked --json "$@"
  else cast send --rpc-url "$RPC" --private-key "$(keyhex "$DEPLOYER_KEY_FILE")" --json "$@"; fi
}
me() { if [[ -n $FROM_UNLOCKED ]]; then echo "$FROM_UNLOCKED"; else true; fi; }
sender() { local a; a=$(me); [[ -n $a ]] && echo "$a" || cast wallet address --private-key "$(keyhex "$DEPLOYER_KEY_FILE")"; }
proposal_topic() {
  local event; event=$(cast sig-event 'ProposalCreated(uint256,address,uint64,uint64,bytes,(address,uint256,bytes)[],uint256)')
  jq -er --arg a "$1" --arg event "$event" '
    first(.logs[] | select((.address | ascii_downcase) == ($a | ascii_downcase) and .topics[0] == $event) | .topics[1])
  '
}
now() { cast block latest -f timestamp --rpc-url "$RPC"; }

stages_calldata() {
  cast calldata 'updateStages(((address,bool,bool,uint8)[],uint64,uint64,uint64,uint16,uint16,bool,bool)[])' \
    "[([($MS,false,true,1)],604800,0,$STAGE0_VOTE,1,0,false,false),([],604800,600,0,0,0,false,false)]"
}

cmd_repair() {
  local grant stages acts params t id
  grant=$(cast calldata 'grant(address,address,bytes32)' $MS $HSPP "$CP")
  stages=$(stages_calldata)
  acts="[($DAO,0,$grant),($HSPP,0,$stages)]"
  params=$(cast abi-encode 'f(uint256,bool,bool)' 0 true false)   # creator approves on creation
  t=$(now)
  local meta; meta=0x$(printf '%s' '{"title":"P1 repair human pipeline","actions":["grant(multisig, humanSPP, CREATE_PROPOSAL)","humanSPP.updateStages(stage0.voteDuration=259200)"]}' | od -An -tx1 | tr -d ' \n')
  echo "P1 actions: $acts" | cut -c1-200
  cast call --rpc-url "$RPC" --from "$(sender)" $MS "createProposal(bytes,$ACT_T,uint64,uint64,bytes)(uint256)" "$meta" "$acts" 0 $((t + 7*86400)) "$params" >/dev/null
  echo "P1 dry-run: createProposal OK"
  [[ $DRY == 1 ]] && return
  send $MS "createProposal(bytes,$ACT_T,uint64,uint64,bytes)" "$meta" "$acts" 0 $((t + 7*86400)) "$params" > /tmp/everstrat-p1.json
  echo "P1 tx $(jq -r .transactionHash /tmp/everstrat-p1.json) status $(jq -r .status /tmp/everstrat-p1.json)"
  id=$(proposal_topic "$MS" < /tmp/everstrat-p1.json)
  id=$(cast to-dec "$id")
  echo "P1 multisig proposal id $id"
}

cmd_identity() {
  : "${NEW_SEAT:?set NEW_SEAT}"
  local aw pkh node t d sig acts sub params id meta epoch deadline_utc
  if [[ -n ${AGENT_ADDRESS:-} ]]; then
    : "${AGENT_PQ_PK:?set AGENT_PQ_PK}" "${AGENT_CONSENT_CMD:?set AGENT_CONSENT_CMD}"
    aw=$AGENT_ADDRESS; pkh=$(cast keccak "$AGENT_PQ_PK")
  else
    aw=$(jq -r .agentWallet.address "$AGENT_KEY_FILE")
    pkh=$(cast keccak "$(jq -r .mldsa44.publicKey "$AGENT_KEY_FILE")")
  fi
  node=$(cast namehash "$ENS_NAME")
  t=$(now); d=$((t + ${DEADLINE_IN:-10800}))
  epoch=$(cast call --rpc-url "$RPC" "$NEW_SEAT" 'keyEpoch()(uint64)' | awk 'NR==1 {print $1}')
  epoch=$((epoch + 1))
  local typed; typed=$(mktemp); chmod 600 "$typed"
  cat > "$typed" <<EOF
{"types":{"EIP712Domain":[{"name":"name","type":"string"},{"name":"version","type":"string"},{"name":"chainId","type":"uint256"},{"name":"verifyingContract","type":"address"}],
 "AgentWalletSet":[{"name":"agentId","type":"uint256"},{"name":"newWallet","type":"address"},{"name":"owner","type":"address"},{"name":"deadline","type":"uint256"}]},
 "primaryType":"AgentWalletSet",
 "domain":{"name":"ERC8004IdentityRegistry","version":"1","chainId":11155111,"verifyingContract":"$IDR"},
 "message":{"agentId":$AGENT_ID,"newWallet":"$aw","owner":"$DAO","deadline":$d}}
EOF
  if [[ -n ${AGENT_ADDRESS:-} ]]; then sig=$("$AGENT_CONSENT_CMD" "$typed")
  else sig=$(cast wallet sign --private-key "$(jq -r .agentWallet.private_key "$AGENT_KEY_FILE")" --data --from-file "$typed"); fi
  rm -f "$typed"
  acts="[($IDR,0,$(cast calldata 'setAgentWallet(uint256,address,uint256,bytes)' $AGENT_ID "$aw" $d "$sig")),"
  acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' $ASPP $OLD_SEAT "$CP")),"
  acts+="($DAO,0,$(cast calldata 'grant(address,address,bytes32)' $ASPP "$NEW_SEAT" "$CP")),"
  acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' $OLD_SEAT $DAO "$SK")),"
  acts+="($DAO,0,$(cast calldata 'grant(address,address,bytes32)' "$NEW_SEAT" $DAO "$SK")),"
  acts+="($NEW_SEAT,0,$(cast calldata 'setAgentKeys(uint256,bytes32,uint64)' $AGENT_ID "$pkh" "$epoch")),"
  acts+="($NEW_SEAT,0,$(cast calldata 'setEnsNode(bytes32)' "$node")),"
  if [[ -n ${AGENT_ADDRESS:-} ]]; then
    # The agent's keys were generated in the VM, so the published ones must change with the seat:
    # the DAO owns the resolver, and `everfleet verify` checks keccak(agent.pq.pk) == seat.pqPkHash.
    local res name b64 calls
    res=$(jq -r '.names["homie.everstrat-agents.eth"].resolver' "$(dirname "$0")/../../docs/evidence/ens.json")
    name=$(node -e 'const p=process.argv[1].split(".").map(l=>Buffer.from(l));process.stdout.write("0x"+Buffer.concat([...p.flatMap(b=>[Buffer.from([b.length]),b]),Buffer.from([0])]).toString("hex"))' "$ENS_NAME")
    b64=$(node -e 'process.stdout.write(Buffer.from(process.argv[1].slice(2),"hex").toString("base64"))' "$AGENT_PQ_PK")
    calls="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.pk "base64:$b64"),"
    calls+="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.pkhash "$pkh"),"
    calls+="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.epoch "$epoch"),"
    calls+="$(cast calldata 'setAddress(bytes,uint256,bytes)' "$name" 60 "$aw")"
    acts+="($res,0,$(cast calldata 'multicall(bytes[])' "[$calls]")),"
  fi
  # Left over from the Admin-uninstall batch: PSP still holds ROOT and APPLY_UNINSTALLATION on the DAO.
  acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' $DAO $PSP "$(cast keccak ROOT_PERMISSION)")),"
  acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' $DAO $PSP "$(cast keccak APPLY_UNINSTALLATION_PERMISSION)"))]"
  meta=0x$(printf '%s' "{\"title\":\"H1 agent identity + seat swap + PSP cleanup\",\"agentId\":$AGENT_ID,\"agentWallet\":\"$aw\",\"newSeat\":\"$NEW_SEAT\",\"pqPkHash\":\"$pkh\",\"ensNode\":\"$node\",\"walletSigDeadline\":$d}" | od -An -tx1 | tr -d ' \n')
  params="[[$(cast abi-encode 'f(uint256,bool,bool)' 0 false false)]]"
  echo "agentWallet $aw  pqPkHash $pkh  ensNode $node"
  deadline_utc=$(date -u -r "$d" +%FT%TZ 2>/dev/null || date -u -d "@$d" +%FT%TZ)
  echo "8004 signature deadline $d ($deadline_utc); execute window [$((d-300)), $d]"
  cast call --rpc-url "$RPC" --from "$(sender)" $HSPP "createProposal(bytes,$ACT_T,uint128,uint64,bytes[][])(uint256)" "$meta" "$acts" 0 0 "$params" >/dev/null
  echo "H1 dry-run: createProposal OK"
  [[ $DRY == 1 ]] && return
  send $HSPP "createProposal(bytes,$ACT_T,uint128,uint64,bytes[][])" "$meta" "$acts" 0 0 "$params" > /tmp/everstrat-h1.json
  echo "H1 tx $(jq -r .transactionHash /tmp/everstrat-h1.json) status $(jq -r .status /tmp/everstrat-h1.json)"
  id=$(proposal_topic "$HSPP" < /tmp/everstrat-h1.json)
  sub=$(proposal_topic "$MS" < /tmp/everstrat-h1.json)
  id=$(cast to-dec "$id"); sub=$(cast to-dec "$sub")
  echo "H1 humanSPP id $id"; echo "H1 multisig sub-proposal id $sub"
  echo "$d" > /tmp/everstrat-h1.deadline
}

sub_of() { cast call --rpc-url "$RPC" $HSPP 'getBodyProposalId(uint256,uint16,address)(uint256)' "$1" 0 $MS | cut -d' ' -f1; }

cmd_approve_sub() {
  local sub; sub=$(sub_of "$1"); echo "sub-proposal $sub"
  send $MS 'approve(uint256,bool)' "$sub" false | jq -r '"approve tx \(.transactionHash) status \(.status)"'
}

cmd_status() {
  local sub st; sub=$(sub_of "$1")
  st=$(cast call --rpc-url "$RPC" $HSPP 'state(uint256)(uint8)' "$1")
  echo "humanSPP $1 state $st (0 Active, 1 Canceled, 2 Executed, 3 Advanceable, 4 Expired)"
  echo "multisig sub $sub hasSucceeded $(cast call --rpc-url "$RPC" $MS 'hasSucceeded(uint256)(bool)' "$sub")"
  echo "canProposalAdvance $(cast call --rpc-url "$RPC" $HSPP 'canProposalAdvance(uint256)(bool)' "$1")  now $(now)"
}

cmd_advance() { send $HSPP 'advanceProposal(uint256)' "$1" | jq -r '"advance tx \(.transactionHash) status \(.status)"'; }

case ${1:-} in
  repair) cmd_repair ;;
  identity) cmd_identity ;;
  approve-sub) cmd_approve_sub "$2" ;;
  status) cmd_status "$2" ;;
  advance) cmd_advance "$2" ;;
  *) sed -n 2,18p "$0"; exit 2 ;;
esac
