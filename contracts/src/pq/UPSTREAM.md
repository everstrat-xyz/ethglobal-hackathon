# Vendored: ML-DSA-44 verifier bytecode

- Repo: https://github.com/eth-act/ml-dsa-fv (Ethereum Foundation applied-cryptography team)
- File: `MlDsa44/Reference/reference.hex` @ master, fetched 2026-12-05
- sha256: e4969fa61cdd236c3b8f05f48380ee6210f046f12b3de38665b783b1f50b7c27
- Licence: Apache-2.0 (see LICENSE)
- Interface: EIP-8355 calldata `pk (1312) ‖ σ (2420) ‖ M`, returns one word: 1 iff FIPS 204 ML-DSA-44 Verify accepts with ctx = "".
- Gas: proved schedule; 13.06M measured for the first fixture. Deploy with `create`; never call it in the same tx as `propose` (EIP-7825 cap).
- Formally verified in Lean 4; compiler provenance is documentation only — the theorems are about these bytes.
