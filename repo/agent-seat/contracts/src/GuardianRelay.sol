// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ISPPMin {
    enum ResultType {
        None,
        Approval,
        Veto
    }
    enum ProposalState {
        Active,
        Canceled,
        Executed,
        Advanceable,
        Expired
    }

    struct Action {
        address to;
        uint256 value;
        bytes data;
    }

    function createProposal(bytes calldata metadata, Action[] calldata actions, uint128 allowFailureMap, uint64 startDate, bytes[][] calldata params) external returns (uint256);
    function reportProposalResult(uint256 proposalId, uint16 stageId, ResultType resultType, bool tryAdvance) external;
    function state(uint256 proposalId) external view returns (ProposalState);
}

/// @dev The Aragon permission-condition surface. In the DAO this address is a deployed
///      `MultisigMemberCondition` (members of the DAO's own Multisig plugin); the relay consults it
///      directly so the auth semantics match OSx (`isGranted(where = this, who = caller,
///      permissionId, msg.data)`) without inheriting DaoAuthorizable, which would need the full
///      OSx dependency.
interface IPermissionConditionLike {
    function isGranted(address where, address who, bytes32 permissionId, bytes calldata data) external view returns (bool);
}

/// @title GuardianRelay: optimistic veto body and pause switch
/// @notice SPP does not gate `reportProposalResult`: any address may call it and reports from
///         non-bodies are silently ignored. This contract must therefore be the stage's ONLY
///         configured body, only ever report `Veto`, and pre-check that the stage is active;
///         otherwise a premature veto is swallowed and a late one reverts opaquely.
///         The guardian condition, not SPP, restricts callers.
contract GuardianRelay {
    error NotActive(ISPPMin.ProposalState state);
    error Unauthorized();
    error AlreadyPaused();
    error NotPaused();

    bytes32 public constant VETO_PERMISSION_ID = keccak256("VETO_PERMISSION");
    bytes32 public constant PAUSE_PERMISSION_ID = keccak256("PAUSE_PERMISSION");
    bytes32 public constant UNPAUSE_PERMISSION_ID = keccak256("UNPAUSE_PERMISSION");
    bytes32 public constant SET_AGENT_PERMISSION_ID = keccak256("SET_AGENT_PERMISSION");

    address public immutable agentSpp;
    address public immutable dao;
    uint16 public immutable vetoStageId;
    IPermissionConditionLike public immutable guardianCondition;

    /// @dev The agent may brake itself without a guardian; rotated by the DAO (§3.6).
    address public agentWallet;

    bool public paused;

    event Vetoed(uint256 indexed proposalId, address indexed guardian);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event AgentWalletSet(address indexed agentWallet);

    constructor(address dao_, address agentSpp_, uint16 vetoStageId_, address guardianCondition_, address agentWallet_) {
        dao = dao_;
        agentSpp = agentSpp_;
        vetoStageId = vetoStageId_;
        guardianCondition = IPermissionConditionLike(guardianCondition_);
        agentWallet = agentWallet_;
    }

    function _auth(bytes32 permissionId) internal view {
        if (!guardianCondition.isGranted(address(this), msg.sender, permissionId, msg.data)) revert Unauthorized();
    }

    function setAgentWallet(address newAgent) external {
        _auth(SET_AGENT_PERMISSION_ID);
        agentWallet = newAgent;
        emit AgentWalletSet(newAgent);
    }

    function veto(uint256 proposalId) external {
        _auth(VETO_PERMISSION_ID);
        // `state` reverts for an unknown id; veto stays valid while the stage is open or the
        // proposal only waits to advance (docs:3508).
        ISPPMin.ProposalState st = ISPPMin(agentSpp).state(proposalId);
        if (st != ISPPMin.ProposalState.Active && st != ISPPMin.ProposalState.Advanceable) revert NotActive(st);
        ISPPMin(agentSpp).reportProposalResult(proposalId, vetoStageId, ISPPMin.ResultType.Veto, false);
        emit Vetoed(proposalId, msg.sender);
    }

    function pause() external {
        if (msg.sender != agentWallet) _auth(PAUSE_PERMISSION_ID);
        if (paused) revert AlreadyPaused();
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external {
        _auth(UNPAUSE_PERMISSION_ID);
        if (!paused) revert NotPaused();
        paused = false;
        emit Unpaused(msg.sender);
    }
}
