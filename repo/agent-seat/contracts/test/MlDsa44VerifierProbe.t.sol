// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";

/// @notice G1 probe: the frozen eth-act/ml-dsa-fv ML-DSA-44 verifier bytecode must return
///         1 for every `valid` fixture and 0 for every negative fixture (bit-flips, truncation,
///         hint/norm edge cases), within the EIP-7825 per-tx gas cap.
/// @dev Vectors: eth-act/ml-dsa-fv `vectors/calldata.txt` (Apache-2.0), format `<calldata> <expected> <label>`.
contract MlDsa44VerifierProbeTest is Test {
    address constant V = address(0x8355);
    uint256 constant TX_GAS_CAP = 16_777_216; // EIP-7825

    function setUp() public {
        bytes memory code = vm.parseBytes(vm.trim(vm.readFile("test/fixtures/reference.hex")));
        assertGt(code.length, 0, "verifier bytecode empty");
        vm.etch(V, code);
        assertEq(V.code.length, 5289, "unexpected verifier size");
    }

    function test_AllFixtures() public {
        string memory path = "test/fixtures/calldata.txt";
        uint256 pass;
        uint256 fail;
        string memory line = vm.readLine(path);
        while (bytes(line).length != 0) {
            if (bytes(line).length < 100) { line = vm.readLine(path); continue; }
            (bytes memory data, uint8 expected) = _parse(line);
            (bool ok, bytes memory ret) = V.call(data);
            uint256 got = 0;
            if (ok && ret.length >= 32) got = abi.decode(ret, (uint256));
            if (got == expected) pass++;
            else {
                fail++;
                console2.log("MISMATCH", line);
                console2.logUint(got);
                console2.logUint(expected);
            }
            line = vm.readLine(path);
        }
        console2.log("pass", pass);
        console2.log("fail", fail);
        assertEq(fail, 0, "fixture mismatch");
        assertGt(pass, 40, "too few fixtures");
    }

    function test_GasWithinCap() public {
        (bytes memory data,) = _parse(vm.readLine("test/fixtures/calldata.txt"));
        uint256 g0 = gasleft();
        (bool ok, bytes memory ret) = V.call(data);
        uint256 used = g0 - gasleft();
        assertTrue(ok);
        assertEq(abi.decode(ret, (uint256)), 1);
        console2.log("gas used (valid case)", used);
        assertLt(used, TX_GAS_CAP, "exceeds EIP-7825 per-tx cap");
    }

    function test_GasIsMeteredFromAnyCaller() public {
        (bytes memory data,) = _parse(vm.readLine("test/fixtures/calldata.txt"));
        vm.prank(address(0xBEEF));
        (bool ok, bytes memory ret) = V.call(data);
        assertTrue(ok);
        assertEq(abi.decode(ret, (uint256)), 1, "result depends on caller");
    }

    function _parse(string memory line) internal view returns (bytes memory data, uint8 expected) {
        string[] memory parts = vm.split(line, " ");
        data = vm.parseBytes(parts[0]);
        expected = uint8(vm.parseUint(parts[1]));
    }
}
