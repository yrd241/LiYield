// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {LiYieldExecutor} from "../src/LiYieldExecutor.sol";
import {LiYieldVault} from "../src/LiYieldVault.sol";
import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

contract RevertingVaultHook {
    function executeFromVault(address, uint256, bytes32, bytes calldata) external payable {
        revert("lifi failed");
    }
}

contract MockLifiComposer {
    uint256 public lastCallValue;

    receive() external payable {
        lastCallValue = msg.value;
    }

    fallback() external payable {
        lastCallValue = msg.value;
    }
}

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
    address targetAdapter = address(0xCAFE);
    bytes32 termId = keccak256("TERM-7D-001");

    function _termPnl(uint256 notional, uint256 rateDeltaBps) internal view returns (uint256) {
        return (notional * rateDeltaBps * market.defaultTermDurationSeconds()) / (market.BPS() * market.YEAR_SECONDS());
    }

    function setUp() public {
        underlying = new MockERC20("Underlying", "UND");
        vault = new LiYieldVault(IERC20(address(underlying)), owner);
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
        market.fundInsurance(20e18);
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
        uint256 expectedPnl = _termPnl(10e18, 800 - quotedRateBps);
        assertEq(market.collateralBalance(alice), 10e18 + expectedPnl);
        assertEq(market.availableCollateral(alice), 10e18 + expectedPnl);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_quoteRoundsSmallShiftUnderLargeLiquidity() public {
        vm.startPrank(owner);
        underlying.mint(owner, 20_000e18);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(12_000e18, owner);
        vault.approve(address(market), type(uint256).max);
        market.seedSettlementLiquidity(9_900e18);
        market.fundInsurance(1_980e18);
        vm.stopPrank();

        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        assertEq(quotedRateBps, 501);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        (, , , , , uint256 fixedRateBps, bool settled) = market.positions(positionId);
        assertEq(fixedRateBps, 501);
        assertFalse(settled);
    }

    function test_initialAdminHasAllProtocolRoles() public view {
        assertTrue(vault.hasRole(vault.DEFAULT_ADMIN_ROLE(), owner));
        assertTrue(vault.hasRole(vault.KEEPER_ROLE(), owner));
        assertTrue(vault.hasRole(vault.TREASURY_ROLE(), owner));
        assertTrue(vault.hasRole(vault.PAUSER_ROLE(), owner));
        assertTrue(vault.hasRole(vault.VALUATION_ORACLE_ROLE(), owner));
        assertTrue(settlementIndex.hasRole(settlementIndex.DEFAULT_ADMIN_ROLE(), owner));
        assertTrue(settlementIndex.hasRole(settlementIndex.SETTLEMENT_ORACLE_ROLE(), owner));
        assertTrue(market.hasRole(market.DEFAULT_ADMIN_ROLE(), owner));
        assertTrue(market.hasRole(market.TREASURY_ROLE(), owner));
        assertTrue(market.hasRole(market.RISK_MANAGER_ROLE(), owner));
        assertTrue(market.hasRole(market.TERM_MANAGER_ROLE(), owner));
        assertTrue(market.hasRole(market.MARK_RATE_ORACLE_ROLE(), owner));
    }

    function test_vaultKeeperDeploysAndRecordsDivestment() public {
        bytes32 targetId = keccak256("target:morpho-usdc");

        assertEq(vault.availableIdleAssets(), 400e18);
        assertEq(vault.totalAssets(), 400e18);

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(targetId, targetAdapter, 50e18);
        vm.stopPrank();

        (uint256 deployedAssets,, bool exists) = vault.targetPositions(targetId);
        assertTrue(exists);
        assertEq(deployedAssets, 50e18);
        assertEq(vault.totalDeployedAssets(), 50e18);
        assertEq(vault.availableIdleAssets(), 350e18);
        assertEq(vault.totalAssets(), 400e18);
        assertEq(vault.totalManagedAssets(), 400e18);
        assertEq(vault.deployedAssets(targetId), 50e18);
        assertEq(underlying.balanceOf(targetAdapter), 50e18);

        underlying.mint(address(vault), 30e18);

        vm.prank(owner);
        vault.recordDivestment(targetId, 30e18);

        (deployedAssets,, exists) = vault.targetPositions(targetId);
        assertTrue(exists);
        assertEq(deployedAssets, 20e18);
        assertEq(vault.totalDeployedAssets(), 20e18);
        assertEq(vault.availableIdleAssets(), 380e18);
        assertEq(vault.totalAssets(), 400e18);
        assertEq(vault.totalManagedAssets(), 400e18);
        assertEq(vault.deployedAssets(targetId), 20e18);
    }

    function test_vaultKeeperCanReportTargetValueChange() public {
        bytes32 targetId = keccak256("target:ethena-susde");

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(targetId, targetAdapter, 50e18);
        vault.reportTargetValue(targetId, 60e18);
        vm.stopPrank();

        (uint256 deployedAssets,, bool exists) = vault.targetPositions(targetId);
        assertTrue(exists);
        assertEq(deployedAssets, 60e18);
        assertEq(vault.totalDeployedAssets(), 60e18);
        assertEq(vault.availableIdleAssets(), 350e18);
        assertEq(vault.totalAssets(), 410e18);
        assertEq(vault.totalManagedAssets(), 410e18);
    }

    function test_vaultRedeemCapacityIsLimitedByIdleAssets() public {
        bytes32 targetId = keccak256("target:idle-limit");
        uint256 aliceMaxWithdrawBefore = vault.maxWithdraw(alice);
        uint256 aliceMaxRedeemBefore = vault.maxRedeem(alice);

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(targetId, targetAdapter, 350e18);
        vm.stopPrank();

        assertEq(vault.availableIdleAssets(), 50e18);
        assertEq(vault.totalAssets(), 400e18);
        assertEq(vault.maxWithdraw(alice), 50e18);
        assertLt(vault.maxWithdraw(alice), aliceMaxWithdrawBefore);
        assertLt(vault.maxRedeem(alice), aliceMaxRedeemBefore);
    }

    function test_vaultRolesAreEnforced() public {
        bytes32 targetId = keccak256("target:unauthorized");

        vm.startPrank(alice);
        vm.expectRevert();
        vault.deployToTarget(targetId, address(0xCAFE), 1e18);
        vm.expectRevert();
        vault.setTreasuryRecipient(address(0xCAFE), true);
        vm.expectRevert();
        vault.pause();
        vm.stopPrank();

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(targetId, targetAdapter, 1e18);
        vm.stopPrank();

        vm.startPrank(alice);
        vm.expectRevert();
        vault.recordDivestment(targetId, 1e18);
        vm.expectRevert();
        vault.reportTargetValue(targetId, 2e18);
        vm.stopPrank();
    }

    function test_vaultKeeperCannotDeployToUnapprovedTreasuryRecipient() public {
        vm.expectRevert(LiYieldVault.TreasuryRecipientNotApproved.selector);
        vm.prank(owner);
        vault.deployToTarget(keccak256("target:not-approved"), targetAdapter, 1e18);
    }

    function test_vaultKeeperAndValuationOracleRolesAreSeparated() public {
        bytes32 targetId = keccak256("target:split-roles");
        address keeper = address(0x5151);
        address oracle = address(0x6161);

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.grantRole(vault.KEEPER_ROLE(), keeper);
        vault.grantRole(vault.VALUATION_ORACLE_ROLE(), oracle);
        vm.stopPrank();

        vm.prank(keeper);
        vault.deployToTarget(targetId, targetAdapter, 1e18);

        vm.expectRevert();
        vm.prank(keeper);
        vault.reportTargetValue(targetId, 2e18);

        vm.expectRevert();
        vm.prank(oracle);
        vault.recordDivestment(targetId, 1e18);

        vm.prank(oracle);
        vault.reportTargetValue(targetId, 2e18);

        assertEq(vault.deployedAssets(targetId), 2e18);
    }

    function test_vaultPositionAccountingTracksExecutionMetadataAndTargetIndex() public {
        bytes32 targetId = keccak256("target:position-metadata");
        bytes32 externalPositionId = keccak256("lifi-exec-1");

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        uint256 positionId = vault.deployToTargetWithPosition(targetId, targetAdapter, 25e18, 1, externalPositionId);
        vm.stopPrank();

        (
            bytes32 storedTargetId,
            uint256 destinationChainId,
            address executor,
            bytes32 storedExternalPositionId,
            uint256 principalAssets,
            uint256 reportedValue,
            ,
            ,
            LiYieldVault.ManagedPositionStatus status
        ) = vault.managedPositions(positionId);

        assertEq(positionId, 1);
        assertEq(storedTargetId, targetId);
        assertEq(destinationChainId, 1);
        assertEq(executor, targetAdapter);
        assertEq(storedExternalPositionId, externalPositionId);
        assertEq(principalAssets, 25e18);
        assertEq(reportedValue, 25e18);
        assertEq(uint256(status), uint256(LiYieldVault.ManagedPositionStatus.Active));

        uint256[] memory positionIds = vault.getTargetManagedPositionIds(targetId);
        assertEq(positionIds.length, 1);
        assertEq(positionIds[0], positionId);
    }

    function test_vaultPositionValueReportAndDivestmentUpdateAggregates() public {
        bytes32 targetId = keccak256("target:position-value");

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        uint256 positionId = vault.deployToTargetWithPosition(targetId, targetAdapter, 50e18, 1, bytes32("position-1"));
        vault.reportPositionValue(positionId, 70e18);
        vm.stopPrank();

        assertEq(vault.deployedAssets(targetId), 70e18);
        assertEq(vault.totalDeployedAssets(), 70e18);
        assertEq(vault.totalAssets(), 420e18);

        vm.prank(owner);
        vault.recordPositionDivestment(positionId, 20e18, false);

        (, , , , uint256 principalAssets, uint256 reportedValue, , , LiYieldVault.ManagedPositionStatus status) =
            vault.managedPositions(positionId);
        assertEq(principalAssets, 35714285714285714286);
        assertEq(reportedValue, 50e18);
        assertEq(uint256(status), uint256(LiYieldVault.ManagedPositionStatus.Active));
        assertEq(vault.deployedAssets(targetId), 50e18);
        assertEq(vault.totalDeployedAssets(), 50e18);

        vm.prank(owner);
        vault.recordPositionDivestment(positionId, 50e18, true);

        (, , , , principalAssets, reportedValue, , , status) = vault.managedPositions(positionId);
        assertEq(principalAssets, 0);
        assertEq(reportedValue, 0);
        assertEq(uint256(status), uint256(LiYieldVault.ManagedPositionStatus.Closed));
        assertEq(vault.deployedAssets(targetId), 0);
        assertEq(vault.totalDeployedAssets(), 0);
    }

    function test_vaultCanCloseZeroValuePositionAfterOracleMarksLoss() public {
        bytes32 targetId = keccak256("target:zero-value-position");

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        uint256 positionId = vault.deployToTargetWithPosition(targetId, targetAdapter, 50e18, 1, bytes32("position-zero"));
        vault.reportPositionValue(positionId, 0);
        vault.recordPositionDivestment(positionId, 0, true);
        vm.stopPrank();

        (, , , , uint256 principalAssets, uint256 reportedValue, , , LiYieldVault.ManagedPositionStatus status) =
            vault.managedPositions(positionId);
        assertEq(principalAssets, 0);
        assertEq(reportedValue, 0);
        assertEq(uint256(status), uint256(LiYieldVault.ManagedPositionStatus.Closed));
        assertEq(vault.deployedAssets(targetId), 0);
        assertEq(vault.totalDeployedAssets(), 0);
    }

    function test_vaultAccruesManagementFeeAsShares() public {
        uint256 ownerSharesBefore = vault.balanceOf(owner);
        uint256 totalSupplyBefore = vault.totalSupply();

        vm.prank(owner);
        vault.setFeeConfig(owner, 100);

        vm.warp(block.timestamp + 365 days);

        uint256 feeShares = vault.accrueManagementFee();

        assertGt(feeShares, 0);
        assertGt(vault.balanceOf(owner), ownerSharesBefore);
        assertGt(vault.totalSupply(), totalSupplyBefore);
    }

    function test_vaultEmergencyRedeemIdleAllowsProRataIdleExitWhilePaused() public {
        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(keccak256("target:emergency"), targetAdapter, 300e18);
        vault.activateEmergencyMode();
        vm.stopPrank();

        uint256 aliceShares = vault.balanceOf(alice);
        uint256 aliceUnderlyingBefore = underlying.balanceOf(alice);

        vm.prank(alice);
        uint256 assets = vault.emergencyRedeemIdle(aliceShares, alice, alice);

        assertEq(assets, 25e18);
        assertEq(underlying.balanceOf(alice), aliceUnderlyingBefore + 25e18);
        assertEq(vault.balanceOf(alice), 0);
        assertTrue(vault.paused());
        assertTrue(vault.emergencyMode());
    }

    function test_vaultPauseBlocksUserAndKeeperFlows() public {
        vm.prank(owner);
        vault.pause();

        vm.startPrank(alice);
        vm.expectRevert();
        vault.deposit(1e18, alice);
        vm.expectRevert();
        vault.withdraw(1e18, alice, alice);
        vm.stopPrank();

        vm.expectRevert();
        vm.prank(owner);
        vault.deployToTarget(keccak256("target:paused"), address(0xCAFE), 1e18);

        vm.prank(owner);
        vault.unpause();

        vm.startPrank(owner);
        vault.setTreasuryRecipient(targetAdapter, true);
        vault.deployToTarget(keccak256("target:unpaused"), targetAdapter, 1e18);
        vm.stopPrank();
    }

    function test_settlementOracleRoleCanBeGrantedSeparately() public {
        bytes32 settlementOracleRole = settlementIndex.SETTLEMENT_ORACLE_ROLE();

        vm.prank(owner);
        settlementIndex.grantRole(settlementOracleRole, bob);

        vm.prank(bob);
        settlementIndex.setSettlement(termId, 900);

        (uint256 realizedRateBps,, bool isSet) = settlementIndex.getSettlement(termId);
        assertEq(realizedRateBps, 900);
        assertTrue(isSet);
    }

    function test_settlementCannotBePublishedTwice() public {
        vm.startPrank(owner);
        settlementIndex.setSettlement(termId, 900);
        vm.expectRevert(SettlementIndex.SettlementAlreadySet.selector);
        settlementIndex.setSettlement(termId, 950);
        vm.stopPrank();
    }

    function test_nonSettlementOracleCannotPublishSettlement() public {
        vm.expectRevert();
        vm.prank(alice);
        settlementIndex.setSettlement(termId, 900);
    }

    function test_marketRolesAreEnforcedIndependently() public {
        bytes32 nextTerm = keccak256("TERM-7D-002");

        vm.expectRevert();
        vm.prank(alice);
        market.configureTerm(nextTerm, 600, 1000);

        vm.expectRevert();
        vm.prank(alice);
        market.updateMarkRate(termId, 600);

        vm.expectRevert();
        vm.prank(alice);
        market.setRiskParameters(2_000, 1_600, 500, 5_000);

        vm.expectRevert();
        vm.prank(alice);
        market.setOracleHeartbeat(2 hours);

        vm.expectRevert();
        vm.prank(alice);
        market.updateCollateralPriceUsd(1e18);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        vm.expectRevert();
        market.seedSettlementLiquidity(1e18);
        vm.expectRevert();
        market.fundInsurance(1e18);
        vm.stopPrank();
    }

    function test_grantedMarketRolesCanPerformOnlyTheirOwnActions() public {
        bytes32 nextTerm = keccak256("TERM-7D-002");

        vm.startPrank(owner);
        market.grantRole(market.TERM_MANAGER_ROLE(), bob);
        market.grantRole(market.MARK_RATE_ORACLE_ROLE(), alice);
        vm.stopPrank();

        vm.prank(bob);
        market.configureTerm(nextTerm, 600, 900);

        vm.prank(alice);
        market.updateMarkRate(nextTerm, 625);

        vm.prank(alice);
        market.updateCollateralPriceUsd(1.1e18);

        vm.expectRevert();
        vm.prank(bob);
        market.updateMarkRate(nextTerm, 650);

        (, , , int256 markRateBps, , , bool isConfigured, bool hasMarkRate, ) = market.termMarkets(nextTerm);
        assertTrue(isConfigured);
        assertTrue(hasMarkRate);
        assertEq(markRateBps, 625);
        assertEq(market.collateralPriceUsd(), 1.1e18);
    }

    function test_riskManagerCanSetFeeParameters() public {
        vm.prank(owner);
        market.setFeeParameters(100, 50, 1 days);

        assertEq(market.openPositionFeeBps(), 100);
        assertEq(market.closePositionFeeBps(), 50);
        assertEq(market.liquidityWithdrawalCooldown(), 1 days);

        vm.expectRevert();
        vm.prank(alice);
        market.setFeeParameters(25, 25, 12 hours);
    }

    function test_lpCanDepositAndWithdrawLiquidityWhenNoOpenInterest() public {
        uint256 bobSharesBefore = vault.balanceOf(bob);

        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        uint256 mintedShares = market.depositLiquidity(20e18);
        vm.stopPrank();

        assertEq(mintedShares, 20e18);
        assertEq(market.lpLiquidityAssets(), 20e18);
        assertEq(market.totalLiquidityShares(), 20e18);
        assertEq(market.liquidityShares(bob), 20e18);
        assertEq(vault.balanceOf(bob), bobSharesBefore - 20e18);

        vm.prank(bob);
        uint256 withdrawnAssets = market.withdrawLiquidity(20e18);

        assertEq(withdrawnAssets, 20e18);
        assertEq(market.lpLiquidityAssets(), 0);
        assertEq(market.totalLiquidityShares(), 0);
        assertEq(market.liquidityShares(bob), 0);
        assertEq(vault.balanceOf(bob), bobSharesBefore);
    }

    function test_withdrawLiquidityRespectsCooldown() public {
        vm.prank(owner);
        market.setFeeParameters(0, 0, 1 days);

        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.expectRevert(YieldSwapMarket.LiquidityWithdrawalCooldownActive.selector);
        market.withdrawLiquidity(20e18);
        vm.warp(block.timestamp + 1 days);
        uint256 withdrawnAssets = market.withdrawLiquidity(20e18);
        vm.stopPrank();

        assertEq(withdrawnAssets, 20e18);
    }

    function test_lpCannotWithdrawWhileOpenInterestExists() public {
        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.stopPrank();

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.expectRevert(YieldSwapMarket.LiquidityWithdrawalLocked.selector);
        vm.prank(bob);
        market.withdrawLiquidity(20e18);
    }

    function test_lpPoolAssetsIncreaseWhenTraderLoses() public {
        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.stopPrank();

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 800);

        market.settlePosition(positionId);

        uint256 traderLoss = _termPnl(10e18, 800 - quotedRateBps);
        assertEq(market.lpLiquidityAssets(), 20e18 + traderLoss);

        uint256 bobSharesBeforeWithdraw = vault.balanceOf(bob);
        vm.prank(bob);
        uint256 withdrawnAssets = market.withdrawLiquidity(20e18);

        assertEq(withdrawnAssets, 20e18 + traderLoss);
        assertEq(vault.balanceOf(bob), bobSharesBeforeWithdraw + withdrawnAssets);
    }

    function test_traderProfitConsumesLpPoolBeforeProtocolReserve() public {
        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.stopPrank();

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(termId, 800);

        market.settlePosition(positionId);

        uint256 traderProfit = _termPnl(10e18, 800 - quotedRateBps);
        assertEq(market.lpLiquidityAssets(), 20e18 - traderProfit);
        assertEq(market.settlementLiquidity(), 100e18);
    }

    function test_openPositionFeeFlowsToLpPool() public {
        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.stopPrank();

        vm.prank(owner);
        market.setFeeParameters(100, 0, 0);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        assertEq(market.lpLiquidityAssets(), 20.1e18);
        assertEq(market.collateralBalance(alice), 9.9e18);
        assertEq(market.lockedCollateral(alice), 2e18);
    }

    function test_closePositionFeeFlowsToLpPool() public {
        vm.startPrank(bob);
        vault.approve(address(market), type(uint256).max);
        market.depositLiquidity(20e18);
        vm.stopPrank();

        vm.prank(owner);
        market.setFeeParameters(0, 100, 0);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, int256(quotedRateBps));

        vm.prank(alice);
        market.closePosition(positionId);

        assertEq(market.lpLiquidityAssets(), 20.1e18);
        assertEq(market.collateralBalance(alice), 9.9e18);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_openPositionRevertsWhenTermMatured() public {
        bytes32 matureTermId = keccak256("TERM-MATURED");

        vm.prank(owner);
        market.configureTermWithMaturity(matureTermId, 500, 1000, block.timestamp + 1 days);

        vm.warp(block.timestamp + 1 days + 1);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quote = market.quoteFixedRateBps(matureTermId, YieldSwapMarket.Side.LongYield, 10e18);
        vm.expectRevert(YieldSwapMarket.TermMatured.selector);
        market.openLongYield(matureTermId, 2e18, 10e18, quote);
        vm.stopPrank();
    }

    function test_settlePositionRevertsBeforeMaturityEvenIfSettlementPublished() public {
        bytes32 futureTermId = keccak256("TERM-FUTURE");

        vm.prank(owner);
        market.configureTermWithMaturity(futureTermId, 500, 1000, block.timestamp + 7 days);

        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quote = market.quoteFixedRateBps(futureTermId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(futureTermId, 2e18, 10e18, quote);
        vm.stopPrank();

        vm.prank(owner);
        settlementIndex.setSettlement(futureTermId, 800);

        vm.expectRevert(YieldSwapMarket.TermNotMatured.selector);
        market.settlePosition(positionId);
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

        uint256 expectedLoss = _termPnl(10e18, 800 - quotedRateBps);
        assertEq(market.collateralBalance(alice), 10e18 - expectedLoss);
        assertEq(market.availableCollateral(alice), 10e18 - expectedLoss);
        assertEq(market.lockedCollateral(alice), 0);
    }

    function test_openSameTermAndSideMergesIntoExistingPosition() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 firstQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 firstPositionId = market.openLongYield(termId, 2e18, 10e18, firstQuote);

        uint256 secondQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 5e18);
        uint256 secondPositionId = market.openLongYield(termId, 1e18, 5e18, secondQuote);
        vm.stopPrank();

        assertEq(firstPositionId, secondPositionId);
        assertEq(market.nextPositionId(), 1);

        (
            address owner_,
            bytes32 storedTermId,
            YieldSwapMarket.Side side,
            uint256 collateralAmount,
            uint256 notional,
            uint256 fixedRateBps,
            bool settled
        ) = market.positions(firstPositionId);

        assertEq(owner_, alice);
        assertEq(storedTermId, termId);
        assertEq(uint256(side), uint256(YieldSwapMarket.Side.LongYield));
        assertEq(collateralAmount, 3e18);
        assertEq(notional, 15e18);
        assertEq(fixedRateBps, ((firstQuote * 10e18) + (secondQuote * 5e18)) / 15e18);
        assertFalse(settled);
        assertEq(market.lockedCollateral(alice), 3e18);
        assertEq(market.totalOpenInterest(), 15e18);
    }

    function test_openOppositeSideNetsAgainstExistingPosition() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 longQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, longQuote);

        uint256 shortQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 5e18);
        uint256 returnedPositionId = market.openShortYield(termId, 1e18, 5e18, shortQuote);
        vm.stopPrank();

        assertEq(positionId, returnedPositionId);
        assertEq(market.nextPositionId(), 1);

        (, , YieldSwapMarket.Side side, uint256 collateralAmount, uint256 notional, uint256 fixedRateBps, bool settled) =
            market.positions(positionId);

        assertEq(uint256(side), uint256(YieldSwapMarket.Side.LongYield));
        assertEq(collateralAmount, 1e18);
        assertEq(notional, 5e18);
        assertEq(fixedRateBps, longQuote);
        assertFalse(settled);
        assertEq(market.totalOpenInterest(), 5e18);
        assertEq(market.lockedCollateral(alice), 1e18);
    }

    function test_openLargerOppositeSideReversesIntoSinglePosition() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 longQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 2e18, 10e18, longQuote);

        uint256 shortQuote = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 15e18);
        uint256 returnedPositionId = market.openShortYield(termId, 3e18, 15e18, shortQuote);
        vm.stopPrank();

        assertEq(positionId, returnedPositionId);
        assertEq(market.nextPositionId(), 1);

        (, , YieldSwapMarket.Side side, uint256 collateralAmount, uint256 notional, uint256 fixedRateBps, bool settled) =
            market.positions(positionId);

        assertEq(uint256(side), uint256(YieldSwapMarket.Side.ShortYield));
        assertEq(collateralAmount, 3e18);
        assertEq(notional, 5e18);
        assertEq(fixedRateBps, shortQuote);
        assertFalse(settled);
        assertEq(market.totalOpenInterest(), 5e18);
        assertEq(market.lockedCollateral(alice), 3e18);
    }

    function test_reducePositionRealizesMarkedPnlAndUnlocksCollateral() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 4e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, 700);

        vm.prank(alice);
        market.reducePosition(positionId, 5e18);

        (, , , uint256 collateralAmount, uint256 notional, uint256 fixedRateBps, bool settled) =
            market.positions(positionId);
        assertEq(collateralAmount, 2e18);
        assertEq(notional, 5e18);
        assertEq(fixedRateBps, quotedRateBps);
        assertFalse(settled);
        assertEq(market.lockedCollateral(alice), 2e18);
        uint256 realizedGain = _termPnl(5e18, 700 - quotedRateBps);
        assertEq(market.collateralBalance(alice), 10e18 + realizedGain);
        assertEq(market.availableCollateral(alice), 8e18 + realizedGain);
        assertEq(market.settlementLiquidity(), 100e18 - realizedGain);
    }

    function test_closePositionFullyRealizesMarkedPnl() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(10e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);
        uint256 positionId = market.openLongYield(termId, 4e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, 400);

        vm.prank(alice);
        market.closePosition(positionId);

        (, , , uint256 collateralAmount, uint256 notional, uint256 fixedRateBps, bool settled) =
            market.positions(positionId);
        assertEq(collateralAmount, 0);
        assertEq(notional, 0);
        assertEq(fixedRateBps, quotedRateBps);
        assertTrue(settled);
        assertEq(market.lockedCollateral(alice), 0);
        uint256 realizedLoss = _termPnl(10e18, quotedRateBps - 400);
        assertEq(market.collateralBalance(alice), 10e18 - realizedLoss);
        assertEq(market.availableCollateral(alice), 10e18 - realizedLoss);
        assertEq(market.settlementLiquidity(), 100e18 + realizedLoss);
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

    function test_openLongYieldRevertsWhenBelowInitialMargin() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(20e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.LongYield, 10e18);

        vm.expectRevert(YieldSwapMarket.InitialMarginTooLow.selector);
        market.openLongYield(termId, 1_999_999_999_999_999_999, 10e18, quotedRateBps);
        vm.stopPrank();
    }

    function test_setRiskParametersRevertsWhenInitialBelowMaintenance() public {
        vm.startPrank(owner);
        vm.expectRevert(YieldSwapMarket.InvalidRiskParameters.selector);
        market.setRiskParameters(1_400, 1_500, 500, 5_000);
        vm.stopPrank();
    }

    function test_getAccountHealthBecomesLiquidatable() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        uint256 stressedMarkRate = 30_000;
        vm.prank(owner);
        market.updateMarkRate(termId, int256(stressedMarkRate));

        (int256 equity, uint256 marginRatioBps, bool isLiquidatable) =
            market.getAccountHealth(alice, termId);

        uint256 unrealizedLoss = _termPnl(10e18, stressedMarkRate - quotedRateBps);
        int256 expectedEquity = int256(2e18) - int256(unrealizedLoss);
        uint256 expectedMarginRatioBps = (uint256(expectedEquity) * 10_000) / 10e18;
        assertEq(equity, expectedEquity);
        assertEq(marginRatioBps, expectedMarginRatioBps);
        assertTrue(isLiquidatable);
    }

    function test_getAccountHealthReturnsUsdEquity() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        uint256 stressedMarkRate = 30_000;
        vm.startPrank(owner);
        market.updateCollateralPriceUsd(2e18);
        market.updateMarkRate(termId, int256(stressedMarkRate));
        vm.stopPrank();

        (int256 equity, uint256 marginRatioBps, bool isLiquidatable) =
            market.getAccountHealth(alice, termId);

        uint256 unrealizedLoss = _termPnl(10e18, stressedMarkRate - quotedRateBps);
        int256 expectedEquity = int256(4e18) - int256(2 * unrealizedLoss);
        uint256 expectedMarginRatioBps = (uint256(expectedEquity) * 10_000) / 20e18;
        assertEq(equity, expectedEquity);
        assertEq(marginRatioBps, expectedMarginRatioBps);
        assertTrue(isLiquidatable);
    }

    function test_getAccountHealthRevertsWhenOracleDataIsStale() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.startPrank(owner);
        market.updateCollateralPriceUsd(1e18);
        market.updateMarkRate(termId, 1200);
        vm.stopPrank();

        vm.warp(block.timestamp + 1 hours + 1);

        vm.expectRevert(YieldSwapMarket.OracleDataStale.selector);
        market.getAccountHealth(alice, termId);
    }

    function test_liquidatePositionPartial() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(2e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        uint256 stressedMarkRate = 30_000;
        vm.prank(owner);
        market.updateMarkRate(termId, int256(stressedMarkRate));

        uint256 bobBalanceBefore = vault.balanceOf(bob);
        vm.prank(bob);
        market.liquidatePosition(positionId, 5e18);

        (, , , uint256 remainingCollateral, uint256 remainingNotional, , bool settled) =
            market.positions(positionId);
        assertEq(remainingCollateral, 1e18);
        assertEq(remainingNotional, 5e18);
        assertFalse(settled);
        assertEq(market.lockedCollateral(alice), 1e18);
        uint256 liquidationLoss = _termPnl(5e18, stressedMarkRate - quotedRateBps);
        assertEq(market.collateralBalance(alice), 2e18 - liquidationLoss - 50e15);
        assertEq(market.insuranceFundBalance(), 20025e15);
        assertEq(vault.balanceOf(bob), bobBalanceBefore + 25e15);
    }

    function test_cannotLiquidateHealthyPosition() public {
        vm.startPrank(alice);
        vault.approve(address(market), type(uint256).max);
        market.depositCollateral(5e18);
        uint256 quotedRateBps = market.quoteFixedRateBps(termId, YieldSwapMarket.Side.ShortYield, 10e18);
        uint256 positionId = market.openShortYield(termId, 2e18, 10e18, quotedRateBps);
        vm.stopPrank();

        vm.prank(owner);
        market.updateMarkRate(termId, int256(quotedRateBps));

        vm.expectRevert(YieldSwapMarket.PositionNotLiquidatable.selector);
        vm.prank(bob);
        market.liquidatePosition(positionId, 5e18);
    }

    function test_vaultAtomicDeployRevertsWhenLifiHookFailsAndRollsBackAccounting() public {
        RevertingVaultHook bad = new RevertingVaultHook();
        bytes32 targetId = keccak256("target:atomic-fail");
        bytes32 externalPositionId = keccak256("ext:atomic-fail");

        vm.startPrank(owner);
        vault.setTreasuryRecipient(address(bad), true);
        uint256 deployedBefore = vault.totalDeployedAssets();
        uint256 idleBefore = vault.availableIdleAssets();
        vm.expectRevert();
        vault.deployToTargetWithPositionAndExecute(
            targetId, address(bad), 5e18, 1, externalPositionId, hex"dead"
        );
        vm.stopPrank();

        assertEq(vault.totalDeployedAssets(), deployedBefore);
        assertEq(vault.availableIdleAssets(), idleBefore);
    }

    function test_vaultAtomicDeployWithExecutorCommitsAccountingInOneTx() public {
        MockLifiComposer composer = new MockLifiComposer();
        address keeperAddr = address(0x5151);

        address[] memory tokens = new address[](1);
        tokens[0] = address(underlying);

        vm.startPrank(owner);
        LiYieldExecutor exec = new LiYieldExecutor(owner, keeperAddr, address(vault), address(composer), tokens);
        vault.setTreasuryRecipient(address(exec), true);
        vault.grantRole(vault.KEEPER_ROLE(), keeperAddr);
        vm.stopPrank();

        bytes32 targetId = keccak256("target:atomic-ok");
        bytes32 externalPositionId = keccak256("ext:atomic-ok");
        uint256 deployedBefore = vault.totalDeployedAssets();

        vm.prank(keeperAddr);
        uint256 positionId =
            vault.deployToTargetWithPositionAndExecute(targetId, address(exec), 12e18, 1, externalPositionId, hex"");

        assertEq(positionId, vault.nextManagedPositionId() - 1);
        assertEq(vault.totalDeployedAssets(), deployedBefore + 12e18);
        assertEq(vault.deployedAssets(targetId), 12e18);
    }

    function test_vaultAtomicDeployForwardsNativeEthToComposer() public {
        MockLifiComposer composer = new MockLifiComposer();
        address keeperAddr = address(0x5151);

        address[] memory tokens = new address[](1);
        tokens[0] = address(underlying);

        vm.startPrank(owner);
        LiYieldExecutor exec = new LiYieldExecutor(owner, keeperAddr, address(vault), address(composer), tokens);
        vault.setTreasuryRecipient(address(exec), true);
        vault.grantRole(vault.KEEPER_ROLE(), keeperAddr);
        vm.stopPrank();

        bytes32 targetId = keccak256("target:eth-forward");
        bytes32 externalPositionId = keccak256("ext:eth-forward");

        vm.deal(keeperAddr, 1 ether);
        vm.prank(keeperAddr);
        vault.deployToTargetWithPositionAndExecute{value: 123456 wei}(
            targetId, address(exec), 1e18, 1, externalPositionId, hex""
        );

        assertEq(composer.lastCallValue(), 123456 wei);
    }
}
