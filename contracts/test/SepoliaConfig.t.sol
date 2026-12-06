// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

/// @notice Deploy scripts read their addresses from cli/config/sepolia.json (DESIGN §2.8), written by
///         cli/scripts/gen-config.ts. This checks Foundry can read and parse it with the cheatcodes a
///         script would use.
contract SepoliaConfigTest is Test {
    function test_ConfigParses() public view {
        string memory j = vm.readFile("../cli/config/sepolia.json");
        assertEq(vm.parseJsonUint(j, ".chainId"), 11155111);
        assertEq(vm.parseJsonAddress(j, ".osx.daoFactory"), 0xB815791c233807D39b7430127975244B36C19C8e);
        assertEq(vm.parseJsonUint(j, ".plugins.spp.build"), 3);
        assertEq(vm.parseJsonUint(j, ".pool.fee"), 500);
        assertTrue(vm.parseJsonBool(j, ".erc8004.canonical"));
        address[8] memory nonzero = [
            vm.parseJsonAddress(j, ".osx.pluginSetupProcessor"),
            vm.parseJsonAddress(j, ".osx.conditionFactory"),
            vm.parseJsonAddress(j, ".plugins.spp.repo"),
            vm.parseJsonAddress(j, ".plugins.multisig.repo"),
            vm.parseJsonAddress(j, ".uniswap.positionManager"),
            vm.parseJsonAddress(j, ".pool.address"),
            vm.parseJsonAddress(j, ".pool.stable"),
            vm.parseJsonAddress(j, ".erc8004.identityRegistry")
        ];
        for (uint256 i = 0; i < nonzero.length; i++) assertTrue(nonzero[i] != address(0));
    }
}
