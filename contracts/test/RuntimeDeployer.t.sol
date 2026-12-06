// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {RuntimeDeployer} from "../src/pq/RuntimeDeployer.sol";

/// The Sepolia verifier at 0x269A…E5C1 was deployed by passing runtime code to `create` and holds 32
/// zero bytes. This pins the fix: the deployed account's code is the vendored runtime, and it verifies.
contract RuntimeDeployerTest is Test {
    function deployIt(bytes memory runtime) external returns (address) {
        return RuntimeDeployer.deploy(runtime);
    }

    function test_DeploysVerifierRuntimeAndItVerifies() public {
        bytes memory runtime = vm.parseBytes(vm.trim(vm.readFile("src/pq/MlDsa44.hex")));
        address v = this.deployIt(runtime);
        assertEq(keccak256(v.code), keccak256(runtime));

        // fixture line: "<hex calldata> <expected>"; the first one is a valid vector
        string[] memory parts = vm.split(vm.readLine("test/fixtures/calldata.txt"), " ");
        (bool ok, bytes memory ret) = v.call{gas: 16_000_000}(vm.parseBytes(parts[0]));
        assertTrue(ok);
        assertEq(abi.decode(ret, (uint256)), vm.parseUint(parts[1]));
    }

    function test_BareRuntimeThroughCreateIsNotTheVerifier() public {
        bytes memory runtime = vm.parseBytes(vm.trim(vm.readFile("src/pq/MlDsa44.hex")));
        address bad;
        assembly {
            bad := create(0, add(runtime, 0x20), mload(runtime))
        }
        assertTrue(keccak256(bad.code) != keccak256(runtime));
    }
}
