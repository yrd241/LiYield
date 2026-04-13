// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {LiYieldVault} from "../src/LiYieldVault.sol";
import {MockERC20} from "../src/MockERC20.sol";
import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

contract LiYieldScenarioTest is Test {
    MockERC20 underlying;
    LiYieldVault vault;
    SettlementIndex settlementIndex;
    YieldSwapMarket market;

    address owner = address(0xBEEF);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address carol = address(0xCA401);
    address dave = address(0xDA7E);
    bytes32 termId = keccak256("TERM-7D-001");
    bytes32 maturedTermId = keccak256("TERM-7D-SETTLE");

    function _termPnl(uint256 notional, uint256 rateDeltaBps) internal view returns (uint256) {
        return (notional * rateDeltaBps * market.defaultTermDurationSeconds()) / (market.BPS() * market.YEAR_SECONDS());
    }

    function setUp() public {
        underlying = new MockERC20("Demo USDC", "dUSDC");
        vault = new LiYieldVault(IERC20(address(underlying)), owner);
        settlementIndex = new SettlementIndex(owner);
        market = new YieldSwapMarket(address(vault), address(settlementIndex), owner);

        underlying.mint(owner, 1_000e18);
        underlying.mint(alice, 1_000e18);
        underlying.mint(bob, 1_000e18);
        underlying.mint(carol, 1_000e18);
        underlying.mint(dave, 1_000e18);

        vm.startPrank(owner);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(200e18, owner);
        vault.approve(address(market), type(uint256).max);
        market.seedSettlementLiquidity(100e18);
        market.fundInsurance(20e18);
        market.configureTerm(termId, 500, 1000);
        market.configureTermWithMaturity(
            maturedTermId,
            500,
            1000,
            block.timestamp + 7 days
        );
        vm.stopPrank();
    }

    function _depositLiYield(address user, uint256 assets) internal {
        vm.startPrank(user);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(assets, user);
        vault.approve(address(market), type(uint256).max);
        vm.stopPrank();
    }

    function test_scenarioVaultDepositCollateralLongYieldAndSettlementWithdrawal() public {
        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(5e18);

        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 5e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 700);

        market.settlePosition(positionId);

        uint256 expectedPnl = _termPnl(10e18, 700 - quotedRateBps);
        assertEq(market.collateralBalance(alice), 5e18 + expectedPnl);
        assertEq(market.lockedCollateral(alice), 0);

        vm.prank(alice);
        market.withdrawCollateral(5e18 + expectedPnl);

        assertEq(market.collateralBalance(alice), 0);
        assertEq(vault.balanceOf(alice), 100e18 + expectedPnl);
    }

    function test_scenarioShortYieldWinsWhenRealizedYieldFalls() public {
        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(5e18);

        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 5e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 200);

        market.settlePosition(positionId);

        uint256 expectedPnl = _termPnl(10e18, quotedRateBps - 200);
        assertEq(market.collateralBalance(alice), 5e18 + expectedPnl);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_scenarioPositionCannotSettleBeforeSettlementIndexPublishes() public {
        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(5e18);

        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 5e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.expectRevert(YieldSwapMarket.SettlementNotAvailable.selector);
        market.settlePosition(positionId);
    }

    function test_scenarioLiquidationCannotCloseMoreThanConfiguredMaxPortion() public {
        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        uint256 stressedMarkRate = 30_000;
        vm.prank(owner);
        market.updateMarkRate(termId, int256(stressedMarkRate));

        vm.expectRevert(YieldSwapMarket.InvalidLiquidationSize.selector);
        vm.prank(bob);
        market.liquidatePosition(positionId, 6e18);
    }

    function test_scenarioAdverseMarkRateLiquidatesBeforeSettlementThenRemainingPositionSettles() public {
        _depositLiYield(alice, 100e18);
        vm.startPrank(alice);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        uint256 stressedMarkRate = 30_000;
        vm.prank(owner);
        market.updateMarkRate(termId, int256(stressedMarkRate));

        (, , bool liquidatable) = market.getAccountHealth(alice, termId);
        assertTrue(liquidatable);

        uint256 bobSharesBefore = vault.balanceOf(bob);
        vm.prank(bob);
        market.liquidatePosition(positionId, 5e18);

        assertEq(vault.balanceOf(bob), bobSharesBefore + 25e15);

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 650);

        market.settlePosition(positionId);

        (, , , , uint256 remainingNotional, , bool settled) = market.positions(positionId);
        assertEq(remainingNotional, 5e18);
        assertTrue(settled);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_scenarioLpProvidesLiquidityTraderPaysFeesAndLpWithdrawsProfit() public {
        _depositLiYield(bob, 120e18);
        _depositLiYield(alice, 120e18);

        vm.prank(owner);
        market.setFeeParameters(100, 50, 0);

        vm.prank(bob);
        uint256 lpShares = market.depositLiquidity(50e18);

        vm.startPrank(alice);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 4e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(YieldSwapMarket.LiquidityWithdrawalLocked.selector);
        market.withdrawLiquidity(lpShares);

        vm.prank(owner);
        market.updateMarkRate(termId, int256(quotedRateBps));

        vm.prank(alice);
        market.closePosition(positionId);

        vm.prank(bob);
        uint256 withdrawnAssets = market.withdrawLiquidity(lpShares);

        assertEq(withdrawnAssets, 50.15e18);
        assertEq(vault.balanceOf(bob), 120.15e18);
        assertEq(market.totalOpenInterest(), 0);
    }

    function test_scenarioCollateralOpenReduceCloseAndWithdrawAll() public {
        _depositLiYield(alice, 100e18);

        vm.startPrank(alice);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 4e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, 400);

        vm.prank(alice);
        market.reducePosition(positionId, 5e18);

        (
            ,
            ,
            ,
            uint256 collateralAfterReduce,
            uint256 notionalAfterReduce,
            ,
            bool settledAfterReduce
        ) = market.positions(positionId);
        assertEq(collateralAfterReduce, 2e18);
        assertEq(notionalAfterReduce, 5e18);
        assertFalse(settledAfterReduce);
        assertEq(market.lockedCollateral(alice), 2e18);

        vm.prank(alice);
        market.closePosition(positionId);

        assertEq(market.lockedCollateral(alice), 0);
        assertEq(market.totalOpenInterest(), 0);

        uint256 withdrawable = market.availableCollateral(alice);
        uint256 expectedPnl = _termPnl(10e18, quotedRateBps - 400);
        vm.prank(alice);
        market.withdrawCollateral(withdrawable);

        assertEq(market.collateralBalance(alice), 0);
        assertEq(withdrawable, 10e18 - expectedPnl);
        assertEq(vault.balanceOf(alice), 100e18 - expectedPnl);
    }

    function test_scenarioMaturedTermSettlesAfterOraclePublishesRealizedRate() public {
        _depositLiYield(alice, 100e18);

        vm.startPrank(alice);
        market.depositCollateral(5e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(maturedTermId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(maturedTermId, 5e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(maturedTermId, 900);

        vm.warp(block.timestamp + 7 days + 1);
        market.settlePosition(positionId);

        assertEq(market.lockedCollateral(alice), 0);
        uint256 expectedPnl = _termPnl(10e18, 900 - quotedRateBps);
        assertEq(market.collateralBalance(alice), 5e18 + expectedPnl);

        vm.prank(alice);
        market.withdrawCollateral(5e18 + expectedPnl);

        assertEq(vault.balanceOf(alice), 100e18 + expectedPnl);
    }

    function test_scenarioOracleUpdatesMoveHealthAndStaleOracleBlocksRiskActions() public {
        _depositLiYield(alice, 100e18);

        vm.startPrank(alice);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.expectRevert(YieldSwapMarket.MarkRateNotAvailable.selector);
        market.getAccountHealth(alice, termId);

        vm.startPrank(owner);
        market.updateCollateralPriceUsd(1e18);
        market.updateMarkRate(termId, 30_000);
        vm.stopPrank();

        (, uint256 marginRatioBps, bool liquidatable) = market.getAccountHealth(alice, termId);
        assertTrue(liquidatable);
        assertLt(marginRatioBps, market.maintenanceMarginBps());

        vm.prank(owner);
        market.setOracleHeartbeat(1 hours);

        vm.warp(block.timestamp + 1 hours + 1);

        vm.expectRevert(YieldSwapMarket.OracleDataStale.selector);
        market.getAccountHealth(alice, termId);

        vm.prank(alice);
        vm.expectRevert(YieldSwapMarket.OracleDataStale.selector);
        market.closePosition(positionId);

        vm.prank(bob);
        vm.expectRevert(YieldSwapMarket.OracleDataStale.selector);
        market.liquidatePosition(positionId, 5e18);

        vm.startPrank(owner);
        market.updateCollateralPriceUsd(9e17);
        market.updateMarkRate(termId, 30_000);
        vm.stopPrank();

        (, uint256 refreshedMarginRatioBps, bool refreshedLiquidatable) = market.getAccountHealth(alice, termId);
        assertTrue(refreshedLiquidatable);
        assertLe(refreshedMarginRatioBps, marginRatioBps);
    }

    function test_scenarioMultipleLpsShareTraderLossProRata() public {
        _depositLiYield(bob, 100e18);
        _depositLiYield(carol, 100e18);
        _depositLiYield(alice, 100e18);

        vm.prank(bob);
        uint256 bobShares = market.depositLiquidity(30e18);
        vm.prank(carol);
        uint256 carolShares = market.depositLiquidity(20e18);

        vm.startPrank(alice);
        market.depositCollateral(8e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 4e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, int256(quotedRateBps - 400));

        vm.prank(alice);
        market.closePosition(positionId);

        uint256 expectedBobAssets = market.convertToLiquidityAssets(bobShares);
        uint256 expectedCarolAssets = market.convertToLiquidityAssets(carolShares);
        uint256 expectedTotalAssets = expectedBobAssets + expectedCarolAssets;
        uint256 poolAssets = market.lpLiquidityAssets();
        assertLe(expectedTotalAssets > poolAssets ? expectedTotalAssets - poolAssets : poolAssets - expectedTotalAssets, 1);
        assertGt(expectedBobAssets, 30e18);
        assertGt(expectedCarolAssets, 20e18);

        vm.prank(bob);
        uint256 bobWithdrawnAssets = market.withdrawLiquidity(bobShares);
        vm.prank(carol);
        uint256 carolWithdrawnAssets = market.withdrawLiquidity(carolShares);

        assertLe(bobWithdrawnAssets > expectedBobAssets ? bobWithdrawnAssets - expectedBobAssets : expectedBobAssets - bobWithdrawnAssets, 1);
        assertLe(carolWithdrawnAssets > expectedCarolAssets ? carolWithdrawnAssets - expectedCarolAssets : expectedCarolAssets - carolWithdrawnAssets, 1);
        uint256 totalWithdrawn = bobWithdrawnAssets + carolWithdrawnAssets;
        uint256 expectedTotalWithdrawn = 50e18 + _termPnl(10e18, 400);
        assertLe(totalWithdrawn > expectedTotalWithdrawn ? totalWithdrawn - expectedTotalWithdrawn : expectedTotalWithdrawn - totalWithdrawn, 1);
        assertEq(vault.balanceOf(bob), 70e18 + bobWithdrawnAssets);
        assertEq(vault.balanceOf(carol), 80e18 + carolWithdrawnAssets);
    }

    function test_scenarioQuoteCurveMovesWithLongShortSkewAcrossTraders() public {
        _depositLiYield(alice, 100e18);
        _depositLiYield(carol, 100e18);

        uint256 initialLongQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 initialShortQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);

        vm.startPrank(alice);
        market.depositCollateral(6e18);
        uint256 longPositionId = market.openLongYield(termId, 3e18, 10e18, initialLongQuote);
        vm.stopPrank();

        uint256 postLongLongQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 postLongShortQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        assertGt(postLongLongQuote, initialLongQuote);
        assertGt(postLongShortQuote, initialShortQuote);

        vm.startPrank(carol);
        market.depositCollateral(6e18);
        uint256 shortLimit = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 shortPositionId = market.openShortYield(termId, 3e18, 10e18, shortLimit);
        vm.stopPrank();

        uint256 balancedLongQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 balancedShortQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);

        assertEq(market.totalOpenInterest(), 20e18);
        (,,,, uint256 longNotional,,) = market.positions(longPositionId);
        (,,,, uint256 shortNotional,,) = market.positions(shortPositionId);
        assertEq(longNotional, 10e18);
        assertEq(shortNotional, 10e18);
        assertLt(balancedLongQuote, postLongLongQuote);
        assertLt(balancedShortQuote, postLongShortQuote);
        assertEq(balancedLongQuote, initialLongQuote);
        assertEq(balancedShortQuote, initialShortQuote);
    }

    function test_scenarioLargeTraderProfitConsumesLpThenSettlementThenInsurance() public {
        _depositLiYield(bob, 100e18);
        _depositLiYield(alice, 300e18);

        vm.prank(bob);
        market.depositLiquidity(20e18);

        vm.startPrank(alice);
        market.depositCollateral(120e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(maturedTermId, YieldSwapMarket.Side.LongYield, 560e18);
        uint256 positionId = market.openLongYield(maturedTermId, 120e18, 560e18, quotedRateBps);
        vm.stopPrank();

        uint256 realizedRateBps = quotedRateBps + 130_357;
        vm.prank(owner);
        settlementIndex.setSettlement(maturedTermId, realizedRateBps);

        vm.warp(block.timestamp + 7 days + 1);
        market.settlePosition(positionId);

        uint256 expectedPnl = _termPnl(560e18, realizedRateBps - quotedRateBps);
        assertEq(market.collateralBalance(alice), 120e18 + expectedPnl);
        assertEq(market.lpLiquidityAssets(), 0);
        assertEq(market.settlementLiquidity(), 0);
        assertEq(market.insuranceFundBalance(), 140e18 - expectedPnl);
    }
}
