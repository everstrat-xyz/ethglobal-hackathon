// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IPermissionCondition {
    function isGranted(address where, address who, bytes32 permissionId, bytes calldata data)
        external view returns (bool);
}

interface ISelectorCondition {
    function isGranted(address where, address who, bytes32 permissionId, bytes calldata data)
        external view returns (bool);
}

interface IGuard {
    function paused() external view returns (bool);
}

interface IPool {
    function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool);
    function observe(uint32[] calldata secondsAgos)
        external view returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface INPM {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title EnvelopeCondition: permission condition bounding agent execution
/// @notice Attached to (DAO, agentSPP, EXECUTE) only. Evaluated at execution against live state.
///         The audited ExecuteSelectorCondition does target+selector allowlisting; this
///         contract adds argument rules and fails closed on anything it cannot parse.
contract EnvelopeCondition is IPermissionCondition {
    error NotDao();

    struct Action {
        address to;
        uint256 value;
        bytes data;
    }

    struct PoolRule {
        bool allowed;
        int24 minWidth;
        int24 maxWidth;
        int24 maxCenterDev;
        uint128 maxAmountWeth;
    }

    bytes32 public constant EXECUTE_PERMISSION_ID = keccak256("EXECUTE_PERMISSION");
    /// @dev Held by the DAO. `setRule` enforces `msg.sender == dao` directly (§2.3 keeps rules live);
    ///      the permission id exists so the grant is part of the §2.6 matrix and can carry a condition.
    bytes32 public constant MANAGE_ENVELOPE_PERMISSION_ID = keccak256("MANAGE_ENVELOPE_PERMISSION");
    bytes4 constant MINT_SEL = 0x88316456; // mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))
    bytes4 constant DECREASE_SEL = 0x0c49ccbe; // decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))
    bytes4 constant COLLECT_SEL = 0xfc6f7865; // collect((uint256,address,uint128,uint128))
    bytes4 constant BURN_SEL = 0x42966c68; // burn(uint256)
    bytes4 constant APPROVE_SEL = 0x095ea7b3; // approve(address,uint256)
    bytes4 constant CONSUME_SEL = bytes4(keccak256("consume(uint256,bytes32)"));

    address public immutable dao;
    address public immutable agentSpp;
    address public immutable npm;
    address public immutable factory;
    address public immutable meter;
    address public immutable guard;
    address public immutable selectors;
    address public immutable weth;
    IGuard public immutable guardI;
    uint256 public immutable twapWindow;
    int24 public immutable calmTicks;
    uint8 public immutable maxActions;

    mapping(address pool => PoolRule) public rules;

    event RuleSet(address indexed pool, bool allowed, int24 minWidth, int24 maxWidth, int24 maxCenterDev, uint128 maxAmountWeth);

    constructor(
        address dao_, address agentSpp_, address npm_, address factory_, address meter_,
        address guard_, address selectors_, address weth_, uint256 twapWindow_, int24 calmTicks_, uint8 maxActions_,
        address[] memory pools_, PoolRule[] memory initialRules
    ) {
        require(pools_.length == initialRules.length, "rules length");
        dao = dao_; agentSpp = agentSpp_; npm = npm_; factory = factory_; meter = meter_;
        guard = guard_; guardI = IGuard(guard_); selectors = selectors_; weth = weth_;
        twapWindow = twapWindow_; calmTicks = calmTicks_; maxActions = maxActions_;
        // Installed here rather than by a follow-up DAO call: `setRule` is DAO-only and the DAO has
        // not granted anything at prepare time.
        for (uint256 i = 0; i < pools_.length; i++) {
            rules[pools_[i]] = initialRules[i];
            emit RuleSet(pools_[i], initialRules[i].allowed, initialRules[i].minWidth, initialRules[i].maxWidth,
                initialRules[i].maxCenterDev, initialRules[i].maxAmountWeth);
        }
    }

    // ── admin (DAO) ─────────────────────────────────────────────────────────
    modifier onlyDao() {
        if (msg.sender != dao) revert NotDao();
        _;
    }

    function setRule(address pool, PoolRule calldata r) external onlyDao {
        rules[pool] = r;
        emit RuleSet(pool, r.allowed, r.minWidth, r.maxWidth, r.maxCenterDev, r.maxAmountWeth);
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == type(IPermissionCondition).interfaceId || id == 0x01ffc9a7;
    }

    // ── the predicate ───────────────────────────────────────────────────────
    function isGranted(address where, address who, bytes32 pid, bytes calldata data)
        external view returns (bool)
    {
        if (where != dao || who != agentSpp || pid != EXECUTE_PERMISSION_ID) return false;
        if (guardI.paused()) return false;
        if (!ISelectorCondition(selectors).isGranted(where, who, pid, data)) return false;

        (, Action[] memory a, uint256 failMap) = abi.decode(data[4:], (bytes32, Action[], uint256));
        if (failMap != 0 || a.length < 2 || a.length > maxActions) return false;
        if (a[0].to != meter || a[0].value != 0 || bytes4(a[0].data) != CONSUME_SEL) return false;

        uint256 notional;
        for (uint256 i = 1; i < a.length; i++) {
            // No action may send the DAO's ETH: it is not metered, and ETH left in the NPM can be taken by anyone via refundETH.
            if (a[i].value != 0) return false;
            (bool ok, uint256 n) = _check(a[i]);
            if (!ok) return false;
            notional += n;
        }
        (uint256 declared,) = abi.decode(_args(a[0].data), (uint256, bytes32));
        return declared >= notional;
    }

    // ── per-action adapters ─────────────────────────────────────────────────
    function _check(Action memory a) internal view returns (bool, uint256) {
        bytes4 sel = bytes4(a.data);
        bytes memory args = _args(a.data);
        if (sel == APPROVE_SEL) {
            (address spender, uint256 amount) = abi.decode(args, (address, uint256));
            return (spender == npm && amount <= type(uint128).max, 0);
        }
        if (sel == MINT_SEL) return _checkMint(args);
        if (sel == DECREASE_SEL) return (_ownsToken(args), 0);
        if (sel == COLLECT_SEL) return _checkCollect(args);
        if (sel == BURN_SEL) return (abi.decode(args, (uint256)) > 0 && _owner(abi.decode(args, (uint256))) == dao, 0);
        return (false, 0);
    }

    function _checkMint(bytes memory args) internal view returns (bool, uint256) {
        (address t0, address t1, uint24 fee, int24 lower, int24 upper,
            uint256 amt0, uint256 amt1,,, address recipient, uint256 deadline) =
            abi.decode(args, (address, address, uint24, int24, int24, uint256, uint256, uint256, uint256, address, uint256));
        if (recipient != dao) return (false, 0);
        if (deadline < block.timestamp) return (false, 0);
        if (t0 != weth && t1 != weth) return (false, 0);

        address pool = _poolOf(t0, t1, fee);
        PoolRule memory r = rules[pool];
        if (!r.allowed) return (false, 0);
        if (lower >= upper) return (false, 0);
        if (upper - lower < r.minWidth || upper - lower > r.maxWidth) return (false, 0);
        if (lower % _spacing(fee) != 0 || upper % _spacing(fee) != 0) return (false, 0);

        (bool okTwap, int24 twap) = _twapTick(pool);
        if (!okTwap) return (false, 0);

        int256 mid = (int256(lower) + int256(upper)) / 2;
        int256 dev = mid > twap ? mid - twap : twap - mid;
        if (dev > r.maxCenterDev) return (false, 0);

        (bool okSpot, int24 spot) = _spotTick(pool);
        if (!okSpot) return (false, 0);
        int256 calm = spot > twap ? spot - twap : twap - spot;
        if (calm > calmTicks) return (false, 0);

        uint256 amountWeth = t0 == weth ? amt0 : amt1;
        if (amountWeth > r.maxAmountWeth) return (false, 0);
        return (true, amountWeth);
    }

    function _checkCollect(bytes memory args) internal view returns (bool, uint256) {
        (uint256 tokenId, address recipient,,) = abi.decode(args, (uint256, address, uint128, uint128));
        return (recipient == dao && _owner(tokenId) == dao, 0);
    }

    function _ownsToken(bytes memory args) internal view returns (bool) {
        uint256 tokenId = abi.decode(args, (uint256));
        return _owner(tokenId) == dao;
    }

    // ── oracles ─────────────────────────────────────────────────────────────
    function _twapTick(address pool) internal view returns (bool, int24) {
        uint32[] memory ago = new uint32[](2);
        ago[0] = uint32(twapWindow);
        ago[1] = 0;
        try IPool(pool).observe(ago) returns (int56[] memory c, uint160[] memory) {
            int56 delta = c[1] - c[0];
            int256 t = int256(delta) / int256(uint256(twapWindow));
            if (t > type(int24).max || t < type(int24).min) return (false, 0);
            return (true, int24(t));
        } catch {
            return (false, 0);
        }
    }

    function _spotTick(address pool) internal view returns (bool, int24) {
        try IPool(pool).slot0() returns (uint160, int24 tick, uint16, uint16, uint16, uint8, bool) {
            return (true, tick);
        } catch {
            return (false, 0);
        }
    }

    function _poolOf(address t0, address t1, uint24 fee) internal view returns (address) {
        (bool ok, bytes memory ret) =
            factory.staticcall(abi.encodeWithSignature("getPool(address,address,uint24)", t0, t1, fee));
        if (!ok || ret.length != 32) return address(0);
        return abi.decode(ret, (address));
    }

    // ── misc ────────────────────────────────────────────────────────────────
    function _owner(uint256 tokenId) internal view returns (address) {
        (bool ok, bytes memory ret) = npm.staticcall(abi.encodeWithSelector(INPM.ownerOf.selector, tokenId));
        if (!ok) return address(0);
        return abi.decode(ret, (address));
    }

    function _args(bytes memory data) internal pure returns (bytes memory) {
        if (data.length < 4) return "";
        bytes memory out = new bytes(data.length - 4);
        for (uint256 i = 0; i < out.length; i++) out[i] = data[i + 4];
        return out;
    }

    function _spacing(uint24 fee) internal pure returns (int24) {
        if (fee == 100) return 1;
        if (fee == 500) return 10;
        if (fee == 3000) return 60;
        if (fee == 10000) return 200;
        return 0;
    }
}
