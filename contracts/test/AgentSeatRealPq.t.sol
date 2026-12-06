// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {AgentSeat, ISPPMin} from "../src/AgentSeat.sol";
import {MockIdentity, MockGuard2, MockEnvelope, MockSpp2} from "./AgentSeat.t.sol";

/// @notice Branch (a) with the real verifier: the eth-act ML-DSA-44 bytecode (same bytes as
///         src/pq/MlDsa44.hex) sits at the verifier address, and the agent's signatures come from
///         noble post-quantum, the library keyd uses. Fixture: test/fixtures/agentseat-pq.json,
///         written by cli/scripts/pq-fixture.ts from a public test seed. Identity, envelope, guard and SPP
///         stay mocked; the Sepolia fork run waits for the deployed DAO (T10).
contract AgentSeatRealPqTest is Test {
    uint256 constant TX_GAS_CAP = 16_777_216; // EIP-7825
    uint64 constant DEADLINE = 1_900_000_000; // fixed, so the signed digest does not move
    address constant VERIFIER = address(0x8355);
    bytes constant META = "ipfs://agent-proposal";
    bytes constant OTHER_META = "ipfs://another-proposal";

    address dao = address(0xDA0);
    address agent = address(0xA9E47);

    AgentSeat seat;
    MockIdentity id;
    MockGuard2 guard;
    MockEnvelope env;
    MockSpp2 spp;

    bytes pk;
    bytes sig;
    bytes sigOther;
    bytes sigCtx;
    bytes32 fxDigest;
    bytes32 fxOtherDigest;

    function setUp() public {
        // The fixture is signed over digests that bind the chain id. Pin it so the suite also passes
        // under --fork-url (Sepolia would otherwise change every digest).
        vm.chainId(31337);
        vm.etch(VERIFIER, vm.parseBytes(vm.trim(vm.readFile("test/fixtures/reference.hex"))));
        string memory j = vm.readFile("test/fixtures/agentseat-pq.json");
        pk = vm.parseJsonBytes(j, ".pk");
        sig = vm.parseJsonBytes(j, ".sig");
        sigOther = vm.parseJsonBytes(j, ".sigOther");
        sigCtx = vm.parseJsonBytes(j, ".sigCtx");
        fxDigest = vm.parseJsonBytes32(j, ".digest");
        fxOtherDigest = vm.parseJsonBytes32(j, ".otherDigest");

        id = new MockIdentity(dao, agent);
        guard = new MockGuard2();
        env = new MockEnvelope();
        spp = new MockSpp2();
        seat = new AgentSeat(
            dao, address(spp), address(id), address(env), address(guard),
            VERIFIER, AgentSeat.PqMode.Enforced, 2420, 5, 1, bytes32(0), bytes32(uint256(0xE05))
        );
        vm.prank(dao);
        seat.setAgentKeys(1, keccak256(pk), 1);
        env.setExpect(dao, address(spp));
    }

    function _actions() internal pure returns (ISPPMin.Action[] memory a) {
        a = new ISPPMin.Action[](2);
        a[0] = ISPPMin.Action(address(0xBEEF), 0, abi.encodeWithSignature("consume(uint256,bytes32)", 1, bytes32(uint256(1))));
        a[1] = ISPPMin.Action(address(0xBEEF), 0, "");
    }

    /// Same formula as AgentSeat.propose (DESIGN §3.3), at the seat's current nonce.
    function _digest(bytes memory meta) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                seat.TYPEHASH(), block.chainid, address(seat), address(spp), seat.agentId(), seat.keyEpoch(),
                seat.nonce(), keccak256(abi.encode(_actions())), keccak256(meta), DEADLINE
            )
        );
    }

    function _attest(bytes32 digest, bytes memory s, bytes32 m) internal returns (bool ok) {
        vm.prank(agent);
        ok = seat.attestPQ(digest, abi.encodePacked(pk, s, m), DEADLINE);
    }

    function _propose(bytes memory meta) internal returns (uint256) {
        vm.prank(agent);
        return seat.propose(_actions(), meta, DEADLINE, pk, sig, "");
    }

    /// The fixture was signed over these digests. If deploy order or the TYPEHASH changes, they
    /// move: rerun cli/scripts/pq-fixture.ts with the two values logged here.
    function test_FixtureSignsTheSeatsDigests() public view {
        bytes32 d = _digest(META);
        bytes32 o = _digest(OTHER_META);
        console2.logBytes32(d);
        console2.logBytes32(o);
        assertEq(d, fxDigest, "digest moved: regenerate agentseat-pq.json");
        assertEq(o, fxOtherDigest, "other digest moved: regenerate agentseat-pq.json");
    }

    function test_RealSignatureAttestsThenProposes() public {
        bytes32 d = _digest(META);
        uint256 g0 = gasleft();
        bool ok = _attest(d, sig, d);
        uint256 used = g0 - gasleft();
        console2.log("attestPQ gas (execution, real verifier)", used);
        assertTrue(ok, "real signature must attest");
        assertLt(used, TX_GAS_CAP, "attestPQ over the EIP-7825 per-tx cap");
        assertEq(seat.pqApproval(d), uint64(block.timestamp) + seat.APPROVAL_TTL());

        assertEq(_propose(META), 1);
        assertEq(seat.nonce(), 1);
        assertEq(seat.pqApproval(d), 0, "approval not consumed");
    }

    /// Replaying the same signed approval after a proposal gets nowhere: the signature still
    /// verifies, but the nonce has moved, so `propose` needs a digest nobody signed.
    function test_ReplayAfterProposeReverts() public {
        bytes32 d = _digest(META);
        assertTrue(_attest(d, sig, d));
        _propose(META);
        assertTrue(_attest(d, sig, d), "old signature still verifies");
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(_actions(), META, DEADLINE, pk, sig, "");
    }

    /// Acceptance (a): a bit-flipped signature attests false and `propose` then reverts NotAttested.
    function test_BitFlippedSignatureAttestsFalse() public {
        bytes32 d = _digest(META);
        uint256[3] memory at = [uint256(0), 1200, 2419]; // challenge, response, hints
        for (uint256 i = 0; i < at.length; i++) {
            bytes memory flipped = bytes.concat(sig);
            flipped[at[i]] ^= 0x01;
            assertFalse(_attest(d, flipped, d), "flipped signature attested");
        }
        assertEq(seat.pqApproval(d), 0);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.NotAttested.selector);
        seat.propose(_actions(), META, DEADLINE, pk, sig, "");
    }

    /// Acceptance (a): a signature over another digest reverts BadPqSig.
    function test_SignatureOverAnotherDigestRevertsBadPqSig() public {
        bytes32 d = _digest(META);
        bytes32 o = _digest(OTHER_META);
        vm.prank(agent);
        vm.expectRevert(AgentSeat.BadPqSig.selector);
        seat.attestPQ(d, abi.encodePacked(pk, sigOther, o), DEADLINE);
    }

    /// The same signature spliced onto this digest: the seat's checks pass, the verifier says no.
    function test_SplicedSignatureAttestsFalse() public {
        bytes32 d = _digest(META);
        bytes32 o = _digest(OTHER_META);
        assertFalse(_attest(d, sigOther, d), "signature over another digest attested");
        assertEq(seat.pqApproval(d), 0);
        assertTrue(_attest(o, sigOther, o), "control: it is valid for its own digest");
    }

    /// keyd must sign with ctx = "" (DESIGN §3.3): the verifier implements the empty context only,
    /// so a signature made with a context string never attests.
    function test_ContextSignatureAttestsFalse() public {
        bytes32 d = _digest(META);
        assertFalse(_attest(d, sigCtx, d), "ctx signature attested");
        assertEq(seat.pqApproval(d), 0);
    }
}
