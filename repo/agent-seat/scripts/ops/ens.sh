#!/usr/bin/env bash
# ENSv2 (Sepolia) identity for the agent: everstrat-agents.eth → homie.everstrat-agents.eth, DAO-owned.
#
#   prepare   mint test USDC, approve, deploy our subregistry + resolver (VerifiableFactory), commit
#   register  (≥ 60 s after commit) register the 2LD, mint `homie` to the DAO, write records,
#             hand the 2LD token and both contracts' root roles to the DAO, drop the operator's roles
#
# Addresses are the ENSv2 deployment the Universal Resolver uses (UR.ROOT_REGISTRY → .eth registry
# 0xd4eb…), not the one in ENS's GitHub deployments folder. Payment is the Sepolia mock USDC with a
# public mint, accepted by the registrar's price oracle.
# Env: RPC, DEPLOYER_KEY_FILE, AGENT_KEY_FILE, STATE (default /root/.hermes/keys/ens-state.json, 0600),
#      FROM_UNLOCKED (fork rehearsal only).
set -euo pipefail
export PATH=/root/.foundry/bin:$PATH
RPC=${RPC:-https://ethereum-sepolia-rpc.publicnode.com}
DEPLOYER_KEY_FILE=${DEPLOYER_KEY_FILE:-/root/.hermes/keys/sepolia-deployer.json}
AGENT_KEY_FILE=${AGENT_KEY_FILE:-/root/.hermes/keys/agent-seat.json}
STATE=${STATE:-/root/.hermes/keys/ens-state.json}
FROM_UNLOCKED=${FROM_UNLOCKED:-}
DEPLOYMENT=$(dirname "$0")/../../../../design/artifacts/deployment.json

OP=0xDF897e5a1C17A19a099E6c5B7D741962e1bf96f8
DAO=$(jq -r .dao "$DEPLOYMENT")
REGISTRAR=0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3
ETHREG=0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4
USDC=0x240b0316Df57887DBBE58b586508b19e633a14aa
VF=0xDa70306C98E97eCe36F997a21368e53298572991
UREG_IMPL=0x9BD8a88719068D09ecee662f36C0E3856708366a
RES_IMPL=0x115eb53F0c60696633855F90b138178Fb40b2b2C
UREG_ROOT=0x1000000000000000000000100111111110000000000000000000001001111111
RES_ROOT=0x1000000000000000000000001111111110000000000000000000000011111111
CHILD_ROLES=0x1111100000000000000000000000000001111000
LABEL=everstrat-agents; SUB=homie; DUR=31536000; SALT_REG=${SALT_REG:-1}; SALT_RES=${SALT_RES:-2}
Z32=0x0000000000000000000000000000000000000000000000000000000000000000

send() {
  if [[ -n $FROM_UNLOCKED ]]; then cast send --rpc-url "$RPC" --from "$FROM_UNLOCKED" --unlocked --json "$@"
  else cast send --rpc-url "$RPC" --private-key "$(jq -r '.data[0].private_key' "$DEPLOYER_KEY_FILE")" --json "$@"; fi
}
# step <name> <send args…>: skip if STATE already records it; retry on RPC/nonce errors (load-balanced RPC lags).
step() {
  local k=$1; shift
  if [[ -f $STATE ]] && jq -e --arg k "$k" '.txs[$k]' "$STATE" >/dev/null; then echo "$k already done ($(jq -r --arg k "$k" '.txs[$k]' "$STATE"))"; return; fi
  local r tries=0
  while :; do
    r=$(send "$@" 2>&1) && jq -e .status <<<"$r" >/dev/null 2>&1 && break
    (( ++tries < 4 )) || { echo "$k failed: $r" | tail -3; exit 1; }
    echo "$k retry $tries: $(tail -1 <<<"$r" | cut -c1-120)"; sleep 8
  done
  local tx st gas; tx=$(jq -r .transactionHash <<<"$r"); st=$(jq -r .status <<<"$r"); gas=$(jq -r .gasUsed <<<"$r")
  echo "$k tx $tx status $st gas $((gas))"
  [[ $st == 0x1 ]] || { echo "step $k reverted"; exit 1; }
  jq --arg k "$k" --arg tx "$tx" '.txs[$k]=$tx' "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
  sleep 3
}
c() { cast call --rpc-url "$RPC" "$@"; }

cmd_prepare() {
  [[ -f $STATE ]] || [[ $(c $REGISTRAR 'isAvailable(string)(bool)' $LABEL) == true ]] || { echo "$LABEL.eth not available"; exit 1; }
  local price subreg res secret
  price=$(c $REGISTRAR 'getRegisterPrice(string,uint64,address)(uint256,uint256)' $LABEL $DUR $USDC | awk 'NR==1{print $1}')
  subreg=$(c $VF 'predictProxyAddress(address,uint256)(address)' $OP $SALT_REG)
  res=$(c $VF 'predictProxyAddress(address,uint256)(address)' $OP $SALT_RES)
  secret=$(cast keccak "0x$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')")
  [[ -f $STATE ]] && secret=$(jq -r .secret "$STATE")
  [[ -f $STATE ]] || (umask 077; jq -n --arg s "$secret" --arg sr "$subreg" --arg r "$res" --arg p "$price" '{secret:$s,subregistry:$sr,resolver:$r,priceUsdc6:$p,txs:{}}' > "$STATE")
  echo "price $price (6 dp)  subregistry $subreg  resolver $res"
  step usdc.mint $USDC 'mint(address,uint256)' $OP "$price"
  step usdc.approve $USDC 'approve(address,uint256)' $REGISTRAR "$price"
  step subregistry.deploy $VF 'deployProxy(address,uint256,bytes)' $UREG_IMPL $SALT_REG "$(cast calldata 'initialize((address,uint256)[])' "[($OP,$UREG_ROOT)]")"
  step resolver.deploy $VF 'deployProxy(address,uint256,bytes)' $RES_IMPL $SALT_RES "$(cast calldata 'initialize((address,uint256)[],bytes[])' "[($OP,$RES_ROOT)]" '[]')"
  local cm; cm=$(c $REGISTRAR 'makeCommitment(string,address,bytes32,address,address,uint64,bytes32)(bytes32)' $LABEL $OP "$secret" "$subreg" "$res" $DUR $Z32)
  step commit $REGISTRAR 'commit(bytes32)' "$cm"
  echo "committed; run 'register' after $(date -u -d @$(( $(date +%s) + 61 )) +%TZ)"
}

cmd_register() {
  local secret subreg res name node aw pk pkh seat env reg7930
  secret=$(jq -r .secret "$STATE"); subreg=$(jq -r .subregistry "$STATE"); res=$(jq -r .resolver "$STATE")
  step register $REGISTRAR 'register(string,address,bytes32,address,address,uint64,address,bytes32)' $LABEL $OP "$secret" "$subreg" "$res" $DUR $USDC $Z32
  step subregistry.setParent "$subreg" 'setParent(address,string)' $ETHREG $LABEL
  step homie.register "$subreg" 'register(string,address,address,address,uint256,uint64)' $SUB "$DAO" 0x0000000000000000000000000000000000000000 "$res" $CHILD_ROLES 18446744073709551615

  name=$(node -e 'const p="homie.everstrat-agents.eth".split(".").map(l=>Buffer.from(l));process.stdout.write("0x"+Buffer.concat([...p.flatMap(b=>[Buffer.from([b.length]),b]),Buffer.from([0])]).toString("hex"))')
  aw=$(jq -r .agentWallet "$DEPLOYMENT"); seat=$(jq -r .agentSeat "$DEPLOYMENT"); env=$(jq -r .envelope "$DEPLOYMENT")
  pk=$(jq -r .mldsa44.publicKey "$AGENT_KEY_FILE"); pkh=$(cast keccak "$pk")
  [[ $pkh == "$(jq -r .pqPkHash "$DEPLOYMENT")" ]] || { echo "agent key file does not match deployment.json pqPkHash"; exit 1; }
  reg7930=0x0001000003aa36a714$(jq -r .identityRegistry "$DEPLOYMENT" | tr 'A-F' 'a-f' | sed 's/^0x//')
  local t=(
    "agent-registration[$reg7930][$(jq -r .agentId "$DEPLOYMENT")]" "1"
    "description" "Everstrat LP agent. Proposes Uniswap v3 range changes inside an on-chain envelope; humans can veto."
    "url" "https://github.com/everstrat-xyz/ethglobal-hackathon"
    "agent.dao" "eip155:11155111:$DAO"
    "agent.seat" "eip155:11155111:$seat"
    "agent.envelope" "eip155:11155111:$env"
    "agent.pq.alg" "ML-DSA-44"
    "agent.pq.mode" "enforced"
    "agent.pq.pk" "base64:$(node -e "process.stdout.write(Buffer.from('${pk#0x}','hex').toString('base64'))")"
    "agent.pq.pkhash" "$pkh"
    "agent.pq.epoch" "1"
  )
  local calls="" i
  for ((i = 0; i < ${#t[@]}; i += 2)); do calls+="$(cast calldata 'setText(bytes,string,string)' "$name" "${t[i]}" "${t[i+1]}"),"; done
  calls+="$(cast calldata 'setAddress(bytes,uint256,bytes)' "$name" 60 "$aw")"
  step records.multicall "$res" 'multicall(bytes[])' "[$calls]"

  local tok; tok=$(c $ETHREG 'findTokenId(string)(uint256)' $LABEL | awk '{print $1}')
  step 2ld.transferToDao $ETHREG 'safeTransferFrom(address,address,uint256,uint256,bytes)' $OP "$DAO" "$tok" 1 0x
  step subregistry.grantRootToDao "$subreg" 'grantRootRoles(uint256,address)' $UREG_ROOT "$DAO"
  step subregistry.revokeRootFromOperator "$subreg" 'revokeRootRoles(uint256,address)' $UREG_ROOT $OP
  step resolver.grantRootToDao "$res" 'grantRootRoles(uint256,address)' $RES_ROOT "$DAO"
  step resolver.revokeRootFromOperator "$res" 'revokeRootRoles(uint256,address)' $RES_ROOT $OP

  tok=$(c $ETHREG 'findTokenId(string)(uint256)' $LABEL | awk '{print $1}')
  local htok; htok=$(c "$subreg" 'findTokenId(string)(uint256)' $SUB | awk '{print $1}')
  jq --arg t "$tok" --arg h "$htok" --arg o2 "$(c $ETHREG 'ownerOf(uint256)(address)' "$tok")" --arg oh "$(c "$subreg" 'ownerOf(uint256)(address)' "$htok")" \
     --arg r1 "$(c $ETHREG 'roles(uint256,address)(uint256)' "$tok" $OP | awk '{print $1}')" \
     --arg r2 "$(c "$subreg" 'roles(uint256,address)(uint256)' 0 $OP | awk '{print $1}')" \
     --arg r3 "$(c "$res" 'roles(uint256,address)(uint256)' 0 $OP | awk '{print $1}')" \
     '.post={parentTokenId:$t,parentOwner:$o2,homieTokenId:$h,homieOwner:$oh,operatorRoles:{parent:$r1,subregistryRoot:$r2,resolverRoot:$r3}}' "$STATE" > "$STATE.tmp" && mv "$STATE.tmp" "$STATE"
  jq '.post' "$STATE"
}

case ${1:-} in
  prepare) cmd_prepare ;;
  register) cmd_register ;;
  *) sed -n 2,13p "$0"; exit 2 ;;
esac
