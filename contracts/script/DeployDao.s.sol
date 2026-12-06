// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RuntimeDeployer} from "../src/pq/RuntimeDeployer.sol";
import {Script, console2} from "forge-std/Script.sol";
import {AgentSeatSetup} from "../src/setup/AgentSeatSetup.sol";
import {EnvelopeCondition} from "../src/EnvelopeCondition.sol";
import {PermissionLibMin, OsxIds} from "../src/setup/SetupTypes.sol";

struct Action {
    address to;
    uint256 value;
    bytes data;
}

struct Tag {
    uint8 release;
    uint16 build;
}

struct PluginSetupRef {
    Tag versionTag;
    address pluginSetupRepo;
}

struct PreparedSetupData {
    address[] helpers;
    PermissionLibMin.MultiTargetPermission[] permissions;
}

struct PrepareParams {
    PluginSetupRef pluginSetupRef;
    bytes data;
}

struct ApplyInstallParams {
    PluginSetupRef pluginSetupRef;
    address plugin;
    PermissionLibMin.MultiTargetPermission[] permissions;
    bytes32 helpersHash;
}

struct SetupPayload {
    address plugin;
    address[] currentHelpers;
    bytes data;
}

struct PrepareUninstallParams {
    PluginSetupRef pluginSetupRef;
    SetupPayload payload;
}

struct ApplyUninstallParams {
    // `plugin` comes first — the PSP's `ApplyUninstallationParams` has this order and the selector
    // changes with it (a wrong order calls a non-existent function and reverts at ~192 gas).
    address plugin;
    PluginSetupRef pluginSetupRef;
    PermissionLibMin.MultiTargetPermission[] permissions;
}

interface IDaoFactoryMin {
    struct DAOSettings {
        address trustedForwarder;
        string daoURI;
        string subdomain;
        bytes metadata;
    }

    struct PluginSettings {
        PluginSetupRef pluginSetupRef;
        bytes data;
    }

    /// @dev Mirrors `IPluginSetup.PreparedSetupData`. The v1.4.0 factory returns this nested, not a flat
    ///      `helpers` array — a flat struct decodes into garbage and reverts right after `createDao`.
    struct PreparedSetupDataMin {
        address[] helpers;
        PermissionLibMin.MultiTargetPermission[] permissions;
    }

    struct InstalledPlugin {
        address plugin;
        PreparedSetupDataMin preparedSetupData;
    }

    function createDao(DAOSettings calldata s, PluginSettings[] calldata p)
        external
        returns (address dao, InstalledPlugin[] memory installed);
}

interface IDaoMin {
    function grant(address where, address who, bytes32 id) external;
    function revoke(address where, address who, bytes32 id) external;
    function grantWithCondition(address where, address who, bytes32 id, address condition) external;
    function execute(bytes32 callId, Action[] calldata actions, uint256 allowFailureMap) external;
}

interface IPspMin {
    function prepareInstallation(address dao, PrepareParams calldata p)
        external
        returns (address plugin, PreparedSetupData memory prepared);

    function applyInstallation(address dao, ApplyInstallParams calldata p) external;
    function prepareUninstallation(address dao, PrepareUninstallParams calldata p)
        external
        returns (PermissionLibMin.MultiTargetPermission[] memory);
    function applyUninstallation(address dao, ApplyUninstallParams calldata p) external;
}

interface IAdminMin {
    function executeProposal(bytes calldata metadata, Action[] calldata actions, uint256 allowFailureMap)
        external
        returns (uint256);
}

interface IRepoFactoryMin {
    function createPluginRepoWithFirstVersion(
        string calldata subdomain,
        address pluginSetup,
        address maintainer,
        bytes calldata releaseMetadata,
        bytes calldata buildMetadata
    ) external returns (address repo);
}

interface ISppMin {
    struct Body {
        address addr;
        bool isManual;
        bool tryAdvance;
        uint8 resultType; // 1 Approval, 2 Veto
    }

    struct Stage {
        Body[] bodies;
        uint64 maxAdvance;
        uint64 minAdvance;
        uint64 voteDuration;
        uint16 approvalThreshold;
        uint16 vetoThreshold;
        bool cancelable;
        bool editable;
    }

    struct Rule {
        uint8 id;
        uint8 op;
        uint240 value;
        bytes32 permissionId;
    }

    struct TargetConfig {
        address target;
        uint8 operation; // 0 Call
    }

        function updateStages(Stage[] calldata stages) external;
}

/// @dev `Multisig.MultisigSettings` is a static struct; passing `abi.encode(true, 2)` as `bytes`
///      shifts the following offsets and the setup's decode reverts.
struct MultisigSettings {
    bool onlyListed;
    uint16 minApprovals;
}

/// @title DeployDao
/// @notice Bootstraps the Sepolia demo DAO as DESIGN §2.7 describes: create with the disposable Admin
///         plugin, publish the AgentSeatSetup build, prepare and apply the four installs in one Admin
///         batch, wire the stages and the propose gate, then uninstall Admin in a second batch.
/// @dev Addresses come from `cli/config/sepolia.json`; `pq-branch.json` decides the PQ branch. Run on a
///      fork first (`forge script ... DeployDao`), then with `--broadcast`.
contract DeployDao is Script {
    bytes32 constant MANAGE_MEMBERSHIP = keccak256("MANAGE_MEMBERSHIP_PERMISSION");

    string cfg;
    string pq;

    address deployer;
    address dao;
    address psp;
    address adminPlugin;
    address[] adminHelpers;
    address multisigPlugin;
    address humanSpp;
    address agentSpp;
    address seat;
    address verifier;
    PluginSetupRef sppRef;
    PluginSetupRef multisigRef;
    PluginSetupRef adminRef;
    PluginSetupRef seatRef;

    error BranchUnsupported(string branch);

    function run() external {
        cfg = vm.readFile("../cli/config/sepolia.json");
        pq = vm.readFile("../docs/evidence/pq-branch.json");
        if (!_eq(vm.parseJsonString(pq, ".branch"), "a")) revert BranchUnsupported(vm.parseJsonString(pq, ".branch"));

        deployer = vm.envAddress("SEPOLIA_DEPLOYER");
        psp = _addr("osx.pluginSetupProcessor");
        adminRef = _ref("plugins.admin");
        sppRef = _ref("plugins.spp");
        multisigRef = _ref("plugins.multisig");

        address[] memory guardians = _guardians();

        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));

        _createDaoWithAdmin();
        console2.log("dao created", dao);

        seatRef = _publishSetup();
        console2.log("setup published", seatRef.pluginSetupRepo);
        verifier = _deployVerifier();

        // The multisig address is part of the human stage, so it is prepared first.
        PreparedSetupData memory guardianPlugin = _prepareMultisig(guardians);
        PreparedSetupData memory human = _prepareHuman();
        console2.log("prepared ms/human");
        PreparedSetupData memory agent = _prepareAgentSpp();
        PreparedSetupData memory seatInstall = _prepareSeat();
        console2.log("prepared agent/seat");

        _applyBatch(human, guardianPlugin, agent, seatInstall, guardians);
        console2.log("batch applied");
        _uninstallAdmin();
        console2.log("admin uninstalled");

        vm.stopBroadcast();

        console2.log("dao", dao);
        console2.log("agentSpp", agentSpp);
        console2.log("agentSeat", seat);
        console2.log("multisig", multisigPlugin);
        console2.log("guardians", guardians[0]);

        _writeArtifacts(guardians);
    }

    // ── bootstrap ───────────────────────────────────────────────────────────
    function _createDaoWithAdmin() internal {
        IDaoFactoryMin.PluginSettings[] memory settings = new IDaoFactoryMin.PluginSettings[](1);
        settings[0] = IDaoFactoryMin.PluginSettings({pluginSetupRef: adminRef, data: abi.encode(deployer, _target())});

        (address created, IDaoFactoryMin.InstalledPlugin[] memory installed) = IDaoFactoryMin(_addr("osx.daoFactory"))
            .createDao(
                IDaoFactoryMin.DAOSettings({
                    trustedForwarder: address(0),
                    daoURI: "",
                    subdomain: string.concat("everstrat-agent-", vm.toString(_stamp())),
                    metadata: ""
                }),
                settings
            );
        dao = created;
        adminPlugin = installed[0].plugin;
        adminHelpers = installed[0].preparedSetupData.helpers;
    }

    function _publishSetup() internal returns (PluginSetupRef memory) {
        AgentSeatSetup setup = new AgentSeatSetup(_addr("osx.conditionFactory"));
        address repo = IRepoFactoryMin(_addr("osx.pluginRepoFactory")).createPluginRepoWithFirstVersion(
            string.concat("agent-seat-", vm.toString(_stamp())), address(setup), deployer,
            bytes("ipfs://agent-seat-release"), bytes("ipfs://agent-seat-build")
        );
        return PluginSetupRef({versionTag: Tag(1, 1), pluginSetupRepo: repo});
    }

    /// @dev The G1 verifier is raw runtime bytecode deployed with `create` (DESIGN §3.4 file plan).
    function _deployVerifier() internal returns (address) {
        return RuntimeDeployer.deploy(vm.parseBytes(vm.trim(vm.readFile("src/pq/MlDsa44.hex"))));
    }

    // ── prepares ────────────────────────────────────────────────────────────
    function _prepareHuman() internal returns (PreparedSetupData memory p) {
        ISppMin.Stage[] memory stages = new ISppMin.Stage[](2);
        ISppMin.Body[] memory s0 = new ISppMin.Body[](1);
        s0[0] = ISppMin.Body({addr: multisigPlugin, isManual: false, tryAdvance: true, resultType: 1});
        stages[0] = ISppMin.Stage({
            bodies: s0,
            maxAdvance: 7 days,
            minAdvance: 0,
            // Also the Multisig sub-proposal's endDate - startDate: 0 closes it in its creation block.
            voteDuration: 3 days,
            approvalThreshold: 1,
            vetoThreshold: 0,
            cancelable: false,
            editable: false
        });
        stages[1] = _timelockStage();

        bytes memory data = abi.encode(bytes(""), stages, new ISppMin.Rule[](0), _target());
        (humanSpp, p) = IPspMin(psp).prepareInstallation(dao, PrepareParams({pluginSetupRef: sppRef, data: data}));
    }

    function _prepareMultisig(address[] memory guardians) internal returns (PreparedSetupData memory p) {
        // Multisig.MultisigSettings = (bool onlyListed, uint16 minApprovals)
        bytes memory data = abi.encode(guardians, MultisigSettings(true, 2), _target(), bytes(""));
        (multisigPlugin, p) = IPspMin(psp).prepareInstallation(dao, PrepareParams({pluginSetupRef: multisigRef, data: data}));
    }

    function _prepareAgentSpp() internal returns (PreparedSetupData memory p) {
        // Zero stages on purpose: the veto body (the relay) only exists after the seat install prepares.
        bytes memory data = abi.encode(bytes(""), new ISppMin.Stage[](0), new ISppMin.Rule[](0), _target());
        address plugin;
        (plugin, p) = IPspMin(psp).prepareInstallation(dao, PrepareParams({pluginSetupRef: sppRef, data: data}));
        agentSpp = plugin;
    }

    /// @dev `abi.encodeCall` prefixes the 4-byte selector and, for a *single struct* argument, an extra
    ///      0x20 offset word; `prepareInstallation` decodes `_data` as the flat field list, so both prefixes
    ///      are dropped. The remaining bytes are the struct body, whose inner offsets stay valid.
    function _stripSelector(bytes memory data) internal pure returns (bytes memory out) {
        out = new bytes(data.length - 36);
        for (uint256 i = 0; i < out.length; i++) out[i] = data[i + 36];
    }

    function _prepareSeat() internal returns (PreparedSetupData memory p) {
        address[] memory pools = new address[](1);
        pools[0] = _addr("pool.address");
        EnvelopeCondition.PoolRule[] memory rules = new EnvelopeCondition.PoolRule[](1);
        rules[0] = EnvelopeCondition.PoolRule({
            allowed: true,
            minWidth: 200,
            maxWidth: 4000,
            maxCenterDev: 600,
            maxAmountWeth: 1e17
        });

        bytes memory data = _stripSelector(
            abi.encodeCall(
                AgentSeatSetup.encodeInstallationParameters,
                (AgentSeatSetup.Params({
                    agentSpp: agentSpp,
                    multisig: multisigPlugin,
                    identity: _addr("erc8004.identityRegistry"),
                    agentId: vm.envOr("AGENT_ID", uint256(0)),
                    pqPkHash: vm.envOr("PQ_PK_HASH", bytes32(0)),
                    pqMode: uint8(0), // Enforced, branch (a)
                    pqSigLen: 2420,
                    verifier: verifier,
                    npm: _addr("uniswap.positionManager"),
                    factory: _addr("uniswap.factory"),
                    weth: _addr("uniswap.weth"),
                    agentWallet: vm.envOr("AGENT_WALLET", address(0)),
                    pools: pools,
                    rules: rules,
                    budget: AgentSeatSetup.Budget({maxNotionalWei: 1e17, maxExecs: 3, minGap: 600})
                }))
            )
        );

        address plugin;
        (plugin, p) = IPspMin(psp).prepareInstallation(dao, PrepareParams({pluginSetupRef: seatRef, data: data}));
        seat = plugin;
    }

    // ── batches ─────────────────────────────────────────────────────────────
    function _applyBatch(
        PreparedSetupData memory human,
        PreparedSetupData memory guardianPlugin,
        PreparedSetupData memory agent,
        PreparedSetupData memory seatInstall,
        address[] memory
    ) internal {
        Action[] memory a = new Action[](14);
        uint256 n;

        // applyInstallation closes its own temporary-ROOT window, so ROOT is granted before each apply.
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (dao, psp, OsxIds.ROOT)));
        a[n++] = Action(psp, 0, abi.encodeCall(IPspMin.applyInstallation, (dao, _apply(guardianPlugin, multisigRef, multisigPlugin))));
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (dao, psp, OsxIds.ROOT)));
        a[n++] = Action(psp, 0, abi.encodeCall(IPspMin.applyInstallation, (dao, _apply(human, sppRef, humanSpp))));
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (dao, psp, OsxIds.ROOT)));
        a[n++] = Action(psp, 0, abi.encodeCall(IPspMin.applyInstallation, (dao, _apply(agent, sppRef, agentSpp))));
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (dao, psp, OsxIds.ROOT)));
        a[n++] = Action(psp, 0, abi.encodeCall(IPspMin.applyInstallation, (dao, _apply(seatInstall, seatRef, seat))));

        a[n++] = Action(agentSpp, 0, abi.encodeCall(ISppMin.updateStages, (_vetoStages(seatInstall.helpers[3]))));
        a[n++] = Action(humanSpp, 0, abi.encodeCall(ISppMin.updateStages, (_humanStages(multisigPlugin))));

        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.revoke, (humanSpp, OsxIds.ANY, OsxIds.CREATE_PROPOSAL)));
        a[n++] = Action(
            dao, 0,
            abi.encodeCall(IDaoMin.grantWithCondition, (humanSpp, OsxIds.ANY, OsxIds.CREATE_PROPOSAL, seatInstall.helpers[0]))
        );
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (multisigPlugin, dao, MANAGE_MEMBERSHIP)));
        // The human SPP opens the Multisig sub-proposal itself; Multisig's own CREATE_PROPOSAL grant
        // only admits listed members, so without this humanSPP.createProposal reverts DaoUnauthorized.
        a[n++] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (multisigPlugin, humanSpp, OsxIds.CREATE_PROPOSAL)));

        IAdminMin(adminPlugin).executeProposal(bytes(""), a, 0);
    }

    function _uninstallAdmin() internal {
        // The plugin's applied block must be strictly older than the prepare record, or
        // `validatePreparedSetupId` reverts `SetupNotApplicable`. Roll *before* preparing.
        vm.roll(block.number + 100);

        PermissionLibMin.MultiTargetPermission[] memory revoke =
            IPspMin(psp).prepareUninstallation(
                dao,
                PrepareUninstallParams({
                    pluginSetupRef: adminRef,
                    payload: SetupPayload({plugin: adminPlugin, currentHelpers: adminHelpers, data: ""})
                })
            );

        console2.logBytes32(keccak256(abi.encode(revoke)));
        console2.log("revoke len", revoke.length);
        console2.log("revoke where", revoke[0].where);
        console2.log("revoke who", revoke[0].who);
        console2.logBytes32(revoke[0].permissionId);
        Action[] memory a = new Action[](3);
        a[0] = Action(dao, 0, abi.encodeCall(IDaoMin.grant, (dao, psp, OsxIds.ROOT)));
        // `applyUninstallation` is `canApply`-gated on the DAO: the PSP needs the permission back for the
        // duration of the call (it was only temporary during `createDao`).
        a[1] = Action(
            dao, 0,
            abi.encodeCall(IDaoMin.grant, (dao, psp, keccak256("APPLY_UNINSTALLATION_PERMISSION")))
        );
        a[2] = Action(
            psp, 0,
            abi.encodeCall(
                IPspMin.applyUninstallation,
                (dao, ApplyUninstallParams({plugin: adminPlugin, pluginSetupRef: adminRef, permissions: revoke}))
            )
        );
                {
            bytes memory d = a[2].data;
            bytes memory body = new bytes(d.length - 4);
            for (uint256 i = 0; i < body.length; i++) body[i] = d[i + 4];
            (, ApplyUninstallParams memory ap) = abi.decode(body, (address, ApplyUninstallParams));
            console2.logBytes32(keccak256(abi.encode(ap.permissions)));
            console2.log("calldata perms len", ap.permissions.length);
            console2.logBytes32(keccak256(abi.encode(ap.pluginSetupRef.versionTag, ap.pluginSetupRef.pluginSetupRepo)));
            console2.logBytes32(keccak256(abi.encode(adminRef.versionTag, adminRef.pluginSetupRepo)));
        }
IAdminMin(adminPlugin).executeProposal(bytes(""), a, 0);
    }

    function _apply(PreparedSetupData memory p, PluginSetupRef memory ref, address plugin)
        internal
        pure
        returns (ApplyInstallParams memory)
    {
        return ApplyInstallParams({
            pluginSetupRef: ref,
            plugin: plugin,
            permissions: p.permissions,
            helpersHash: keccak256(abi.encode(p.helpers))
        });
    }

    // ── stage shapes ────────────────────────────────────────────────────────
    function _vetoStages(address relay) internal pure returns (ISppMin.Stage[] memory stages) {
        stages = new ISppMin.Stage[](1);
        ISppMin.Body[] memory bodies = new ISppMin.Body[](1);
        bodies[0] = ISppMin.Body({addr: relay, isManual: true, tryAdvance: false, resultType: 2});
        stages[0] = ISppMin.Stage({
            bodies: bodies,
            maxAdvance: 7200,
            minAdvance: 0,
            voteDuration: 300,
            approvalThreshold: 0,
            vetoThreshold: 1,
            cancelable: false,
            editable: false
        });
    }

    function _humanStages(address multisig) internal pure returns (ISppMin.Stage[] memory stages) {
        stages = new ISppMin.Stage[](2);
        ISppMin.Body[] memory bodies = new ISppMin.Body[](1);
        bodies[0] = ISppMin.Body({addr: multisig, isManual: false, tryAdvance: true, resultType: 1});
        stages[0] = ISppMin.Stage({
            bodies: bodies,
            maxAdvance: 7 days,
            minAdvance: 0,
            // Also the Multisig sub-proposal's endDate - startDate: 0 closes it in its creation block.
            voteDuration: 3 days,
            approvalThreshold: 1,
            vetoThreshold: 0,
            cancelable: false,
            editable: false
        });
        stages[1] = _timelockStage();
    }

    function _timelockStage() internal pure returns (ISppMin.Stage memory) {
        return ISppMin.Stage({
            bodies: new ISppMin.Body[](0),
            maxAdvance: 7 days,
            minAdvance: 600,
            voteDuration: 0,
            approvalThreshold: 0,
            vetoThreshold: 0,
            cancelable: false,
            editable: false
        });
    }

    // ── config ──────────────────────────────────────────────────────────────
    function _addr(string memory path) internal view returns (address) {
        return vm.parseJsonAddress(cfg, string.concat(".", path));
    }

    function _ref(string memory plugin) internal view returns (PluginSetupRef memory) {
        return PluginSetupRef({
            versionTag: Tag(
                uint8(vm.parseJsonUint(cfg, string.concat(".", plugin, ".release"))),
                uint16(vm.parseJsonUint(cfg, string.concat(".", plugin, ".build")))
            ),
            pluginSetupRepo: vm.parseJsonAddress(cfg, string.concat(".", plugin, ".repo"))
        });
    }

    function _target() internal pure returns (ISppMin.TargetConfig memory) {
        return ISppMin.TargetConfig({target: address(0), operation: 0});
    }

    function _guardians() internal view returns (address[] memory g) {
        address fourthGuardian = vm.envOr("GUARDIAN_4", address(0));
        g = new address[](fourthGuardian == address(0) ? 3 : 4);
        g[0] = vm.envOr("GUARDIAN_1", deployer);
        g[1] = vm.envOr("GUARDIAN_2", deployer);
        g[2] = vm.envOr("GUARDIAN_3", deployer);
        if (fourthGuardian != address(0)) g[3] = fourthGuardian;
    }

    function _stamp() internal view returns (uint256) {
        return vm.envOr("DEPLOY_STAMP", block.timestamp);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _writeArtifacts(address[] memory guardians) internal {
        string memory artifact = "deployment";
        vm.serializeUint(artifact, "chainId", block.chainid);
        vm.serializeAddress(artifact, "dao", dao);
        vm.serializeAddress(artifact, "psp", psp);
        vm.serializeAddress(artifact, "agentSpp", agentSpp);
        vm.serializeAddress(artifact, "agentSeat", seat);
        vm.serializeAddress(artifact, "multisig", multisigPlugin);
        string memory json = vm.serializeAddress(artifact, "guardians", guardians);
        vm.writeFile(vm.envOr("DEPLOY_ARTIFACT", string("../docs/evidence/deploy-sepolia.json")), json);
    }
}
