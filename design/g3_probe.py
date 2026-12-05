import json, urllib.request
from Crypto.Hash import keccak

RPC = "https://ethereum-sepolia-rpc.publicnode.com"
FACTORY = "0x0227628f3F023bb0B980b67D528571c95c6DaC1c"
NPM = "0x1238536071E1c677A632429e3655c799b22cDA52"
WETH = "0xfff9976782d46cc05630d1f6ebab18b2324d6b14"
USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"
REGISTRY = "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e"

def sel(sig):
    return keccak.new(digest_bits=256, data=sig.encode()).hexdigest()[:8]

def call(to, data):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":to,"data":data},"latest"]}).encode(), {"content-type":"application/json"})
    r = json.load(urllib.request.urlopen(req, timeout=30))
    return r.get("result") or r.get("error")

def pad(addr): return "0"*24 + addr[2:].lower()
def u24(n): return hex(n)[2:].rjust(64, "0")

print("code factory:", str(call(FACTORY, "0x")).__len__() if False else "n/a")
for fee, label in [(500,"0.05%"),(3000,"0.3%")]:
    d = "0x"+sel("getPool(address,address,uint24)")+pad(WETH)+pad(USDC)+u24(fee)
    pool = call(FACTORY, d)
    print(f"getPool({label}) ->", pool)
    if isinstance(pool,str) and int(pool,16) != 0:
        p = "0x"+pool[-40:]
        slot0 = call(p, "0x3850c7bd")
        print("  slot0 raw:", slot0[:80])
        obs = None
        # observationCardinality / Next from slot0 words 3,4
        if isinstance(slot0,str) and len(slot0) > 2:
            w = slot0[2:]
            words = [w[i:i+64] for i in range(0, len(w), 64)]
            print("  cardinality:", int(words[3],16), "next:", int(words[4],16))
        # observe([600,0]) -> selector 0x883bdbfd, array of uint32
        arr = "0"*64 + "2" + "0"*63 + hex(600)[2:].rjust(64,"0") + "0"*64
        print("  observe(600,0):", str(call(p, "0x"+sel("observe(uint32[])")+arr))[:100])
        print("  liquidity():", str(call(p, "0x1a686502"))[:80])

# ENS: namehash everstrat-agents.eth
def namehash(name):
    node = b"\x00"*32
    for label in reversed(name.split(".")):
        node = keccak.new(digest_bits=256, data=node + keccak.new(digest_bits=256, data=label.encode()).digest()).digest()
    return node.hex()
for nm in ["everstrat-agents.eth","everstrat-dao.eth","evst-agents.eth"]:
    h = namehash(nm)
    owner = call(REGISTRY, "0x"+sel("owner(bytes32)")+h)
    print(f"ENS {nm}: owner={owner}")
