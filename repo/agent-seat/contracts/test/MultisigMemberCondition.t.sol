// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MultisigMemberCondition} from "../src/MultisigMemberCondition.sol";

contract MockMultisigReal {
    mapping(address => bool) public isMember;
    bool public reverting;

    function set(address who, bool ok) external { isMember[who] = ok; }
    function setReverting(bool r) external { reverting = r; }
}

contract RevertingMultisig {
    bool public rev;
    function set(bool r) external { rev = r; }
    function isMember(address) external view returns (bool) {
        if (rev) revert("nope");
        return true;
    }
}

contract MultisigMemberConditionTest is Test {
    MultisigMemberCondition cond;
    MockMultisigReal ms;
    address member = address(0xA11CE);
    address outsider = address(0xBAD);

    function setUp() public {
        ms = new MockMultisigReal();
        cond = new MultisigMemberCondition(address(ms));
        ms.set(member, true);
    }

    function _granted(address who) internal view returns (bool) {
        return cond.isGranted(address(this), who, keccak256("PAUSE_PERMISSION"), "");
    }

    function test_MemberPasses() public view {
        assertTrue(_granted(member));
    }

    function test_OutsiderFails() public view {
        assertFalse(_granted(outsider));
    }

    function test_ZeroAddressFails() public view {
        assertFalse(_granted(address(0)));
    }

    /// Removing a member revokes the DAO power in the same block, no redeploy.
    function test_MembershipIsLive() public {
        assertTrue(_granted(member));
        ms.set(member, false);
        assertFalse(_granted(member));
    }

    function test_FailsClosedWhenMembershipReverts() public {
        RevertingMultisig rs = new RevertingMultisig();
        MultisigMemberCondition c = new MultisigMemberCondition(address(rs));
        rs.set(true);
        assertFalse(c.isGranted(address(this), member, keccak256("PAUSE_PERMISSION"), ""));
    }

    function test_ConstructorRejectsNonMultisig() public {
        vm.expectRevert(abi.encodeWithSelector(MultisigMemberCondition.InvalidMultisig.selector, address(0xDEAD)));
        new MultisigMemberCondition(address(0xDEAD));
    }

    function test_PermissionIdAndArgsAreIgnored() public view {
        assertTrue(cond.isGranted(address(0x1234), member, bytes32(0), hex"deadbeef"));
    }
}
