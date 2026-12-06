// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISPPMin} from "./GuardianRelay.sol";

interface IIdentity8004 {
    function ownerOf(uint256 agentId) external view returns (address);
    function getAgentWallet(uint256 agentId) external view returns (address);
}

interface IEnvelope {
    function isGranted(address where, address who, bytes32 permissionId, bytes calldata data) external view returns (bool);
}

interface IGuard {
    function paused() external view returns (bool);
}

interface IPqVerifier {
    /// EIP-8355 shape: calldata = pk (1312) ‖ σ (2420) ‖ M, returns word 1 iff valid.
    /// Called with RAW calldata, not an ABI-wrapped `verify(bytes)` call.
    function verify(bytes calldata pkSigMsg) external view returns (uint256);
}

interface IExecutorLike {
    function execute(bytes32 callId, ISPPMin.Action[] calldata actions, uint256 allowFailureMap) external;
}

/// @title AgentSeat: proposal entry point for the agent pipeline
/// @notice The only address allowed to create proposals on the agent pipeline. `propose` requires
///         that the DAO owns the ERC-8004 identity, the caller is the *current* agentWallet
///         (ECDSA) and, in Enforced mode, a fresh ML-DSA-44 approval exists for the digest (PQ).
///         It cannot change its own limits, keys or name.
contract AgentSeat {
    enum PqMode {
        Enforced,
        Attested,
        Logged
    }

    error Paused();
    error Expired();
    error NotDaoAgent();
    error NotAgentWallet();
    error WrongPqKey();
    error BadPqSigLen();
    error BadPqSig();
    error WrongMode();
    error StaleEpoch();
    error EnvelopeViolation();
    error NotAttested();
    error RateLimited();
    error MissingAttestation();

    bytes32 public constant EXECUTE_PERMISSION_ID = keccak256("EXECUTE_PERMISSION");
    bytes32 public constant SET_AGENT_KEYS_PERMISSION_ID = keccak256("SET_AGENT_KEYS_PERMISSION");
    uint64 public constant APPROVAL_TTL = 10 minutes;
    uint256 public constant PK_LEN = 1312;
    uint256 public constant SIG_LEN = 2420;
    uint256 public constant MSG_OFF = PK_LEN + SIG_LEN;

    bytes32 public constant TYPEHASH = keccak256(
        "AgentProposal(uint256 chainId,address seat,address spp,uint256 agentId,uint64 keyEpoch,uint256 nonce,bytes32 actionsHash,bytes32 metadataHash,uint64 deadline)"
    );

    address public immutable dao;
    address public immutable spp;
    address public immutable identity;
    address public immutable envelope;
    address public immutable guard;
    address public immutable verifier;

    PqMode public immutable pqMode;
    uint16 public immutable pqSigLen;
    uint8 public immutable maxProposalsPerDay;

    uint256 public agentId;
    bytes32 public pqPkHash;
    uint64 public keyEpoch;
    uint256 public nonce;
    bytes32 public ensNode;

    uint64 public dayStart;
    uint8 public proposedToday;

    mapping(bytes32 digest => uint64 expiry) public pqApproval;
    mapping(address wallet => uint256) public proposalsBy;

    event AgentProposed(uint256 indexed proposalId, uint256 indexed agentId, uint64 keyEpoch, uint256 nonce, bytes32 digest, bytes32 ensNode);
    event PQAttested(address indexed wallet, bytes32 indexed digest, bytes32 sigHash);
    event PQConsumed(address indexed wallet, bytes32 indexed digest);
    event PQCommitted(uint256 indexed proposalId, PqMode mode, bytes32 sigHash, bytes32 pkHash, bytes verifiedOn);
    event KeysSet(uint256 indexed agentId, bytes32 pqPkHash, uint64 epoch);
    event EnsNodeSet(bytes32 node);

    modifier onlyDao() {
        require(msg.sender == dao, "only DAO");
        _;
    }

    constructor(
        address dao_, address spp_, address identity_, address envelope_, address guard_,
        address verifier_, PqMode pqMode_, uint16 pqSigLen_, uint8 maxProposalsPerDay_, uint256 agentId_,
        bytes32 pqPkHash_, bytes32 ensNode_
    ) {
        dao = dao_; spp = spp_; identity = identity_; envelope = envelope_; guard = guard_;
        verifier = verifier_; pqMode = pqMode_; pqSigLen = pqSigLen_;
        maxProposalsPerDay = maxProposalsPerDay_; agentId = agentId_; pqPkHash = pqPkHash_; ensNode = ensNode_;
    }

    // ── DAO ─────────────────────────────────────────────────────────────────
    function setAgentKeys(uint256 agentId_, bytes32 pqPkHash_, uint64 epoch_) external onlyDao {
        if (pqPkHash_ != 0 && epoch_ <= keyEpoch) revert StaleEpoch();
        agentId = agentId_;
        pqPkHash = pqPkHash_;
        keyEpoch = epoch_;
        emit KeysSet(agentId_, pqPkHash_, epoch_);
    }

    function setEnsNode(bytes32 node_) external onlyDao {
        ensNode = node_;
        emit EnsNodeSet(node_);
    }

    // ── writer ──────────────────────────────────────────────────────────────
    /// @notice (a) tx 1 of 2. Verify with the proved verifier, then approve this digest for 10 minutes.
    function attestPQ(bytes32 digest, bytes calldata pkSigMsg, uint64 deadline) external returns (bool ok) {
        if (IGuard(guard).paused()) revert Paused();
        if (block.timestamp > deadline) revert Expired();
        if (pqMode != PqMode.Enforced) revert WrongMode();
        if (IIdentity8004(identity).getAgentWallet(agentId) != msg.sender) revert NotAgentWallet();
        bytes memory pk = pkSigMsg[0:1312];
        if (pqPkHash == 0 || keccak256(pk) != pqPkHash) revert WrongPqKey();
        // The verifier signs M; the approval is keyed by digest, so M must be that digest or one
        // signature could approve any actions. keyd signs the 32-byte digest as M.
        if (pkSigMsg.length != MSG_OFF + 32) revert BadPqSig();
        if (bytes32(pkSigMsg[MSG_OFF:]) != digest) revert BadPqSig();

        (bool success, bytes memory ret) = verifier.call(pkSigMsg);
        ok = success && ret.length >= 32 && abi.decode(ret, (uint256)) == 1;
        if (ok) {
            pqApproval[digest] = uint64(block.timestamp) + APPROVAL_TTL;
            emit PQAttested(msg.sender, digest, keccak256(pkSigMsg));
        }
    }

    function propose(
        ISPPMin.Action[] calldata actions,
        bytes calldata metadata,
        uint64 deadline,
        bytes calldata pqPk,
        bytes calldata pqSig,
        bytes calldata verifiedOn
    ) external returns (uint256 id) {
        if (IGuard(guard).paused()) revert Paused();
        if (block.timestamp > deadline) revert Expired();
        if (IIdentity8004(identity).ownerOf(agentId) != dao) revert NotDaoAgent();
        if (IIdentity8004(identity).getAgentWallet(agentId) != msg.sender) revert NotAgentWallet();
        if (pqPkHash == 0 || keccak256(pqPk) != pqPkHash) revert WrongPqKey();
        if (pqSig.length != pqSigLen) revert BadPqSigLen();
        _rateLimit();

        bytes32 digest = keccak256(
            abi.encode(
                TYPEHASH, block.chainid, address(this), spp, agentId, keyEpoch, nonce,
                keccak256(abi.encode(actions)), keccak256(metadata), deadline
            )
        );

        if (pqMode == PqMode.Enforced && !_consumeApproval(msg.sender, digest)) revert NotAttested();
        if (pqMode == PqMode.Attested && verifiedOn.length == 0) revert MissingAttestation();

        uint256 n = nonce++;
        if (!_envelopeOk(actions)) revert EnvelopeViolation();
        id = ISPPMin(spp).createProposal(metadata, actions, 0, 0, new bytes[][](0));
        emit AgentProposed(id, agentId, keyEpoch, n, digest, ensNode);
        emit PQCommitted(id, pqMode, keccak256(pqSig), pqPkHash, verifiedOn);
    }

    function _consumeApproval(address wallet, bytes32 digest) internal returns (bool) {
        uint64 exp = pqApproval[digest];
        if (exp == 0 || block.timestamp > exp) return false;
        delete pqApproval[digest];
        emit PQConsumed(wallet, digest);
        return true;
    }

    function _envelopeOk(ISPPMin.Action[] calldata actions) internal view returns (bool) {
        return IEnvelope(envelope).isGranted(
            dao, spp, EXECUTE_PERMISSION_ID,
            abi.encodeCall(IExecutorLike.execute, (bytes32(0), actions, 0))
        );
    }

    function _rateLimit() internal {
        if (block.timestamp >= dayStart + 1 days) {
            dayStart = uint64(block.timestamp);
            proposedToday = 0;
        }
        if (++proposedToday > maxProposalsPerDay) revert RateLimited();
    }



    function isMember(address a) external view returns (bool) {
        return agentId != 0 && pqPkHash != 0 && IIdentity8004(identity).getAgentWallet(agentId) == a;
    }
}
