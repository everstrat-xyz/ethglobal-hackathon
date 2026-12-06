// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Minimal mirror of `PermissionLib` (OSx). Only the shapes the PluginSetupProcessor
///      decodes are declared; no OSx dependency is vendored into `src/`.
library PermissionLibMin {
    /// @dev The real `PermissionLib.Operation` has exactly these three members and no `None`.
    ///      A leading `None` shifts every value by one, which decodes fine locally but makes a Grant
    ///      execute as a Revoke against the live PSP — and a 4th value fails its decoder outright.
    enum Operation {
        Grant,
        Revoke,
        GrantWithCondition
    }

    address internal constant NO_CONDITION = address(0);

    struct MultiTargetPermission {
        Operation operation;
        address where;
        address who;
        address condition;
        bytes32 permissionId;
    }
}

/// @dev Minimal `IPluginSetup` ABI. PSP calls `prepareInstallation` and `prepareUninstallation`
///      by selector and decodes their returns; inheritance from the OSx base is not required.
interface IPluginSetupMin {
    struct PreparedSetupData {
        address[] helpers;
        PermissionLibMin.MultiTargetPermission[] permissions;
    }

    struct SetupPayload {
        address plugin;
        address[] currentHelpers;
        bytes data;
    }
}

/// @dev `ConditionFactory`: the audited deployment path for the condition library.
interface IConditionFactoryMin {
    struct SelectorTarget {
        address where;
        bytes4[] selectors;
    }

    function deployExecuteSelectorCondition(address dao, SelectorTarget[] calldata entries)
        external
        returns (address);
}

/// @dev The Multisig membership surface `MultisigMemberCondition` shape-checks in its constructor.
interface IMultisigMin {
    function isMember(address account) external view returns (bool);
}

/// @dev OSx permission ids, derived the way OSx derives them.
library OsxIds {
    bytes32 internal constant ROOT = keccak256("ROOT_PERMISSION");
    bytes32 internal constant EXECUTE = keccak256("EXECUTE_PERMISSION");
    bytes32 internal constant CREATE_PROPOSAL = keccak256("CREATE_PROPOSAL_PERMISSION");
    address internal constant ANY = 0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF;
}
