// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentSeat, ISPPMin} from "../src/AgentSeat.sol";

contract MockIdentity {
    address public owner;
    mapping(uint256 => address) public wallet;
    constructor(address o, address w) { owner = o; wallet[1] = w; }
    function ownerOf(uint256) external view returns (address) { return owner; }
    function getAgentWallet(uint256) external view returns (address) { return wallet[1]; }
    function setWallet(address w) external { wallet[1] = w; }
    function setOwner(address o) external { owner = o; }
}

contract MockGuard2 {
    bool public paused;
    function setPaused(bool p) external { paused = p; }
}

contract MockEnvelope {
    bool public allow = true;
    function set(bool a) external { allow = a; }
    function isGranted(address, address, bytes32, bytes calldata) external view returns (bool) { return allow; }
}

contract MockVerifier {
    bool public ok = true;
    function set(bool v) external { ok = v; }
    function verify(bytes calldata) external view returns (uint256) { return ok ? 1 : 0; }
}

contract MockSpp2 {
    uint256 public count;
    function createProposal(bytes calldata, ISPPMin.Action[] calldata, uint128, uint64, bytes[][] calldata) external returns (uint256) {
        return ++count;
    }
}

contract AgentSeatTest is Test {
    AgentSeat seat;
    MockIdentity id;
    MockGuard2 guard;
    MockEnvelope env;
    MockVerifier verifier;
    MockSpp2 spp;

    address dao = address(0xDA0);
    address agent = address(0xA9E47);
    bytes32 constant EXECUTE_ID = keccak256("EXECUTE_PERMISSION");
    bytes pk;

    function setUp() public {
        pk = new bytes(1312);
        pk[0] = 0x01;
        id = new MockIdentity(dao, agent);
        guard = new MockGuard2();
        env = new MockEnvelope();
        verifier = new MockVerifier();
        spp = new MockSpp2();
        seat = new AgentSeat(
            dao, address(spp), address(id), address(env), address(guard),
            address(verifier), AgentSeat.PqMode.Enforced, 2420, 2, 1, bytes32(uint256(0xE05))
        );
        vm.prank(dao);
        seat.setAgentKeys(1, keccak256(pk), 1);
    }

    function _actions() internal pure returns (ISPPMin.Action[] memory a) {
        a = new ISPPMin.Action[](2);
        a[0] = ISPPMin.Action(address(0xBEEF), 0, abi.encodeWithSignature("consume(uint256,bytes32)", 1, bytes32(uint256(1))));
        a[1] = ISPPMin.Action(address(0xBEEF), 0, "");
    }

    function _digest(ISPPMin.Action[] memory a, bytes memory meta, uint64 deadline, uint256 n) internal view returns (bytes32) {
        return keccak256(abi.encode(seat.TYPEHASH(), block.chainid, address(seat), address(spp), 1, 1, n, keccak256(abi.encode(a)), keccak256(meta), deadline));
    }

    function _attest(ISPPMin.Action[] memory a, bytes memory meta, uint64 deadline) internal {
        bytes32 d = _digest(a, meta, deadline, seat.nonce());
        vm.prank(agent);
        seat.attestPQ(d, abi.encodePacked(pk, new bytes(2420), "m"), deadline);
    }

    function test_HappyPath() public {
        uint64 dl = uint64(block.timestamp + 1 hours);
        ISPPMin.Action[] memory a = _actions();
        _attest(a, "meta", dl);
        vm.prank(agent);
        uint256 pid = seat.propose(a, "meta", dl, pk, new bytes(2420), "");
        assertEq(pid, 1);
        assertEq(seat.nonce(), 1);
    }

    function test_ProposeWithoutAttestReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(_actions(), "meta", uint64(block.timestamp + 1 hours), pk, new bytes(2420), "");
    }

    function test_ApprovalIsSingleUse() public {
        uint64 dl = uint64(block.timestamp + 1 hours);
        ISPPMin.Action[] memory a = _actions();
        _attest(a, "m1", dl);
        vm.startPrank(agent);
        seat.propose(a, "m1", dl, pk, new bytes(2420), "");
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(a, "m1", dl, pk, new bytes(2420), "");
        vm.stopPrank();
    }

    function test_ApprovalExpires() public {
        uint64 dl = uint64(block.timestamp + 1 hours);
        ISPPMin.Action[] memory a = _actions();
        _attest(a, "m", dl);
        vm.warp(block.timestamp + 11 minutes);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(a, "m", dl, pk, new bytes(2420), "");
    }

    function test_WrongCallerReverts() public {
        vm.prank(address(0xBAD));
        vm.expectRevert(AgentSeat.NotAgentWallet.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp + 1 hours), pk, new bytes(2420), "");
    }

    function test_IdentityNotOwnedByDaoReverts() public {
        id.setOwner(address(0xBAD));
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotDaoAgent.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp + 1 hours), pk, new bytes(2420), "");
    }

    function test_WrongPkReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentSeat.WrongPqKey.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp + 1 hours), abi.encodePacked(bytes32(uint256(9))), new bytes(2420), "");
    }

    function test_BadSigLenReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentSeat.BadPqSigLen.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp + 1 hours), pk, new bytes(10), "");
    }

    function test_PausedReverts() public {
        guard.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.Paused.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp + 1 hours), pk, new bytes(2420), "");
    }

    function test_ExpiredDeadlineReverts() public {
        vm.prank(agent);
        vm.expectRevert(AgentSeat.Expired.selector);
        seat.propose(_actions(), "m", uint64(block.timestamp - 1), pk, new bytes(2420), "");
    }

    function test_EnvelopeViolationReverts() public {
        env.set(false);
        uint64 dl = uint64(block.timestamp + 1 hours);
        ISPPMin.Action[] memory a = _actions();
        _attest(a, "m", dl);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.EnvelopeViolation.selector);
        seat.propose(a, "m", dl, pk, new bytes(2420), "");
    }

    function test_BadSignatureDoesNotAttest() public {
        verifier.set(false);
        uint64 dl = uint64(block.timestamp + 1 hours);
        ISPPMin.Action[] memory a = _actions();
        _attest(a, "m", dl);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(a, "m", dl, pk, new bytes(2420), "");
    }

    function test_RateLimit() public {
        uint64 dl = uint64(block.timestamp + 1 hours);
        for (uint256 i = 0; i < 2; i++) {
            ISPPMin.Action[] memory a = _actions();
            bytes memory m = abi.encodePacked("m", i);
            _attest(a, m, dl);
            vm.prank(agent);
            seat.propose(a, m, dl, pk, new bytes(2420), "");
        }
        ISPPMin.Action[] memory a3 = _actions();
        bytes memory m3 = "m3";
        _attest(a3, m3, dl);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.RateLimited.selector);
        seat.propose(a3, m3, dl, pk, new bytes(2420), "");
    }

    function test_StaleEpochReverts() public {
        vm.prank(dao);
        vm.expectRevert(AgentSeat.StaleEpoch.selector);
        seat.setAgentKeys(1, keccak256(pk), 1);
    }

    function test_OnlyDaoSetsKeys() public {
        vm.expectRevert();
        seat.setAgentKeys(1, keccak256(pk), 5);
    }
}
