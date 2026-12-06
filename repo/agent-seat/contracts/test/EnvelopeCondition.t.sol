// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {EnvelopeCondition, IPermissionCondition} from "../src/EnvelopeCondition.sol";
import {ExecMeter} from "../src/ExecMeter.sol";

contract MockGuard {
    bool public paused;
    function setPaused(bool p) external { paused = p; }
}

contract MockSelectors {
    bool public allow = true;
    function set(bool a) external { allow = a; }
    function isGranted(address, address, bytes32, bytes calldata) external view returns (bool) { return allow; }
}

contract MockFactory {
    address public pool;
    function setPool(address p) external { pool = p; }
    function getPool(address, address, uint24) external view returns (address) { return pool; }
}

contract MockPool {
    int24 public twap = -197_000;
    int24 public spot = -197_000;
    function set(int24 t, int24 s) external { twap = t; spot = s; }
    function token0() external pure returns (address) { return address(0); }
    function token1() external pure returns (address) { return address(0); }
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (0, spot, 0, 0, 0, 0, true);
    }
    function observe(uint32[] calldata) external view returns (int56[] memory c, uint160[] memory l) {
        c = new int56[](2);
        c[0] = 0;                 // cum at t-600
        c[1] = int56(twap) * 600; // cum at t
        l = new uint160[](2);
    }
}

contract MockNPM {
    mapping(uint256 => address) public ownerOf;
    function setOwner(uint256 id, address o) external { ownerOf[id] = o; }
}

contract MockERC20 {
    mapping(address => uint256) public allowance;
    mapping(address => uint256) public balanceOf;
    function approve(address s, uint256 a) external returns (bool) { allowance[s] = a; return true; }
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function transfer(address, uint256) external pure returns (bool) { return true; }
}

contract EnvelopeConditionTest is Test {
    EnvelopeCondition env;
    ExecMeter meter;
    MockGuard guard;
    MockSelectors selectors;
    MockFactory factory;
    MockPool pool;
    MockNPM npm;
    MockERC20 weth;

    address dao = address(0xDA0);
    address spp = address(0xA9E17);
    address agent = address(0xA9E47);
    bytes32 constant EXECUTE_ID = keccak256("EXECUTE_PERMISSION");

    function setUp() public {
        guard = new MockGuard();
        selectors = new MockSelectors();
        factory = new MockFactory();
        pool = new MockPool();
        npm = new MockNPM();
        weth = new MockERC20();
        factory.setPool(address(pool));
        meter = new ExecMeter(dao, 1e18, 3, 10 minutes);
        env = new EnvelopeCondition(
            dao, spp, address(npm), address(factory), address(meter),
            address(guard), address(selectors), address(weth), 600, 50, 6,
            new address[](0), new EnvelopeCondition.PoolRule[](0)
        );
        vm.prank(dao);
        env.setRule(address(pool), EnvelopeCondition.PoolRule({
            allowed: true, minWidth: 200, maxWidth: 4000, maxCenterDev: 600, maxAmountWeth: 1e17
        }));
    }

    function _actions(address recipient, int24 lower, int24 upper, uint256 amount, uint256 declared)
        internal view returns (EnvelopeCondition.Action[] memory a)
    {
        a = new EnvelopeCondition.Action[](4);
        a[0] = EnvelopeCondition.Action(address(meter), 0, abi.encodeWithSignature("consume(uint256,bytes32)", declared, bytes32(uint256(1))));
        a[1] = EnvelopeCondition.Action(address(weth), 0, abi.encodeWithSignature("approve(address,uint256)", address(npm), amount));
        a[2] = EnvelopeCondition.Action(address(weth), 0, abi.encodeWithSignature("approve(address,uint256)", address(npm), amount));
        a[3] = EnvelopeCondition.Action(address(npm), 0, abi.encodeWithSignature(
            "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))",
            address(weth), address(0xBEEF), uint24(500), lower, upper, amount, 0, 0, 0, recipient, block.timestamp + 1 hours
        ));
    }

    /// WETH quoted as token1: the cap and the declared notional must both read `amount1`.
    function _mintWethAsToken1(uint256 amt0, uint256 amt1) internal view returns (EnvelopeCondition.Action[] memory a) {
        a = new EnvelopeCondition.Action[](2);
        a[0] = EnvelopeCondition.Action(address(meter), 0, abi.encodeWithSignature("consume(uint256,bytes32)", amt1, bytes32(uint256(1))));
        a[1] = EnvelopeCondition.Action(address(npm), 0, abi.encodeWithSignature(
            "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))",
            address(0xBEEF), address(weth), uint24(500), -197_400, -196_800, amt0, amt1, 0, 0, dao, block.timestamp + 1 hours
        ));
    }

    function test_WethAsToken1UnderCapPasses() public view {
        assertTrue(_granted(_mintWethAsToken1(1e18, 5e16)));
    }

    function test_WethAsToken1OverCapFails() public view {
        assertFalse(_granted(_mintWethAsToken1(4e18, 2e17)));
    }

    function _granted(EnvelopeCondition.Action[] memory a) internal view returns (bool) {
        return env.isGranted(dao, spp, EXECUTE_ID, abi.encodeWithSignature("execute(bytes32,(address,uint256,bytes)[],uint256)", bytes32(0), a, 0));
    }

    function test_ValidMintPasses() public view {
        assertTrue(_granted(_actions(dao, -197_400, -196_800, 5e16, 5e16)));
    }

    function test_WrongRecipientFails() public view {
        assertFalse(_granted(_actions(address(0xE71), -197_400, -196_800, 5e16, 5e16)));
    }

    function test_TooNarrowFails() public view {
        assertFalse(_granted(_actions(dao, -197_050, -196_950, 5e16, 5e16)));
    }

    function test_OffCentreFails() public view {
        assertFalse(_granted(_actions(dao, -190_000, -189_600, 5e16, 5e16)));
    }

    function test_UncalmFails() public {
        pool.set(-197_000, -196_500); // 500 ticks off > calmTicks 50
        assertFalse(_granted(_actions(dao, -197_400, -196_800, 5e16, 5e16)));
    }

    function test_OverCapFails() public view {
        assertFalse(_granted(_actions(dao, -197_400, -196_800, 2e17, 2e17)));
    }

    function test_UndeclaredNotionalFails() public view {
        assertFalse(_granted(_actions(dao, -197_400, -196_800, 5e16, 1)));
    }

    function test_PausedFails() public {
        guard.setPaused(true);
        assertFalse(_granted(_actions(dao, -197_400, -196_800, 5e16, 5e16)));
    }

    function test_SelectorDenyFails() public {
        selectors.set(false);
        assertFalse(_granted(_actions(dao, -197_400, -196_800, 5e16, 5e16)));
    }

    function test_WrongPipelineFails() public view {
        EnvelopeCondition.Action[] memory a = _actions(dao, -197_400, -196_800, 5e16, 5e16);
        assertFalse(env.isGranted(dao, address(0xBAD), EXECUTE_ID, abi.encodeWithSignature("execute(bytes32,(address,uint256,bytes)[],uint256)", bytes32(0), a, 0)));
    }

    function test_MeterCountsAndCaps() public {
        vm.prank(dao);
        meter.consume(6e17, bytes32(uint256(1)));
        assertEq(meter.remaining(), 4e17);
        vm.prank(dao);
        vm.expectRevert();
        meter.consume(5e17, bytes32(uint256(2)));
    }

    function test_MeterCooldown() public {
        vm.startPrank(dao);
        meter.consume(1, bytes32(uint256(1)));
        vm.expectRevert();
        meter.consume(1, bytes32(uint256(2)));
        vm.stopPrank();
    }

    function test_MeterOnlyDao() public {
        vm.expectRevert(ExecMeter.OnlyDao.selector);
        meter.consume(1, bytes32(uint256(1)));
    }

    function test_SupportsInterface() public view {
        assertTrue(env.supportsInterface(type(IPermissionCondition).interfaceId));
        assertFalse(env.supportsInterface(0xdeadbeef));
    }
}
