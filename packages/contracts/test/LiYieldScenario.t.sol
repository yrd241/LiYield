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
    bytes32 termId = keccak256("TERM-7D-001");

    function setUp() public {
        underlying = new MockERC20("Demo USDC", "dUSDC");
        vault = new LiYieldVault(IERC20(address(underlying)), owner);
        settlementIndex = new SettlementIndex(owner);
        market = new YieldSwapMarket(address(vault), address(settlementIndex), owner);

        underlying.mint(owner, 1_000e18);
        underlying.mint(alice, 1_000e18);
        underlying.mint(bob, 1_000e18);

        vm.startPrank(owner);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(200e18, owner);
        vault.approve(address(market), type(uint256).max);
        market.seedSettlementLiquidity(100e18);
        market.fundInsurance(20e18);
        market.configureTerm(termId, 500, 1000);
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

        uint256 expectedPnl = (10e18 * (700 - quotedRateBps)) / 10_000;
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

        uint256 expectedPnl = (10e18 * (quotedRateBps - 200)) / 10_000;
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

        vm.prank(owner);
        market.updateMarkRate(termId, 1200);

        vm.expectRevert(YieldSwapMarket.InvalidLiquidationSize.selector);
        vm.prank(bob);
        market.liquidatePosition(positionId, 6e18);
    }

    function test_scenarioAdverseMarkRateLiquidatesBeforeSettlementThenRemainingPositionSettles() public {
        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, 1200);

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
}
