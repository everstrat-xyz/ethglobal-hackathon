#!/usr/bin/env bash
# Operator tooling for the DAO deployment selected by the operator.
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
# Env: DEPLOYMENT_FILE (deployment manifest or everfleet profile state.json), RPC (defaults to Sepolia),
#      DEPLOYER_KEY_FILE, AGENT_KEY_FILE,
#      AGENT_ADDRESS + AGENT_PQ_PK + AGENT_CONSENT_CMD (identity; instead of AGENT_KEY_FILE, when the agent's
#        keys live in the VM: AGENT_CONSENT_CMD is an executable that gets the typed-data JSON path and prints
#        the wallet's EIP-712 signature; `everfleet up` supplies all three),
#      DEADLINE_IN (identity; seconds from now for the 8004 signature deadline, default 10800).
# Keys are read from files and never printed. --dry-run prints calldata and eth_call results only.
set -euo pipefail
export PATH=$HOME/.foundry/bin:$PATH

RPC=${RPC:-https://ethereum-sepolia-rpc.publicnode.com}
DEPLOYER_KEY_FILE=${DEPLOYER_KEY_FILE:-}
keyhex() { local f=${1:?set DEPLOYER_KEY_FILE to a guardian key file (Foundry JSON or bare 0x hex)}; if head -c1 "$f" | grep -q "{"; then jq -r '.data[0].private_key' "$f"; else tr -d "[:space:]" < "$f"; fi; }
AGENT_KEY_FILE=${AGENT_KEY_FILE:-}   # only for the legacy local-key flow; `everfleet up` uses AGENT_ADDRESS/AGENT_PQ_PK instead
DRY=0; [[ " $* " == *" --dry-run "* ]] && DRY=1
FROM_UNLOCKED=${FROM_UNLOCKED:-}   # fork rehearsal: send as this address with --unlocked

case ${1:-} in
  repair|identity|approve-sub|status|advance) ;;
  *) sed -n '2,19p' "$0"; exit 2 ;;
esac

: "${DEPLOYMENT_FILE:?set DEPLOYMENT_FILE to the deployment manifest or everfleet state.json for the selected DAO}"
manifest() {
  jq -er --arg key "$1" '(.deployment // .)[$key] // error("missing " + $key)' "$DEPLOYMENT_FILE"
}
manifest_optional() {
  jq -r --arg key "$1" '(.deployment // .)[$key] // empty' "$DEPLOYMENT_FILE"
}
require_address() {
  if [[ ! $2 =~ ^0x[[:xdigit:]]{40}$ || $2 == 0x0000000000000000000000000000000000000000 ]]; then
    printf 'Invalid Ethereum address for %s\n' "$1" >&2
    return 1
  fi
}
manifest_address() {
  local value; value=$(manifest "$1")
  require_address "$1" "$value" || return 1
  printf '%s\n' "$value"
}

CHAIN_ID=$(manifest chainId)
if [[ ! $CHAIN_ID =~ ^[1-9][0-9]*$ || $(cast chain-id --rpc-url "$RPC") != "$CHAIN_ID" ]]; then
  printf 'RPC chain ID must match deployment chainId %s\n' "$CHAIN_ID" >&2
  exit 1
fi
DAO=$(manifest_address dao)
HSPP=$(manifest_address humanSpp)
MS=$(manifest_address multisig)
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
  local grant stages acts params t id receipt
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
  receipt=$(send "$MS" "createProposal(bytes,$ACT_T,uint64,uint64,bytes)" "$meta" "$acts" 0 $((t + 7*86400)) "$params")
  echo "P1 tx $(jq -r .transactionHash <<<"$receipt") status $(jq -r .status <<<"$receipt")"
  id=$(proposal_topic "$MS" <<<"$receipt")
  id=$(cast to-dec "$id")
  echo "P1 multisig proposal id $id"
}

cmd_identity() {
  local aw pkh node t d sig acts sub params id meta epoch deadline_utc receipt
  local new_seat old_seat aspp idr psp agent_id ens_name universal
  new_seat=$(manifest_address agentSeat)
  aspp=$(manifest_address agentSpp)
  idr=$(manifest_address identityRegistry)
  universal=$(manifest_address universalResolver)
  agent_id=$(manifest agentId)
  ens_name=$(manifest ensName)
  old_seat=$(manifest_optional agentSeatRetired)
  psp=$(manifest_optional psp)
  [[ $agent_id =~ ^[1-9][0-9]*$ ]] || { echo "manifest agentId must be a positive integer" >&2; return 1; }
  if [[ -n $old_seat ]]; then require_address agentSeatRetired "$old_seat"; fi
  if [[ -n $psp ]]; then require_address psp "$psp"; fi
  if [[ -n ${AGENT_ADDRESS:-} ]]; then
    : "${AGENT_PQ_PK:?set AGENT_PQ_PK}" "${AGENT_CONSENT_CMD:?set AGENT_CONSENT_CMD}"
    aw=$AGENT_ADDRESS; pkh=$(cast keccak "$AGENT_PQ_PK")
  else
    aw=$(jq -r .agentWallet.address "$AGENT_KEY_FILE")
    pkh=$(cast keccak "$(jq -r .mldsa44.publicKey "$AGENT_KEY_FILE")")
  fi
  node=$(cast namehash "$ens_name")
  t=$(now); d=$((t + ${DEADLINE_IN:-10800}))
  epoch=$(cast call --rpc-url "$RPC" "$new_seat" 'keyEpoch()(uint64)' | awk 'NR==1 {print $1}')
  epoch=$((epoch + 1))
  local typed; typed=$(mktemp); chmod 600 "$typed"
  cat > "$typed" <<EOF
{"types":{"EIP712Domain":[{"name":"name","type":"string"},{"name":"version","type":"string"},{"name":"chainId","type":"uint256"},{"name":"verifyingContract","type":"address"}],
 "AgentWalletSet":[{"name":"agentId","type":"uint256"},{"name":"newWallet","type":"address"},{"name":"owner","type":"address"},{"name":"deadline","type":"uint256"}]},
 "primaryType":"AgentWalletSet",
 "domain":{"name":"ERC8004IdentityRegistry","version":"1","chainId":$CHAIN_ID,"verifyingContract":"$idr"},
 "message":{"agentId":"$agent_id","newWallet":"$aw","owner":"$DAO","deadline":$d}}
EOF
  if [[ -n ${AGENT_ADDRESS:-} ]]; then sig=$("$AGENT_CONSENT_CMD" "$typed")
  else sig=$(cast wallet sign --private-key "$(jq -r .agentWallet.private_key "$AGENT_KEY_FILE")" --data --from-file "$typed"); fi
  rm -f "$typed"
  acts="[($idr,0,$(cast calldata 'setAgentWallet(uint256,address,uint256,bytes)' "$agent_id" "$aw" "$d" "$sig")),"
  if [[ -n $old_seat ]]; then
    acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' "$aspp" "$old_seat" "$CP")),"
    acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' "$old_seat" "$DAO" "$SK")),"
  fi
  acts+="($DAO,0,$(cast calldata 'grant(address,address,bytes32)' "$aspp" "$new_seat" "$CP")),"
  acts+="($DAO,0,$(cast calldata 'grant(address,address,bytes32)' "$new_seat" "$DAO" "$SK")),"
  acts+="($new_seat,0,$(cast calldata 'setAgentKeys(uint256,bytes32,uint64)' "$agent_id" "$pkh" "$epoch")),"
  acts+="($new_seat,0,$(cast calldata 'setEnsNode(bytes32)' "$node")),"
  if [[ -n ${AGENT_ADDRESS:-} ]]; then
    # The agent's keys were generated in the VM, so the published ones must change with the seat:
    # the DAO owns the resolver, and `everfleet verify` checks keccak(agent.pq.pk) == seat.pqPkHash.
    local res name b64 calls
    name=$(node -e 'const p=process.argv[1].split(".").map(l=>Buffer.from(l));process.stdout.write("0x"+Buffer.concat([...p.flatMap(b=>[Buffer.from([b.length]),b]),Buffer.from([0])]).toString("hex"))' "$ens_name")
    res=$(cast call --rpc-url "$RPC" "$universal" 'resolve(bytes,bytes)(bytes,address)' "$name" "$(cast calldata 'addr(bytes32)' "$node")" | awk 'NR==2 {print $1}')
    require_address "ENS resolver for $ens_name" "$res"
    b64=$(node -e 'process.stdout.write(Buffer.from(process.argv[1].slice(2),"hex").toString("base64"))' "$AGENT_PQ_PK")
    calls="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.pk "base64:$b64"),"
    calls+="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.pkhash "$pkh"),"
    calls+="$(cast calldata 'setText(bytes,string,string)' "$name" agent.pq.epoch "$epoch"),"
    calls+="$(cast calldata 'setAddress(bytes,uint256,bytes)' "$name" 60 "$aw")"
    acts+="($res,0,$(cast calldata 'multicall(bytes[])' "[$calls]")),"
  fi
  if [[ -n $psp ]]; then
    acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' "$DAO" "$psp" "$(cast keccak ROOT_PERMISSION)")),"
    acts+="($DAO,0,$(cast calldata 'revoke(address,address,bytes32)' "$DAO" "$psp" "$(cast keccak APPLY_UNINSTALLATION_PERMISSION)")),"
  fi
  acts="${acts%,}]"
  meta=0x$(printf '%s' "{\"title\":\"H1 agent identity and seat\",\"agentId\":$agent_id,\"agentWallet\":\"$aw\",\"newSeat\":\"$new_seat\",\"pqPkHash\":\"$pkh\",\"ensNode\":\"$node\",\"walletSigDeadline\":$d}" | od -An -tx1 | tr -d ' \n')
  params="[[$(cast abi-encode 'f(uint256,bool,bool)' 0 false false)]]"
  echo "agentWallet $aw  pqPkHash $pkh  ensNode $node"
  deadline_utc=$(date -u -r "$d" +%FT%TZ 2>/dev/null || date -u -d "@$d" +%FT%TZ)
  echo "8004 signature deadline $d ($deadline_utc); execute window [$((d-300)), $d]"
  cast call --rpc-url "$RPC" --from "$(sender)" $HSPP "createProposal(bytes,$ACT_T,uint128,uint64,bytes[][])(uint256)" "$meta" "$acts" 0 0 "$params" >/dev/null
  echo "H1 dry-run: createProposal OK"
  [[ $DRY == 1 ]] && return
  receipt=$(send "$HSPP" "createProposal(bytes,$ACT_T,uint128,uint64,bytes[][])" "$meta" "$acts" 0 0 "$params")
  echo "H1 tx $(jq -r .transactionHash <<<"$receipt") status $(jq -r .status <<<"$receipt")"
  id=$(proposal_topic "$HSPP" <<<"$receipt")
  sub=$(proposal_topic "$MS" <<<"$receipt")
  id=$(cast to-dec "$id"); sub=$(cast to-dec "$sub")
  echo "H1 humanSPP id $id"; echo "H1 multisig sub-proposal id $sub"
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
esac
