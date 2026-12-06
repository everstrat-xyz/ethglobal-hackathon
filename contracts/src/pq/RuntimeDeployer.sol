// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Deploys raw RUNTIME bytecode (e.g. the ML-DSA-44 verifier in MlDsa44.hex).
/// @dev `create` runs its input as a constructor. Runtime code passed bare executes as one and the
///      account ends up holding whatever it returns, not the verifier. The 12-byte prefix
///      `PUSH2 len PUSH1 0x0c PUSH0 CODECOPY PUSH2 len PUSH0 RETURN` copies the runtime and returns it.
library RuntimeDeployer {
    error DeployFailed();

    function initCode(bytes memory runtime) internal pure returns (bytes memory) {
        uint16 len = uint16(runtime.length);
        return abi.encodePacked(hex"61", len, hex"600c5f3961", len, hex"5ff3", runtime);
    }

    function deploy(bytes memory runtime) internal returns (address addr) {
        bytes memory code = initCode(runtime);
        assembly {
            addr := create(0, add(code, 0x20), mload(code))
        }
        if (addr == address(0) || keccak256(addr.code) != keccak256(runtime)) revert DeployFailed();
    }
}
