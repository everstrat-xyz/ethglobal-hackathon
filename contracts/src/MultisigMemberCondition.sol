// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev The OSx Multisig *membership* plugin surface we depend on. Only the membership view is
///      used: this condition never approves anything itself.
interface IMultisigLike {
    function isMember(address _account) external view returns (bool);
}

/// @notice The OSx permission-condition surface (four-arg `isGranted`).
interface IPermissionConditionLike {
    function isGranted(address where, address who, bytes32 permissionId, bytes calldata data) external view returns (bool);
}

/// @title MultisigMemberCondition: guardian gate
/// @notice Restricts a permission to the CURRENT members of an OSx Multisig plugin.
///         Membership lives in the plugin, is changed by a DAO batch, and is read on every call:
///         removing a member removes their power in the same block, with no condition redeploy.
///         Fails closed: a reverting or malformed membership read answers "not a member".
/// @dev Deployed by `AgentSeatSetup`; targeted at the DAO's own Multisig plugin instance. The
///      constructor shape-check is a deploy-time smoke test, not an identity proof.
contract MultisigMemberCondition is IPermissionConditionLike {
    error InvalidMultisig(address invalidAddress);

    IMultisigLike public immutable multisig;

    constructor(address _multisig) {
        (bool ok, bytes memory ret) = _multisig.staticcall(abi.encodeCall(IMultisigLike.isMember, (address(0))));
        if (!ok || ret.length != 32) revert InvalidMultisig(_multisig);
        multisig = IMultisigLike(_multisig);
    }

    /// @dev `DAO.grantWithCondition` / `applyMultiTargetPermissions` test for the condition's ERC-165 id;
    ///      without it the install batch fails with `ActionFailed`.
    function supportsInterface(bytes4 _id) external pure returns (bool) {
        return _id == type(IPermissionConditionLike).interfaceId || _id == 0x01ffc9a7;
    }

    function isGranted(address, address _who, bytes32, bytes calldata) external view returns (bool) {
        try multisig.isMember(_who) returns (bool member) {
            return member;
        } catch {
            return false;
        }
    }
}
