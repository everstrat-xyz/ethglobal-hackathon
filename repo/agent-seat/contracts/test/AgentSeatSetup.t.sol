// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentSeatSetup} from "../src/setup/AgentSeatSetup.sol";
import {AgentSeat} from "../src/AgentSeat.sol";
import {EnvelopeCondition} from "../src/EnvelopeCondition.sol";
import {ExecMeter} from "../src/ExecMeter.sol";
import {GuardianRelay} from "../src/GuardianRelay.sol";
import {MultisigMemberCondition} from "../src/MultisigMemberCondition.sol";
import {IPluginSetupMin, PermissionLibMin, IConditionFactoryMin, OsxIds} from "../src/setup/SetupTypes.sol";

contract MockMultisig {
    mapping(address => bool) internal members;

    constructor(address[] memory who) {
        for (uint256 i = 0; i < who.length; i++) members[who[i]] = true;
    }

    // Explicit function, not the mapping getter: the condition shape-checks the return length.
    function isMember(address a) external view returns (bool) {
        return members[a];
    }
}

contract MockConditionFactory {
    struct Entry {
        address where;
        bytes4[] selectors;
    }

    Entry[] public calls;
    address public constant RESULT = address(0xC0DE);

    function deployExecuteSelectorCondition(address, IConditionFactoryMin.SelectorTarget[] calldata entries)
        external
        returns (address)
    {
        for (uint256 i = 0; i < entries.length; i++) {
            calls.push();
            entries[i];
            calls[calls.length - 1].where = entries[i].where;
            for (uint256 j = 0; j < entries[i].selectors.length; j++) {
                calls[calls.length - 1].selectors.push(entries[i].selectors[j]);
            }
        }
        return RESULT;
    }

    function count() external view returns (uint256) {
        return calls.length;
    }

    function selectorAt(uint256 i, uint256 j) external view returns (bytes4) {
        return calls[i].selectors[j];
    }

    function whereAt(uint256 i) external view returns (address) {
        return calls[i].where;
    }

    function countAt(uint256 i) external view returns (uint256) {
        return calls[i].selectors.length;
    }
}

contract MockPool {
    address public token0;
    address public token1;

    constructor(address t0, address t1) {
        token0 = t0;
        token1 = t1;
    }
}

contract AgentSeatSetupTest is Test {
    address constant DAO = address(0xD40);
    address constant SPP = address(0x5FF);
    address constant IDENTITY = address(0x1D);
    address constant NPM = address(0x0A0);
    address constant FACTORY = address(0xFAC);
    address constant WETH = address(0x3E7);
    address constant USDC = address(0x05DC);
    address constant AGENT = address(0xAE6E7);
    address constant VERIFIER = address(0x7E71F1);

    MockMultisig multisig;
    MockConditionFactory cf;
    MockPool pool;
    AgentSeatSetup setup;

    function setUp() public {
        address[] memory guardians = new address[](3);
        guardians[0] = address(0xA1);
        guardians[1] = address(0xA2);
        guardians[2] = address(0xA3);
        multisig = new MockMultisig(guardians);
        cf = new MockConditionFactory();
        pool = new MockPool(USDC, WETH); // USDC as token0 exercises the "other token is token0" branch
        setup = new AgentSeatSetup(address(cf));
        vm.etch(SPP, hex"00");
    }

    function _params() internal view returns (AgentSeatSetup.Params memory p) {
        address[] memory pools = new address[](1);
        pools[0] = address(pool);

        EnvelopeCondition.PoolRule[] memory rules = new EnvelopeCondition.PoolRule[](1);
        rules[0] = EnvelopeCondition.PoolRule({
            allowed: true, minWidth: 200, maxWidth: 4000, maxCenterDev: 600, maxAmountWeth: 1e17
        });

        p = AgentSeatSetup.Params({
            agentSpp: SPP,
            multisig: address(multisig),
            identity: IDENTITY,
            agentId: 1,
            pqPkHash: keccak256("pk"),
            pqMode: uint8(AgentSeat.PqMode.Enforced),
            pqSigLen: 2420,
            verifier: VERIFIER,
            npm: NPM,
            factory: FACTORY,
            weth: WETH,
            agentWallet: AGENT,
            pools: pools,
            rules: rules,
            budget: AgentSeatSetup.Budget({maxNotionalWei: 1e17, maxExecs: 3, minGap: 600})
        });
    }

    function _install() internal returns (address plugin, IPluginSetupMin.PreparedSetupData memory prep) {
        bytes memory data = setup.encodeInstallationParameters(_params());
        (plugin, prep) = setup.prepareInstallation(DAO, data);
    }

    // ── wiring ──────────────────────────────────────────────────────────────
    function test_DeploysWiredComponents() public {
        (address plugin, IPluginSetupMin.PreparedSetupData memory prep) = _install();

        assertTrue(plugin != address(0), "no plugin");
        assertEq(prep.helpers.length, 5, "helper count");

        MultisigMemberCondition guardians = MultisigMemberCondition(prep.helpers[0]);
        ExecMeter meter = ExecMeter(payable(prep.helpers[1]));
        address selectors = prep.helpers[2];
        GuardianRelay relay = GuardianRelay(prep.helpers[3]);
        EnvelopeCondition envelope = EnvelopeCondition(prep.helpers[4]);

        for (uint256 i = 0; i < prep.helpers.length; i++) assertTrue(prep.helpers[i] != address(0), "zero helper");

        assertEq(address(guardians.multisig()), address(multisig));
        assertEq(meter.dao(), DAO);
        assertEq(meter.maxNotionalWei(), 1e17);
        assertEq(meter.maxExecs(), 3);
        assertEq(meter.minGap(), 600);
        assertEq(selectors, cf.RESULT());
        assertEq(relay.dao(), DAO);
        assertEq(relay.agentSpp(), SPP);
        assertEq(relay.vetoStageId(), 0);
        assertEq(address(relay.guardianCondition()), address(guardians));
        assertEq(relay.agentWallet(), AGENT);
        assertEq(envelope.dao(), DAO);
        assertEq(envelope.agentSpp(), SPP);
        assertEq(address(envelope.meter()), address(meter));
        assertEq(envelope.guard(), address(relay));
        assertEq(envelope.selectors(), selectors);
        assertEq(envelope.weth(), WETH);

        AgentSeat seat = AgentSeat(plugin);
        assertEq(seat.dao(), DAO);
        assertEq(seat.spp(), SPP);
        assertEq(address(seat.envelope()), address(envelope));
        assertEq(seat.guard(), address(relay));
        assertEq(seat.verifier(), VERIFIER);
        assertEq(uint8(seat.pqMode()), uint8(AgentSeat.PqMode.Enforced));
        assertEq(seat.pqSigLen(), 2420);
        assertEq(seat.maxProposalsPerDay(), 5);
        assertEq(seat.agentId(), 1);
        assertEq(seat.pqPkHash(), keccak256("pk"));
    }

    function test_RulesInstalledAtConstruction() public {
        (, IPluginSetupMin.PreparedSetupData memory prep) = _install();
        EnvelopeCondition envelope = EnvelopeCondition(prep.helpers[4]);
        (bool allowed, int24 minWidth, int24 maxWidth, int24 maxCenterDev, uint128 maxWeth) =
            envelope.rules(address(pool));
        assertTrue(allowed);
        assertEq(minWidth, 200);
        assertEq(maxWidth, 4000);
        assertEq(maxCenterDev, 600);
        assertEq(maxWeth, 1e17);
    }

    function test_SelectorAllowlistIsExact() public {
        (, IPluginSetupMin.PreparedSetupData memory prep) = _install();
        assertEq(cf.count(), 4, "meter + npm + weth + stable");
        assertEq(cf.whereAt(0), prep.helpers[1]);
        assertEq(cf.whereAt(1), NPM);
        assertEq(cf.whereAt(2), WETH);
        assertEq(cf.whereAt(3), USDC);

        assertEq(cf.selectorAt(0, 0), bytes4(keccak256("consume(uint256,bytes32)")));
        assertEq(cf.countAt(0), 1);
        assertEq(cf.countAt(1), 5);
        assertEq(cf.selectorAt(1, 0), bytes4(0x88316456)); // mint
        assertEq(cf.selectorAt(1, 1), bytes4(0x0c49ccbe)); // decreaseLiquidity
        assertEq(cf.selectorAt(1, 2), bytes4(0xfc6f7865)); // collect
        assertEq(cf.selectorAt(1, 3), bytes4(0x42966c68)); // burn
        assertEq(cf.selectorAt(1, 4), bytes4(0x095ea7b3)); // approve
        assertEq(cf.selectorAt(2, 0), bytes4(0x095ea7b3));
        assertEq(cf.selectorAt(3, 0), bytes4(0x095ea7b3));
    }

    // ── the matrix, row by row ──────────────────────────────────────────────
    function test_MatrixIsRowsOneToTwelve() public {
        (address plugin, IPluginSetupMin.PreparedSetupData memory prep) = _install();
        PermissionLibMin.MultiTargetPermission[] memory p = prep.permissions;
        address guardians = prep.helpers[0];
        address meter = prep.helpers[1];
        address selectors = prep.helpers[2];
        address relay = prep.helpers[3];
        address envelope = prep.helpers[4];

        assertEq(p.length, 12, "row count");

        // 1 revoke the wildcard propose the SPP install granted
        assertEq(uint8(p[0].operation), uint8(PermissionLibMin.Operation.Revoke));
        assertEq(p[0].where, SPP);
        assertEq(p[0].who, OsxIds.ANY);
        assertEq(p[0].condition, address(0));
        assertEq(p[0].permissionId, keccak256("CREATE_PROPOSAL_PERMISSION"));
        // 2 seat alone may propose
        assertEq(uint8(p[1].operation), uint8(PermissionLibMin.Operation.Grant));
        assertEq(p[1].where, SPP);
        assertEq(p[1].who, plugin);
        assertEq(p[1].permissionId, keccak256("CREATE_PROPOSAL_PERMISSION"));
        // 3 the plain EXECUTE the SPP install granted is revoked
        assertEq(uint8(p[2].operation), uint8(PermissionLibMin.Operation.Revoke));
        assertEq(p[2].where, DAO);
        assertEq(p[2].who, SPP);
        assertEq(p[2].permissionId, AgentSeat(plugin).EXECUTE_PERMISSION_ID());
        // 4 regranted through the envelope
        assertEq(uint8(p[3].operation), uint8(PermissionLibMin.Operation.GrantWithCondition));
        assertEq(p[3].where, DAO);
        assertEq(p[3].who, SPP);
        assertEq(p[3].condition, envelope);
        assertEq(p[3].permissionId, AgentSeat(plugin).EXECUTE_PERMISSION_ID());
        // 5 keys only through the seat
        assertEq(p[4].operation == PermissionLibMin.Operation.Grant, true);
        assertEq(p[4].where, plugin);
        assertEq(p[4].who, DAO);
        assertEq(p[4].permissionId, AgentSeat(plugin).SET_AGENT_KEYS_PERMISSION_ID());
        // 6 envelope management
        assertEq(p[5].where, envelope);
        assertEq(p[5].who, DAO);
        assertEq(p[5].permissionId, EnvelopeCondition(envelope).MANAGE_ENVELOPE_PERMISSION_ID());
        // 7 selector management
        assertEq(p[6].where, selectors);
        assertEq(p[6].who, DAO);
        assertEq(p[6].permissionId, keccak256("MANAGE_SELECTORS_PERMISSION"));
        // 8 budget
        assertEq(p[7].where, meter);
        assertEq(p[7].who, DAO);
        assertEq(p[7].permissionId, ExecMeter(meter).SET_BUDGET_PERMISSION_ID());
        // 9 veto and 10 pause: ANY_ADDR, guardian-conditioned
        assertEq(uint8(p[8].operation), uint8(PermissionLibMin.Operation.GrantWithCondition));
        assertEq(p[8].where, relay);
        assertEq(p[8].who, OsxIds.ANY);
        assertEq(p[8].condition, guardians);
        assertEq(p[8].permissionId, GuardianRelay(relay).VETO_PERMISSION_ID());
        assertEq(uint8(p[9].operation), uint8(PermissionLibMin.Operation.GrantWithCondition));
        assertEq(p[9].where, relay);
        assertEq(p[9].who, OsxIds.ANY);
        assertEq(p[9].condition, guardians);
        assertEq(p[9].permissionId, GuardianRelay(relay).PAUSE_PERMISSION_ID());
        // 11 agent self-pause rotation and 12 unpause
        assertEq(p[10].where, relay);
        assertEq(p[10].who, DAO);
        assertEq(p[10].permissionId, GuardianRelay(relay).SET_AGENT_PERMISSION_ID());
        assertEq(p[11].where, relay);
        assertEq(p[11].who, DAO);
        assertEq(p[11].permissionId, GuardianRelay(relay).UNPAUSE_PERMISSION_ID());

        // nothing plain-granted where a condition belongs
        for (uint256 i = 0; i < p.length; i++) {
            if (p[i].condition == address(0)) assertTrue(p[i].operation != PermissionLibMin.Operation.GrantWithCondition);
            else assertEq(uint8(p[i].operation), uint8(PermissionLibMin.Operation.GrantWithCondition));
        }
    }

    function test_UninstallMirrorsTheMatrix() public {
        (address plugin, IPluginSetupMin.PreparedSetupData memory prep) = _install();
        address[] memory helpers = prep.helpers;

        PermissionLibMin.MultiTargetPermission[] memory rev = setup.prepareUninstallation(
            DAO, IPluginSetupMin.SetupPayload({plugin: plugin, currentHelpers: helpers, data: ""})
        );

        assertEq(rev.length, 12);
        for (uint256 i = 0; i < rev.length; i++) {
            assertEq(uint8(rev[i].operation), uint8(PermissionLibMin.Operation.Revoke), "not a revoke");
            assertEq(rev[i].condition, address(0), "condition on revoke");
            assertEq(rev[i].where, prep.permissions[i].where);
            assertEq(rev[i].who, prep.permissions[i].who);
            assertEq(rev[i].permissionId, prep.permissions[i].permissionId);
        }
        assertEq(rev[1].who, plugin);
        assertEq(rev[3].where, DAO);
    }

    // ── refusals ────────────────────────────────────────────────────────────
    function test_RevertsOnRuleLengthMismatch() public {
        AgentSeatSetup.Params memory p = _params();
        p.rules = new EnvelopeCondition.PoolRule[](2);
        p.rules[0] = EnvelopeCondition.PoolRule(true, 200, 4000, 600, 1e17);
        p.rules[1] = p.rules[0];
        bytes memory data = setup.encodeInstallationParameters(p);
        vm.expectRevert(AgentSeatSetup.BadLengths.selector);
        setup.prepareInstallation(DAO, data);
    }

    function test_RevertsOnNoPools() public {
        AgentSeatSetup.Params memory p = _params();
        p.pools = new address[](0);
        p.rules = new EnvelopeCondition.PoolRule[](0);
        bytes memory data = setup.encodeInstallationParameters(p);
        vm.expectRevert(AgentSeatSetup.NoPools.selector);
        setup.prepareInstallation(DAO, data);
    }

    function test_RevertsOnZeroBudget() public {
        AgentSeatSetup.Params memory p = _params();
        p.budget.maxNotionalWei = 0;
        bytes memory data = setup.encodeInstallationParameters(p);
        vm.expectRevert(AgentSeatSetup.ZeroBudget.selector);
        setup.prepareInstallation(DAO, data);
    }

    function test_RevertsOnZeroCoreAddress() public {
        AgentSeatSetup.Params memory p = _params();
        p.npm = address(0);
        bytes memory data = setup.encodeInstallationParameters(p);
        vm.expectRevert(AgentSeatSetup.ZeroAddress.selector);
        setup.prepareInstallation(DAO, data);
    }

    function test_EncodingRoundTrips() public {
        AgentSeatSetup.Params memory p = _params();
        AgentSeatSetup.Params memory back = setup.decodeInstallationParameters(setup.encodeInstallationParameters(p));
        assertEq(back.agentSpp, p.agentSpp);
        assertEq(back.multisig, p.multisig);
        assertEq(back.pqSigLen, p.pqSigLen);
        assertEq(back.pools.length, 1);
        assertEq(back.pools[0], p.pools[0]);
        assertEq(back.budget.maxNotionalWei, p.budget.maxNotionalWei);
        assertEq(back.rules[0].maxWidth, p.rules[0].maxWidth);
    }

    /// @dev Pinned against the deployed `PermissionLib` (osx-commons 1.4.0): Grant 0, Revoke 1,
    ///      GrantWithCondition 2. They are encoded as uint8 inside the PSP's struct, so a shifted
    ///      enum silently inverts every permission and an out-of-range one reverts the decoder.
    function test_OperationValuesMatchOsx() public {
        assertEq(uint8(PermissionLibMin.Operation.Grant), 0);
        assertEq(uint8(PermissionLibMin.Operation.Revoke), 1);
        assertEq(uint8(PermissionLibMin.Operation.GrantWithCondition), 2);
    }
}
