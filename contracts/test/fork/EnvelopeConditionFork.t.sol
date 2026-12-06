// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {EnvelopeCondition} from "../../src/EnvelopeCondition.sol";
import {ExecMeter} from "../../src/ExecMeter.sol";
import {MockGuard, MockSelectors} from "../EnvelopeCondition.t.sol";

interface IV3Pool {
    function slot0() external view returns (uint160, int24 tick, uint16, uint16, uint16, uint8, bool);
    function observe(uint32[] calldata) external view returns (int56[] memory, uint160[] memory);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
}

interface IV3Factory {
    function getPool(address, address, uint24) external view returns (address);
}

interface INpm {
    function ownerOf(uint256) external view returns (address);
}

interface IWeth {
    function deposit() external payable;
}

/// T03 on a Sepolia fork: the envelope reads the real G3 pool (WETH/USDC 0.05%), factory and NPM.
/// Needs SEPOLIA_RPC_URL; skipped without it. SEPOLIA_FORK_BLOCK pins a block (default: latest).
/// Only the guard and the selector condition are mocks (both allow); the meter is the real ExecMeter.
contract EnvelopeConditionForkTest is Test {
    // Uniswap v3 on Sepolia (docs/operator-notes.md) and the G3 pools (docs/evidence/g2-g3.json).
    address constant NPM = 0x1238536071E1c677A632429e3655c799b22cDA52;
    address constant FACTORY = 0x0227628f3F023bb0B980b67D528571c95c6DaC1c;
    address constant WETH = 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14;
    address constant POOL_500 = 0x3289680dD4d6C10bb19b899729cda5eEF58AEfF1;
    address constant POOL_3000 = 0x6Ce0896eAE6D4BD668fDe41BB784548fb8F59b50;

    // DESIGN §2.5 demo parameters.
    uint256 constant TWAP_WINDOW = 600;
    int24 constant CALM_TICKS = 50;
    int24 constant SPACING = 10;
    uint256 constant AMOUNT = 5e16; // 0.05 WETH, under the 0.1 WETH cap

    address dao = makeAddr("dao");
    address spp = makeAddr("agentSpp");
    bytes32 constant EXECUTE_ID = keccak256("EXECUTE_PERMISSION");
    string constant EXECUTE_SIG = "execute(bytes32,(address,uint256,bytes)[],uint256)";
    string constant MINT_SIG = "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))";

    EnvelopeCondition env;
    ExecMeter meter;
    address t0;
    address t1;
    bool wethIsToken0;
    int24 twap;
    int24 spot;

    function setUp() public {
        string memory rpc = vm.envOr("SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 blk = vm.envOr("SEPOLIA_FORK_BLOCK", uint256(0));
        if (blk == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, blk);

        t0 = IV3Pool(POOL_500).token0();
        t1 = IV3Pool(POOL_500).token1();
        wethIsToken0 = t0 == WETH;
        require(wethIsToken0 || t1 == WETH, "G3 pool is not a WETH pool");
        require(IV3Factory(FACTORY).getPool(t0, t1, 500) == POOL_500, "factory does not map to the G3 pool");

        meter = new ExecMeter(dao, 0.1 ether, 3, 600);
        env = new EnvelopeCondition(
            dao, spp, NPM, FACTORY, address(meter),
            address(new MockGuard()), address(new MockSelectors()), WETH, TWAP_WINDOW, CALM_TICKS, 6,
            new address[](0), new EnvelopeCondition.PoolRule[](0)
        );
        vm.prank(dao);
        env.setRule(POOL_500, EnvelopeCondition.PoolRule({
            allowed: true, minWidth: 200, maxWidth: 4000, maxCenterDev: 600, maxAmountWeth: 1e17
        }));

        uint32[] memory ago = new uint32[](2);
        ago[0] = uint32(TWAP_WINDOW);
        (int56[] memory c,) = IV3Pool(POOL_500).observe(ago);
        twap = int24((c[1] - c[0]) / int56(int256(TWAP_WINDOW)));
        (, spot,,,,,) = IV3Pool(POOL_500).slot0();

        console2.log("block", block.number);
        console2.log("pool", POOL_500);
        console2.log("wethIsToken0", wethIsToken0);
        console2.log("twapTick", int256(twap));
        console2.log("spotTick", int256(spot));
    }

    function _floor(int24 t) internal pure returns (int24) {
        int24 r = (t / SPACING) * SPACING;
        return (t < 0 && r != t) ? r - SPACING : r;
    }

    function _mint(address token0, address token1, uint24 fee, int24 lower, int24 upper, uint256 amt0, uint256 amt1, address recipient)
        internal view returns (bytes memory)
    {
        return abi.encodeWithSignature(
            MINT_SIG, token0, token1, fee, lower, upper, amt0, amt1, 0, 0, recipient, block.timestamp + 1 hours
        );
    }

    function _batch(bytes memory mintData) internal view returns (EnvelopeCondition.Action[] memory a) {
        a = new EnvelopeCondition.Action[](3);
        a[0] = EnvelopeCondition.Action(address(meter), 0, abi.encodeWithSignature("consume(uint256,bytes32)", AMOUNT, bytes32(uint256(1))));
        a[1] = EnvelopeCondition.Action(WETH, 0, abi.encodeWithSignature("approve(address,uint256)", NPM, AMOUNT));
        a[2] = EnvelopeCondition.Action(NPM, 0, mintData);
    }

    /// A 600-tick range centred on the TWAP, WETH side = AMOUNT.
    function _centred() internal view returns (EnvelopeCondition.Action[] memory) {
        int24 lower = _floor(twap) - 300;
        (uint256 a0, uint256 a1) = wethIsToken0 ? (AMOUNT, uint256(0)) : (uint256(0), AMOUNT);
        return _batch(_mint(t0, t1, 500, lower, lower + 600, a0, a1, dao));
    }

    function _granted(EnvelopeCondition.Action[] memory a) internal view returns (bool) {
        return env.isGranted(dao, spp, EXECUTE_ID, abi.encodeWithSignature(EXECUTE_SIG, bytes32(0), a, 0));
    }

    function _assertCalm() internal view {
        int24 d = spot > twap ? spot - twap : twap - spot;
        assertLe(d, CALM_TICKS, "pool not calm at this block: pin SEPOLIA_FORK_BLOCK to a calm one");
    }

    function test_Fork_HappyBatchPasses() public view {
        _assertCalm();
        assertTrue(_granted(_centred()));
    }

    /// The granted batch also executes: run it as the DAO against the real NPM and check the position.
    /// The range sits on the WETH side of the spot tick, so the mint needs WETH only.
    function test_Fork_HappyBatchExecutes() public {
        _assertCalm();
        int24 lower;
        int24 upper;
        uint256 a0;
        uint256 a1;
        if (wethIsToken0) {
            lower = _floor(spot) + SPACING; // above spot: token0 only
            upper = lower + 600;
            a0 = AMOUNT;
        } else {
            upper = _floor(spot); // at or below spot: token1 only
            lower = upper - 600;
            a1 = AMOUNT;
        }
        EnvelopeCondition.Action[] memory a = _batch(_mint(t0, t1, 500, lower, upper, a0, a1, dao));
        assertTrue(_granted(a), "envelope refused the single-sided batch");

        vm.deal(dao, AMOUNT);
        vm.prank(dao);
        IWeth(WETH).deposit{value: AMOUNT}();

        bytes memory ret;
        for (uint256 i = 0; i < a.length; i++) {
            vm.prank(dao);
            bool ok;
            (ok, ret) = a[i].to.call{value: a[i].value}(a[i].data);
            assertTrue(ok, "action reverted");
        }
        (uint256 tokenId,,,) = abi.decode(ret, (uint256, uint128, uint256, uint256));
        console2.log("minted tokenId", tokenId);
        assertEq(INpm(NPM).ownerOf(tokenId), dao);
    }

    function test_Fork_ValueFails() public view {
        EnvelopeCondition.Action[] memory a = _centred();
        a[2].value = 1;
        assertFalse(_granted(a));
    }

    function test_Fork_WrongPoolFails() public view {
        assertEq(IV3Pool(POOL_3000).fee(), 3000);
        EnvelopeCondition.Action[] memory a = _centred();
        int24 lower = (twap / 60) * 60 - 600;
        (uint256 a0, uint256 a1) = wethIsToken0 ? (AMOUNT, uint256(0)) : (uint256(0), AMOUNT);
        a[2].data = _mint(t0, t1, 3000, lower, lower + 1200, a0, a1, dao); // the 0.3% pool has no rule
        assertFalse(_granted(a));
    }

    function test_Fork_WrongRecipientFails() public view {
        EnvelopeCondition.Action[] memory a = _centred();
        int24 lower = _floor(twap) - 300;
        (uint256 a0, uint256 a1) = wethIsToken0 ? (AMOUNT, uint256(0)) : (uint256(0), AMOUNT);
        a[2].data = _mint(t0, t1, 500, lower, lower + 600, a0, a1, address(0xA77AC4E5));
        assertFalse(_granted(a));
    }

    function test_Fork_OffCentreFails() public view {
        EnvelopeCondition.Action[] memory a = _centred();
        int24 lower = _floor(twap) + 1000; // mid is 1300 ticks from the TWAP, over maxCenterDev 600
        (uint256 a0, uint256 a1) = wethIsToken0 ? (AMOUNT, uint256(0)) : (uint256(0), AMOUNT);
        a[2].data = _mint(t0, t1, 500, lower, lower + 600, a0, a1, dao);
        assertFalse(_granted(a));
    }
}
