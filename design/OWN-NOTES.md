# Operator notes (mine, pre-merge) — do not ship as-is

## Verified facts (2026-12-05)
- Event: ETHGlobal *Agentic Markets*, async, hacking 3–10 Dec, **submission due 6 Dec**, judging to 10 Dec. Tracks: From Scratch / Extend Open Source / Ship a Feature. Max 3 sponsor SDKs, teams 1–5. Prizes: Uniswap Foundation $5,000, ENS $5,000, Hedera, Tachi, ParticleCS.
- Uniswap tweet (01.12): "full stack platform for onchain finance: v2, v3 and v4 contracts, developer tools, APIs and Unichain".
- ENS tweet (01.12): "ENS is the universal pointer… give the agents you build **a name, a reputation, and a place to be found**."
- ENSIP-25 exists: `agent-registration[<ERC-7930 registry>][<agentId>]` text record; ERC-8004 mainnet registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`; example ERC-7930 encoding `0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432`.
- ENS docs `/building-with-ai`: llms.txt, Context7 MCP, ENS MCP by Namespace, ENSv2 readiness guide (ENSv2 live on mainnet).
- Aragon OSx v1.4.0 deployed on Sepolia (DAOFactory `0xB815791c233807D39b7430127975244B36C19C8e`; AddresslistVoting, Multisig, TokenVoting, **StagedProposalProcessor** repos all present). Primitive set: `grantWithCondition`, `IPermissionCondition`, `ExecuteSelectorCondition`, `SafeOwnerCondition`, `RuledCondition`, SPP.
- Aleph Cloud CLI: `curl -fsSL https://apt.aleph.im/install.sh | sudo bash && apt install aleph-cli`; `aleph account create`, `aleph credit`, `aleph instance create --image ubuntu26 --size 1vcpu-2gb --ssh-pubkey-file`, `aleph instance logs`, `aleph instance list`; IPv6 public by default, IPv4 only via port-forward/custom domain; confidential = AMD SEV, needs `sevctl` + encrypted disk + IPFS (heavy → optional).
- Uniswap v3 Sepolia: factory `0x0227628f3F023bb0B980b67D528571c95c6DaC1c`, NPM `0x1238536071E1c677A632429e3655c799b22cDA52`, UniversalRouter `0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b`, WETH `0xfff9976782d46cc05630d1f6ebab18b2324d6b14`.
- Uniswap AI skills repo `Uniswap/uniswap-ai` MIT; `liquidity-planner` Steps 1–7 = intent→pool→TVL→metrics→range; Step 8 = deep link; Step 9 = open browser.
- PQC: FIPS 203/204/205 Aug 2024. EF Lean Ethereum, 2029 target, pq.ethereum.org; Google ~1,200 logical qubits. Fireblocks ML-DSA-44 EVM verifier **1.23M gas** (was 8.09M); pure-Solidity ML-DSA-65 = **163M gas** (>36M block gas) → L1 single-tx full verify not viable; SPHINCS+ ~127k gas but 17–50KB signatures; optimistic verifier ~295k submit (PoC). Base Sepolia has a live MLDSAVerifier `0xe42C6eF5b71834930faC33780bE730F7112a3a6B` (ML-DSA-65).
- OpenSSH ≥9.9 has `mlkem768x25519-sha256` KEX; fingerprint-pin via SSHFP.

## My architecture (to compare with Claude)
- **Condition-first**: one bespoke `EnvelopeCondition` implementing `IPermissionCondition`, granted on the DAO's EXECUTE permission to the agent EOA, `ANY_ADDR` style but decoded: allow-list `(target, selector)` pairs (NPM.mint / increaseLiquidity / decreaseLiquidity / collect, strategy functions), then argument rules: pool key in allow-list, tick band ±X around stored anchor and inside global band, spacing alignment, `amount*Max` ≤ per-tx cap, rolling-epoch budget, deadline ≤ now+15m, recipient ∈ allow-list, per-pool cooldown, `paused` flag. Fail closed on any decode error.
- **Seat**: `AgentMember` plugin holds PQ pubkey hash + status + intent nonces; `propose()` requires hybrid sig (ECDSA + ML-DSA over `intentDigest = keccak(chainId, member, nonce, calldataHash, expiry)`). PQ verified optimistically (sig blob committed; executable verifier via Base Sepolia in demo).
- **Governance**: SPP stage 0 (agent, auto) → stage 1 Multisig 3-of-5 veto window → execute. Envelope expansion = same pipeline without stage-0 auto-pass, i.e. a normal multisig proposal.
- **Pause**: `SafeOwnerCondition` on PAUSE permission to the current 5 Safe owners; `paused` flips `EnvelopeCondition` to false; exits unaffected.
- **Identity**: `everstrat.eth → agents.everstrat.eth → lp-01.agents.everstrat.eth`; records `pq-pubkey`, `pq-alg=ML-DSA-65`, `envelope`, `policy-hash`, `eth-address`, `ssh-fp` (SSHFP), `agent-registration[...]` (ENSIP-25, value "1"), `url`, `com.everstrat.capabilities`. ERC-8004 registration file pinned; identity gates capability because the envelope stores the namehash, not the EOA — rotate the EOA without touching permissions.
- **CLI**: `evagent up|status|rotate|pause|resume|down`, dry-run by default, `--arm` to sign. `up` = keygen (ed25519 + mlkem + evm) → aleph credit/instance → ssh over mlkem → install hermes → venice key in .env (600) → skills → ERC-8004 + ENS records → grant proposal → attestation.
- **Skill repo**: fork `uniswap-ai`, keep analysis steps, add `lp-proposal` (calldata + Aragon JSON + `check_envelope` dry-run + human diff), `swap-proposal`, `v4-guard` (uses official `v4-security-foundations`), `dao-context` (reads ENS/envelope). Each skill: `SKILL.md` + `references/proposal-schema.md` + `scripts/`. Generic — no Everstrat addresses hard-coded.
- **Demo receipts**: Sepolia DAO + proposal links, position NFT minted, condition revert on an out-of-band proposal, ENS resolver read-back, PQ `cast call` returning true on Base Sepolia, Aleph VM running Hermes answering in the DAO chat, TEE/host attestation artifact.

## Judge risk to kill
- "It's a mocked demo" → every step real tx + links; no fabricated APY.
- "The agent has a hot key anyway" → envelope caps mean key theft ≠ fund theft; state the max extractable value.
- "PQ is theatre" → show the gas numbers and where verification actually happens; name the residual ECDSA risk.
- "Two bolted-on demos" → one story: *a name, a mandate, a receipt*.

## Revision 2026-12-05 (after Arseny): Safe is out of the demo DAO

Decision: **abandon Safe as governance, go Aragon-native.** The operator's target is an Aragon DAO, not a Safe wearing an Aragon coat.
- Human pipeline stage 0 body = the DAO's **OSx Multisig plugin** (automatic body, 2-of-3 members = demo guardians), not a Safe manual body.
- Guardian gate = new `MultisigMemberCondition` (7 tests: member passes, outsider/zero fail, membership is live, fails closed when the read reverts, constructor rejects a non-multisig). Replaces `SafeOwnerCondition` on VETO, PAUSE and humanSPP `CREATE_PROPOSAL`.
- Membership is a DAO permission (`MANAGE_MEMBERSHIP_PERMISSION_ID` → DAO, exercised through the timelocked human pipeline), so the guardian set is governed by the DAO instead of by a second system's owner list.
- Safe now appears in exactly two places: (1) the advisory `--adapter safe-batch` output so non-Aragon DAOs can still use the skill, (2) `Migrate.s.sol` — the mainnet Safe 3-of-5 is what migration *replaces*, so it must be read, not rebuilt.
- Superseded above: "Pause: `SafeOwnerCondition` … to the current 5 Safe owners" → `MultisigMemberCondition` to the Multisig members.
