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

/// @title GuardianRelay — the optimistic veto body and the brake
/// @notice SPP does not gate `reportProposalResult`: any address may call it and reports from
///         non-bodies are silently ignored. So this contract must be the stage's ONLY configured
///         body, must only ever report `Veto`, and must pre-check that the stage is actually
///         active — otherwise a premature veto is swallowed and a late one reverts opaquely.
///         Who may pull the trigger is enforced by the guardian condition, never by SPP.
contract GuardianRelay {
    error NotActive(ISPPMin.ProposalState state);
    error Unauthorized();
    error AlreadyPaused();
    error NotPaused();

    bytes32 public constant VETO_PERMISSION_ID = keccak256("VETO_PERMISSION");
    bytes32 public constant PAUSE_PERMISSION_ID = keccak256("PAUSE_PERMISSION");
    bytes32 public constant UNPAUSE_PERMISSION_ID = keccak256("UNPAUSE_PERMISSION");

    address public immutable agentSpp;
    address public immutable dao;
    uint16 public immutable vetoStageId;
    IPermissionConditionLike public immutable guardianCondition;

    bool public paused;

    event Vetoed(uint256 indexed proposalId, address indexed guardian);
    event Paused(address indexed by);
    event Unpaused(address indexed by);

    constructor(address dao_, address agentSpp_, uint16 vetoStageId_, address guardianCondition_) {
        dao = dao_;
        agentSpp = agentSpp_;
        vetoStageId = vetoStageId_;
        guardianCondition = IPermissionConditionLike(guardianCondition_);
    }

    function _auth(bytes32 permissionId) internal view {
        if (!guardianCondition.isGranted(address(this), msg.sender, permissionId, msg.data)) revert Unauthorized();
    }

    function veto(uint256 proposalId) external {
        _auth(VETO_PERMISSION_ID);
        ISPPMin.ProposalState st = ISPPMin(agentSpp).state(proposalId);
        if (st != ISPPMin.ProposalState.Active) revert NotActive(st);
        ISPPMin(agentSpp).reportProposalResult(proposalId, vetoStageId, ISPPMin.ResultType.Veto, false);
        emit Vetoed(proposalId, msg.sender);
    }

    function pause() external {
        _auth(PAUSE_PERMISSION_ID);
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
