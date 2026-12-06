// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AgentSeat} from "../AgentSeat.sol";
import {EnvelopeCondition} from "../EnvelopeCondition.sol";
import {ExecMeter} from "../ExecMeter.sol";
import {GuardianRelay} from "../GuardianRelay.sol";
import {MultisigMemberCondition} from "../MultisigMemberCondition.sol";
import {IPluginSetupMin, PermissionLibMin, IConditionFactoryMin, OsxIds} from "./SetupTypes.sol";

interface ITokenMin {
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// @title AgentSeatSetup
/// @notice Install-time wiring for the agent seat. Deploys the guardian gate, the meter, the audited
///         selector condition (through `ConditionFactory`), the envelope and the seat, and returns the
///         full §2.6 permission matrix: the SPP's wildcard `CREATE_PROPOSAL` is revoked, the plain
///         `EXECUTE` grant is replaced by the conditioned one, every management permission goes to the
///         DAO, VETO/PAUSE go to the guardian gate.
/// @dev Nothing here reads a hard-coded address: everything arrives in the install data (DESIGN §2.8).
///      The returned array is applied by the PSP inside a temporary-ROOT window, which is the only
///      moment the DAO is not the caller of these grants.
contract AgentSeatSetup is IPluginSetupMin {
    error BadLengths();
    error ZeroAddress();
    error ZeroBudget();
    error NoPools();

    /// @dev Demo values (DESIGN §2.5 parameter table). Mainnet values live in the table, not in code.
    uint256 public constant TWAP_WINDOW = 600;
    int24 public constant CALM_TICKS = 50;
    uint8 public constant MAX_ACTIONS = 6;
    uint8 public constant MAX_PROPOSALS_PER_DAY = 5;
    uint16 public constant VETO_STAGE_ID = 0;

    bytes32 constant SET_AGENT_KEYS = keccak256("SET_AGENT_KEYS_PERMISSION");
    bytes32 constant MANAGE_ENVELOPE = keccak256("MANAGE_ENVELOPE_PERMISSION");
    bytes32 constant MANAGE_SELECTORS = keccak256("MANAGE_SELECTORS_PERMISSION");
    bytes32 constant SET_BUDGET = keccak256("SET_BUDGET_PERMISSION");
    bytes32 constant VETO = keccak256("VETO_PERMISSION");
    bytes32 constant PAUSE = keccak256("PAUSE_PERMISSION");
    bytes32 constant SET_AGENT = keccak256("SET_AGENT_PERMISSION");
    bytes32 constant UNPAUSE = keccak256("UNPAUSE_PERMISSION");

    bytes4 constant MINT_SEL = 0x88316456;
    bytes4 constant DECREASE_SEL = 0x0c49ccbe;
    bytes4 constant COLLECT_SEL = 0xfc6f7865;
    bytes4 constant BURN_SEL = 0x42966c68;
    bytes4 constant APPROVE_SEL = 0x095ea7b3;
    bytes4 constant CONSUME_SEL = bytes4(keccak256("consume(uint256,bytes32)"));

    address public immutable conditionFactory;
    address public immutable implementationPrototype;

    struct Budget {
        uint256 maxNotionalWei;
        uint32 maxExecs;
        uint64 minGap;
    }

    struct Params {
        address agentSpp;
        address multisig;
        address identity;
        uint256 agentId;
        bytes32 pqPkHash;
        uint8 pqMode;
        uint16 pqSigLen;
        address verifier;
        address npm;
        address factory;
        address weth;
        address agentWallet;
        address[] pools;
        EnvelopeCondition.PoolRule[] rules;
        Budget budget;
    }

    constructor(address _conditionFactory) {
        if (_conditionFactory == address(0)) revert ZeroAddress();
        conditionFactory = _conditionFactory;
        implementationPrototype = address(
            new AgentSeat(
                address(0), address(0), address(0), address(0), address(0), address(0),
                AgentSeat.PqMode.Logged, 0, MAX_PROPOSALS_PER_DAY, 0, bytes32(0), bytes32(0)
            )
        );
    }

    // ── install data as code ────────────────────────────────────────────────
    function encodeInstallationParameters(Params memory p) external pure returns (bytes memory) {
        return abi.encode(
            p.agentSpp, p.multisig, p.identity, p.agentId, p.pqPkHash, p.pqMode, p.pqSigLen, p.verifier,
            p.npm, p.factory, p.weth, p.agentWallet, p.pools, p.rules, p.budget
        );
    }

    function decodeInstallationParameters(bytes memory data) public pure returns (Params memory p) {
        (
            p.agentSpp, p.multisig, p.identity, p.agentId, p.pqPkHash, p.pqMode, p.pqSigLen, p.verifier,
            p.npm, p.factory, p.weth, p.agentWallet, p.pools, p.rules, p.budget
        ) = abi.decode(
            data,
            (address, address, address, uint256, bytes32, uint8, uint16, address, address, address, address, address,
                address[], EnvelopeCondition.PoolRule[], Budget)
        );
    }

    // ── erc-165 ─────────────────────────────────────────────────────────────
    /// @dev `type(IPluginSetup).interfaceId` of the real v1.4.0 interface
    ///      (`prepareInstallation`, `prepareUpdate`, `prepareUninstallation` XOR). `PluginRepo.addVersion`
    ///      reverts `InvalidPluginSetupInterface` without this. `prepareUpdate` itself is not implemented —
    ///      the demo has no update path — but the id has to be the true one, so it is a constant, not a
    ///      computed mirror of this file's surface.
    bytes4 public constant IP_SETUP_INTERFACE_ID = 0x99718b50;

    /// @dev The interface id is the true v1.4.0 one (`implementation()` included), not a mirror of the
    ///      functions this file implements: `prepareUpdate` is absent on purpose.
    function supportsInterface(bytes4 _interfaceId) external pure returns (bool) {
        return _interfaceId == IP_SETUP_INTERFACE_ID || _interfaceId == 0x01ffc9a7;
    }

    /// @dev Marker for `PluginRepo.addVersion`. The demo seat is deployed per installation and not behind a
    ///      proxy, so there is no shared implementation in the UUPS sense; this prototype exists only to answer
    ///      the interface and is deployed with zeroed immutables.
    function implementation() external view returns (address) {
        return implementationPrototype;
    }

    // ── install ─────────────────────────────────────────────────────────────
    function prepareInstallation(address _dao, bytes memory _data)
        external
        returns (address plugin, PreparedSetupData memory preparedSetupData)
    {
        Params memory p = decodeInstallationParameters(_data);
        if (p.pools.length != p.rules.length) revert BadLengths();
        if (p.pools.length == 0) revert NoPools();
        if (p.budget.maxNotionalWei == 0) revert ZeroBudget();
        if (p.agentSpp == address(0) || p.multisig == address(0) || p.identity == address(0)) revert ZeroAddress();
        if (p.npm == address(0) || p.factory == address(0) || p.weth == address(0)) revert ZeroAddress();

        address[] memory helpers = new address[](5);

        MultisigMemberCondition guardians = new MultisigMemberCondition(p.multisig);
        helpers[0] = address(guardians);

        ExecMeter meter = new ExecMeter(_dao, p.budget.maxNotionalWei, p.budget.maxExecs, p.budget.minGap);
        helpers[1] = address(meter);

        address selectors = _deploySelectors(_dao, p, address(meter));
        helpers[2] = selectors;

        GuardianRelay relay = new GuardianRelay(_dao, p.agentSpp, VETO_STAGE_ID, address(guardians), p.agentWallet);
        helpers[3] = address(relay);

        EnvelopeCondition envelope = new EnvelopeCondition(
            _dao, p.agentSpp, p.npm, p.factory, address(meter), address(relay), selectors, p.weth,
            TWAP_WINDOW, CALM_TICKS, MAX_ACTIONS, p.pools, p.rules
        );
        helpers[4] = address(envelope);

        AgentSeat seat = new AgentSeat(
            _dao, p.agentSpp, p.identity, address(envelope), address(relay), p.verifier,
            AgentSeat.PqMode(p.pqMode), p.pqSigLen, MAX_PROPOSALS_PER_DAY, p.agentId, p.pqPkHash, bytes32(0)
        );
        plugin = address(seat);

        preparedSetupData.helpers = helpers;
        preparedSetupData.permissions =
            _matrix(PermissionLibMin.Operation.Grant, _dao, p.agentSpp, plugin, address(relay),
                address(guardians), selectors, address(meter), address(envelope));
    }

    function _deploySelectors(address _dao, Params memory p, address meter) internal returns (address selectors) {
        // meter.consume, the five NPM calls, then `approve` on WETH and on each pool's other token.
        address[] memory seen = new address[](3 + p.pools.length);
        IConditionFactoryMin.SelectorTarget[] memory entries =
            new IConditionFactoryMin.SelectorTarget[](3 + p.pools.length);
        uint256 n;

        bytes4[] memory one = new bytes4[](1);
        one[0] = CONSUME_SEL;
        entries[n++] = IConditionFactoryMin.SelectorTarget({where: meter, selectors: one});

        bytes4[] memory npmSels = new bytes4[](5);
        npmSels[0] = MINT_SEL;
        npmSels[1] = DECREASE_SEL;
        npmSels[2] = COLLECT_SEL;
        npmSels[3] = BURN_SEL;
        npmSels[4] = APPROVE_SEL;
        entries[n++] = IConditionFactoryMin.SelectorTarget({where: p.npm, selectors: npmSels});

        bytes4[] memory approveSel = new bytes4[](1);
        approveSel[0] = APPROVE_SEL;
        seen[0] = p.weth;
        entries[n++] = IConditionFactoryMin.SelectorTarget({where: p.weth, selectors: approveSel});

        for (uint256 i = 0; i < p.pools.length; i++) {
            address other = ITokenMin(p.pools[i]).token0() == p.weth
                ? ITokenMin(p.pools[i]).token1()
                : ITokenMin(p.pools[i]).token0();
            if (other == p.weth || _seen(seen, n, other)) continue;
            seen[n] = other;
            entries[n++] = IConditionFactoryMin.SelectorTarget({where: other, selectors: approveSel});
        }

        // Trim the unused tail so the factory never receives empty entries.
        if (n != entries.length) {
            IConditionFactoryMin.SelectorTarget[] memory trimmed = new IConditionFactoryMin.SelectorTarget[](n);
            for (uint256 i = 0; i < n; i++) trimmed[i] = entries[i];
            entries = trimmed;
        }

        selectors = IConditionFactoryMin(conditionFactory).deployExecuteSelectorCondition(_dao, entries);
        if (selectors == address(0)) revert ZeroAddress();
    }

    function _seen(address[] memory seen, uint256 n, address who) internal pure returns (bool) {
        for (uint256 i = 0; i < n; i++) {
            if (seen[i] == who) return true;
        }
        return false;
    }

    // ── uninstall ───────────────────────────────────────────────────────────
    function prepareUninstallation(address _dao, SetupPayload calldata _payload)
        external
        view
        returns (PermissionLibMin.MultiTargetPermission[] memory)
    {
        address[] memory h = _payload.currentHelpers;
        return _matrix(
            PermissionLibMin.Operation.Revoke, _dao, _sppIn(h), _payload.plugin, h[3], h[0], h[2], h[1], h[4]
        );
    }

    /// @dev The SPP is not a helper; it is read back from the relay that was wired to it.
    function _sppIn(address[] memory h) internal view returns (address) {
        return GuardianRelay(h[3]).agentSpp();
    }

    // ── the matrix ──────────────────────────────────────────────────────────
    /// @dev DESIGN §2.6 rows 1–12, in order. Only rows 4, 9 and 10 carry a condition; on revoke the
    ///      condition is irrelevant and left at `NO_CONDITION`.
    function _matrix(
        PermissionLibMin.Operation op,
        address dao,
        address spp,
        address seat,
        address relay,
        address guardians,
        address selectors,
        address meter,
        address envelope
    ) internal pure returns (PermissionLibMin.MultiTargetPermission[] memory perms) {
        bool granting = op == PermissionLibMin.Operation.Grant;
        PermissionLibMin.Operation condOp = granting ? PermissionLibMin.Operation.GrantWithCondition : op;
        address cond = granting ? envelope : PermissionLibMin.NO_CONDITION;

        perms = new PermissionLibMin.MultiTargetPermission[](12);
        perms[0] = _row(PermissionLibMin.Operation.Revoke, spp, OsxIds.ANY, address(0), OsxIds.CREATE_PROPOSAL); // 1 revoke wildcard propose
        perms[1] = _row(op, spp, seat, address(0), OsxIds.CREATE_PROPOSAL); // 2 seat may propose
        perms[2] = _row(PermissionLibMin.Operation.Revoke, dao, spp, address(0), OsxIds.EXECUTE); // 3 drop the plain EXECUTE grant
        perms[3] = _row(condOp, dao, spp, cond, OsxIds.EXECUTE); // 4 regrant it conditioned
        perms[4] = _row(op, seat, dao, address(0), SET_AGENT_KEYS); // 5
        perms[5] = _row(op, envelope, dao, address(0), MANAGE_ENVELOPE); // 6
        perms[6] = _row(op, selectors, dao, address(0), MANAGE_SELECTORS); // 7
        perms[7] = _row(op, meter, dao, address(0), SET_BUDGET); // 8
        perms[8] = _row(condOp, relay, OsxIds.ANY, granting ? guardians : PermissionLibMin.NO_CONDITION, VETO); // 9
        perms[9] = _row(condOp, relay, OsxIds.ANY, granting ? guardians : PermissionLibMin.NO_CONDITION, PAUSE); // 10
        perms[10] = _row(op, relay, dao, address(0), SET_AGENT); // 11
        perms[11] = _row(op, relay, dao, address(0), UNPAUSE); // 12
    }

    function _row(PermissionLibMin.Operation op, address where, address who, address condition, bytes32 id)
        internal
        pure
        returns (PermissionLibMin.MultiTargetPermission memory)
    {
        return PermissionLibMin.MultiTargetPermission({operation: op, where: where, who: who, condition: condition, permissionId: id});
    }
}
