// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {LiYieldVault} from "../src/LiYieldVault.sol";
import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

contract MockERC20 is ERC20 {
    constructor(string memory n, string memory s) ERC20(n, s) {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }
}

contract LiYieldTest is Test {
    MockERC20 underlying;
    LiYieldVault vault;
    SettlementIndex settlementIndex;
    YieldSwapMarket market;

    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address owner = address(0xBEEF);
    bytes32 termId = keccak256("TERM-7D-001");

    function setUp() public {
        underlying = new MockERC20("Underlying", "UND");
        vault = new LiYieldVault(IERC20(address(underlying)));
        settlementIndex = new SettlementIndex(owner);
        market = new YieldSwapMarket(address(vault), address(settlementIndex), owner);

        underlying.mint(alice, 1000e18);
        underlying.mint(bob, 1000e18);
        underlying.mint(owner, 1000e18);

        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vm.stopPrank();

        vm.startPrank(bob);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, bob);
        vm.stopPrank();

        vm.startPrank(owner);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(200e18, owner);
        vault.approve(address(market), type(uint256).max);
        market.seedSettlementLiquidity(100e18);
        market.configureTerm(termId, 500, 1000);
        vm.stopPrank();
    }

    function test_openLongYieldAndSettleProfit() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 800);

        market.settlePosition(positionId);

        (, , , , , uint256 fixedRateBps, bool settled) = market.positions(positionId);
        assertEq(fixedRateBps, quotedRateBps);
        assertTrue(settled);
        assertEq(market.collateralBalance(alice), 10.2e18);
        assertEq(market.availableCollateral(alice), 10.2e18);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_openShortYieldAndSettleLoss() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 800);

        market.settlePosition(positionId);

        assertEq(market.collateralBalance(alice), 9.6e18);
        assertEq(market.availableCollateral(alice), 9.6e18);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_cannotWithdrawLockedCollateral() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        market.openLongYield(termId, 4e18, 10e18, quotedRateBps);

        vm.expectRevert(YieldSwapMarket.InsufficientAvailableCollateral.selector);
        market.withdrawCollateral(7e18);
        vm.stopPrank();
    }

    function test_longQuoteMovesHigherAfterLongOpenInterest() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(20e18);
        uint256 firstQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        market.openLongYield(termId, 2e18, 10e18, firstQuote);
        vm.stopPrank();

        uint256 secondQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        assertGt(secondQuote, firstQuote);
    }

    function test_openLongYieldRevertsWhenRateMovesPastLimit() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(20e18);
        uint256 staleQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        market.openLongYield(termId, 2e18, 10e18, staleQuote);
        vm.stopPrank();

        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(20e18);
        vm.expectRevert(YieldSwapMarket.RateSlippage.selector);
        market.openLongYield(termId, 2e18, 10e18, staleQuote);
        vm.stopPrank();
    }
}
