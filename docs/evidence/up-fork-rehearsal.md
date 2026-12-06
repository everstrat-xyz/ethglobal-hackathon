# `everfleet up` rehearsal (Sepolia fork, local sshd as the VM)

Recorded 2026-12-06 on an `anvil --fork-url` of Sepolia at block 12281830. Not a live-network result.

| Part | What stood in for it | Result |
|---|---|---|
| Funded operator wallet | throwaway key, 100 ETH via `anvil_setBalance`, added to the Multisig by impersonating the DAO | preflight passed; signed the 0.05 ETH float transfer and `GuardianRelay.setAgentWallet` in-process |
| VM | OpenSSH 9.2 `sshd` on `127.0.0.1:2222` | `up` failed closed on the unauthorized key, resumed after authorizing it |
| SSH KEX | `sntrup761x25519-sha512@openssh.com` (OpenSSH 9.2 has no ML-KEM; run with `--allow-sntrup`) | negotiated algorithm read back from `ssh -v` and matched |
| `keyd` | real, run through the ssh session | agent wallet and ML-DSA-44 key generated on the "VM"; consent signed there |
| Venice key | `curl` stubbed to answer `200` | pushed over stdin to `/run/keyd/venice`; **no live Venice call was made** |
| Bootstrap | `keyd`, `hermes`, `hermes-run` stubbed | **`bootstrap.sh` (Node pin, Hermes installer) was not run** |
| P1 repair | executed on the fork with guardian impersonation | needed before `humanSPP.createProposal` works |
| H1 proposal | created by `up`, approved by two impersonated guardians, executed inside the 8004 signature window | seat bound to the VM's keys; ENS `addr`, `agent.pq.pk`, `agent.pq.pkhash` rewritten |
| Attestation | `attestPQ` signed in the VM, sent by `keyd send` | live-verifier code accepted it, 13,169,842 gas |
| Aleph | none | **not exercised** |

Final `everfleet verify`: 17/17 PASS (with the VM's wallet and key hash).

Two defects the rehearsal found and fixed: `attestPQ`'s deadline was taken from the wall clock instead of the chain's block time, and `GuardianRelay` kept the previous agent wallet, so the new agent could not self-pause (`up` now rotates it).
