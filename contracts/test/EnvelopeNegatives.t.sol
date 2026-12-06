// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {EnvelopeCondition} from "../src/EnvelopeCondition.sol";
import {ExecMeter} from "../src/ExecMeter.sol";
import {MockGuard, MockSelectors, MockFactory, MockPool, MockNPM, MockERC20} from "./EnvelopeCondition.t.sol";

/// T03 negative suite: the cases from the ticket that EnvelopeCondition.t.sol does not cover.
/// The selector condition mock allows everything, so each failure comes from EnvelopeCondition itself.
contract EnvelopeNegativesTest is Test {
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
    bytes32 constant EXECUTE_ID = keccak256("EXECUTE_PERMISSION");
    string constant EXECUTE_SIG = "execute(bytes32,(address,uint256,bytes)[],uint256)";
    string constant MINT_SIG = "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))";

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

    function _mintData(int24 lower, int24 upper) internal view returns (bytes memory) {
        return abi.encodeWithSignature(
            MINT_SIG, address(weth), address(0xBEEF), uint24(500), lower, upper, 5e16, 0, 0, 0, dao, block.timestamp + 1 hours
        );
    }

    /// meter → approve → mint, all with value 0: the batch every test below breaks in one way.
    function _batch() internal view returns (EnvelopeCondition.Action[] memory a) {
        a = new EnvelopeCondition.Action[](3);
        a[0] = EnvelopeCondition.Action(address(meter), 0, abi.encodeWithSignature("consume(uint256,bytes32)", 5e16, bytes32(uint256(1))));
        a[1] = EnvelopeCondition.Action(address(weth), 0, abi.encodeWithSignature("approve(address,uint256)", address(npm), 5e16));
        a[2] = EnvelopeCondition.Action(address(npm), 0, _mintData(-197_400, -196_800));
    }

    function _granted(EnvelopeCondition.Action[] memory a, uint256 failMap) internal view returns (bool) {
        return env.isGranted(dao, spp, EXECUTE_ID, abi.encodeWithSignature(EXECUTE_SIG, bytes32(0), a, failMap));
    }

    function test_ControlBatchPasses() public view {
        assertTrue(_granted(_batch(), 0));
    }

    function test_WrongPoolFails() public {
        factory.setPool(address(new MockPool())); // a pool with no rule
        assertFalse(_granted(_batch(), 0));
    }

    function test_FailMapNonZeroFails() public view {
        assertFalse(_granted(_batch(), 1));
    }

    function test_MeterNotFirstFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        (a[0], a[2]) = (a[2], a[0]);
        assertFalse(_granted(a, 0));
    }

    function test_MeterMissingFails() public view {
        EnvelopeCondition.Action[] memory b = _batch();
        EnvelopeCondition.Action[] memory a = new EnvelopeCondition.Action[](2);
        (a[0], a[1]) = (b[1], b[2]);
        assertFalse(_granted(a, 0));
    }

    function test_MulticallFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        bytes[] memory inner = new bytes[](1);
        inner[0] = _mintData(-197_400, -196_800);
        a[2] = EnvelopeCondition.Action(address(npm), 0, abi.encodeWithSignature("multicall(bytes[])", inner));
        assertFalse(_granted(a, 0));
    }

    function test_TooWideFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        a[2].data = _mintData(-199_100, -194_900); // 4200 ticks > maxWidth 4000, centred on the TWAP
        assertFalse(_granted(a, 0));
    }

    function test_ValueOnMintFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        a[2].value = 1 ether;
        assertFalse(_granted(a, 0));
    }

    function test_ValueOnApproveFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        a[1].value = 1;
        assertFalse(_granted(a, 0));
    }

    function test_ValueOnMeterFails() public view {
        EnvelopeCondition.Action[] memory a = _batch();
        a[0].value = 1;
        assertFalse(_granted(a, 0));
    }
}
