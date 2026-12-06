// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {GuardianRelay, ISPPMin} from "../src/GuardianRelay.sol";

contract MockSpp {
    ISPPMin.ProposalState public st = ISPPMin.ProposalState.Active;
    uint256 public lastId;
    uint16 public lastStage;
    ISPPMin.ResultType public lastResult;
    bool public called;

    function setState(ISPPMin.ProposalState s) external { st = s; }
    function state(uint256) external view returns (ISPPMin.ProposalState) { return st; }
    function reportProposalResult(uint256 id, uint16 stage, ISPPMin.ResultType r, bool) external {
        lastId = id; lastStage = stage; lastResult = r; called = true;
    }
}

contract MockGuardianCondition {
    address public guardian;
    address public dao;
    constructor(address g, address d) { guardian = g; dao = d; }
    function isGranted(address, address who, bytes32 pid, bytes calldata) external view returns (bool) {
        if (pid == keccak256("UNPAUSE_PERMISSION")) return who == dao;
        if (pid == keccak256("SET_AGENT_PERMISSION")) return who == dao;
        return who == guardian;
    }
}

contract GuardianRelayTest is Test {
    GuardianRelay relay;
    MockSpp spp;
    MockGuardianCondition cond;
    address guardian = address(0x600D);
    address dao = address(0xDA0);
    address agent = address(0xA9E47);

    function setUp() public {
        spp = new MockSpp();
        cond = new MockGuardianCondition(guardian, dao);
        relay = new GuardianRelay(dao, address(spp), 0, address(cond), agent);
    }

    function test_GuardianCanVeto() public {
        vm.prank(guardian);
        relay.veto(42);
        assertTrue(spp.called());
        assertEq(spp.lastId(), 42);
        assertEq(uint8(spp.lastResult()), uint8(ISPPMin.ResultType.Veto));
    }

    function test_NonGuardianCannotVeto() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(GuardianRelay.Unauthorized.selector);
        relay.veto(42);
    }

    function test_VetoOnNonActiveReverts() public {
        spp.setState(ISPPMin.ProposalState.Executed);
        vm.prank(guardian);
        vm.expectRevert(abi.encodeWithSelector(GuardianRelay.NotActive.selector, ISPPMin.ProposalState.Executed));
        relay.veto(42);
    }

    function test_GuardianPauses() public {
        vm.prank(guardian);
        relay.pause();
        assertTrue(relay.paused());
    }

    function test_DoublePauseReverts() public {
        vm.startPrank(guardian);
        relay.pause();
        vm.expectRevert(GuardianRelay.AlreadyPaused.selector);
        relay.pause();
        vm.stopPrank();
    }

    function test_OnlyDaoUnpauses() public {
        vm.prank(guardian);
        relay.pause();
        vm.prank(guardian);
        vm.expectRevert(GuardianRelay.Unauthorized.selector);
        relay.unpause();
        vm.prank(dao);
        relay.unpause();
        assertFalse(relay.paused());
    }

    function test_UnpauseWhenNotPausedReverts() public {
        vm.prank(dao);
        vm.expectRevert(GuardianRelay.NotPaused.selector);
        relay.unpause();
    }

    /// A veto stays valid while the proposal only waits to advance, not after execution.
    function test_VetoWorksOnAdvanceable() public {
        spp.setState(ISPPMin.ProposalState.Advanceable);
        vm.prank(guardian);
        relay.veto(7);
        assertTrue(spp.called());
    }

    function test_AgentCanPauseItself() public {
        vm.prank(agent);
        relay.pause();
        assertTrue(relay.paused());
    }

    function test_NonGuardianCannotPause() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(GuardianRelay.Unauthorized.selector);
        relay.pause();
    }

    function test_SetAgentWalletIsDaoOnly() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(GuardianRelay.Unauthorized.selector);
        relay.setAgentWallet(address(0xBEEF));
    }

    /// Rotation moves the self-pause power with the key, in one call.
    function test_RotatedAgentPausesInstead() public {
        vm.prank(dao);
        relay.setAgentWallet(address(0xBEEF));
        vm.prank(agent);
        vm.expectRevert(GuardianRelay.Unauthorized.selector);
        relay.pause();
        vm.prank(address(0xBEEF));
        relay.pause();
        assertTrue(relay.paused());
    }
}
