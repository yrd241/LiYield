// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {SettlementIndex} from "./SettlementIndex.sol";

/// @title YieldSwapMarket
/// @notice A minimal protocol-as-counterparty market where users post `liYIELD`
///         as collateral and take a long/short view on future realized strategy yield.
///         The fixed rate is priced on-chain from a simple term-level quote curve.
contract YieldSwapMarket is Ownable {
    using SafeERC20 for IERC20;

    enum Side {
        LongYield,
        ShortYield
    }

    struct Position {
        address owner;
        bytes32 termId;
        Side side;
        uint256 collateralAmount;
        uint256 notional;
        uint256 fixedRateBps;
        bool settled;
    }

    struct TermMarket {
        uint256 baseRateBps;
        uint256 rateScalarBps;
        uint256 longOpenInterest;
        uint256 shortOpenInterest;
        bool isConfigured;
    }

    error ZeroAddress();
    error InsufficientAvailableCollateral();
    error InvalidPosition();
    error AlreadySettled();
    error SettlementNotAvailable();
    error InsufficientSettlementLiquidity();
    error TermNotConfigured();
    error RateSlippage();

    IERC20 public immutable liToken;
    SettlementIndex public immutable settlementIndex;

    uint256 public nextPositionId;
    uint256 public settlementLiquidity;

    mapping(uint256 positionId => Position position) public positions;
    mapping(address user => uint256 amount) public collateralBalance;
    mapping(address user => uint256 amount) public lockedCollateral;
    mapping(bytes32 termId => TermMarket market) public termMarkets;

    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event SettlementLiquiditySeeded(uint256 amount);
    event TermConfigured(bytes32 indexed termId, uint256 baseRateBps, uint256 rateScalarBps);
    event PositionOpened(
        uint256 indexed positionId,
        address indexed user,
        bytes32 indexed termId,
        Side side,
        uint256 collateralAmount,
        uint256 notional,
        uint256 fixedRateBps
    );
    event PositionSettled(
        uint256 indexed positionId,
        address indexed user,
        int256 pnl,
        uint256 realizedRateBps
    );

    constructor(address liToken_, address settlementIndex_, address initialOwner)
        Ownable(initialOwner)
    {
        if (liToken_ == address(0) || settlementIndex_ == address(0) || initialOwner == address(0)) {
            revert ZeroAddress();
        }

        liToken = IERC20(liToken_);
        settlementIndex = SettlementIndex(settlementIndex_);
    }

    function availableCollateral(address user) public view returns (uint256) {
        return collateralBalance[user] - lockedCollateral[user];
    }

    function depositCollateral(uint256 amount) external {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        collateralBalance[msg.sender] += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function withdrawCollateral(uint256 amount) external {
        if (availableCollateral(msg.sender) < amount) {
            revert InsufficientAvailableCollateral();
        }

        collateralBalance[msg.sender] -= amount;
        liToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function seedSettlementLiquidity(uint256 amount) external onlyOwner {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        settlementLiquidity += amount;
        emit SettlementLiquiditySeeded(amount);
    }

    function configureTerm(
        bytes32 termId,
        uint256 baseRateBps,
        uint256 rateScalarBps
    ) external onlyOwner {
        TermMarket storage termMarket = termMarkets[termId];
        termMarket.baseRateBps = baseRateBps;
        termMarket.rateScalarBps = rateScalarBps;
        termMarket.isConfigured = true;

        emit TermConfigured(termId, baseRateBps, rateScalarBps);
    }

    function quoteFixedRateBps(bytes32 termId, Side side, uint256 notional)
        public
        view
        returns (uint256)
    {
        TermMarket memory termMarket = termMarkets[termId];
        if (!termMarket.isConfigured) {
            revert TermNotConfigured();
        }

        int256 openInterestSkew = int256(termMarket.longOpenInterest) - int256(termMarket.shortOpenInterest);
        int256 tradeSkew = side == Side.LongYield ? int256(notional) : -int256(notional);
        int256 postTradeSkew = openInterestSkew + tradeSkew;

        uint256 effectiveLiquidity = settlementLiquidity;
        if (effectiveLiquidity == 0) {
            effectiveLiquidity = 1;
        }

        int256 curveShiftBps =
            (int256(termMarket.rateScalarBps) * postTradeSkew) / int256(effectiveLiquidity);
        int256 quotedRateBps = int256(termMarket.baseRateBps) + curveShiftBps;
        if (quotedRateBps <= 0) {
            return 0;
        }

        return uint256(quotedRateBps);
    }

    function openLongYield(
        bytes32 termId,
        uint256 collateralAmount,
        uint256 notional,
        uint256 maxAcceptedRateBps
    ) external returns (uint256 positionId) {
        return _openPosition(termId, Side.LongYield, collateralAmount, notional, maxAcceptedRateBps);
    }

    function openShortYield(
        bytes32 termId,
        uint256 collateralAmount,
        uint256 notional,
        uint256 minAcceptedRateBps
    ) external returns (uint256 positionId) {
        return _openPosition(termId, Side.ShortYield, collateralAmount, notional, minAcceptedRateBps);
    }

    function settlePosition(uint256 positionId) external {
        Position storage position = positions[positionId];
        if (position.owner == address(0)) {
            revert InvalidPosition();
        }
        if (position.settled) {
            revert AlreadySettled();
        }

        (uint256 realizedRateBps,, bool isSet) = settlementIndex.getSettlement(position.termId);
        if (!isSet) {
            revert SettlementNotAvailable();
        }

        position.settled = true;
        lockedCollateral[position.owner] -= position.collateralAmount;

        uint256 rateDeltaBps;
        bool longWins;
        if (realizedRateBps >= position.fixedRateBps) {
            rateDeltaBps = realizedRateBps - position.fixedRateBps;
            longWins = true;
        } else {
            rateDeltaBps = position.fixedRateBps - realizedRateBps;
            longWins = false;
        }

        uint256 pnlMagnitude = (position.notional * rateDeltaBps) / 10_000;
        bool userWins = (position.side == Side.LongYield && longWins)
            || (position.side == Side.ShortYield && !longWins);

        int256 signedPnl;
        if (userWins && pnlMagnitude > 0) {
            if (settlementLiquidity < pnlMagnitude) {
                revert InsufficientSettlementLiquidity();
            }
            settlementLiquidity -= pnlMagnitude;
            collateralBalance[position.owner] += pnlMagnitude;
            signedPnl = int256(pnlMagnitude);
        } else if (!userWins && pnlMagnitude > 0) {
            uint256 loss = pnlMagnitude > position.collateralAmount
                ? position.collateralAmount
                : pnlMagnitude;
            collateralBalance[position.owner] -= loss;
            settlementLiquidity += loss;
            signedPnl = -int256(loss);
        }

        emit PositionSettled(positionId, position.owner, signedPnl, realizedRateBps);
    }

    function _openPosition(
        bytes32 termId,
        Side side,
        uint256 collateralAmount,
        uint256 notional,
        uint256 rateLimitBps
    ) internal returns (uint256 positionId) {
        if (availableCollateral(msg.sender) < collateralAmount) {
            revert InsufficientAvailableCollateral();
        }

        uint256 fixedRateBps = quoteFixedRateBps(termId, side, notional);
        if (side == Side.LongYield && fixedRateBps > rateLimitBps) {
            revert RateSlippage();
        }
        if (side == Side.ShortYield && fixedRateBps < rateLimitBps) {
            revert RateSlippage();
        }

        TermMarket storage termMarket = termMarkets[termId];

        positionId = nextPositionId++;
        lockedCollateral[msg.sender] += collateralAmount;
        positions[positionId] = Position({
            owner: msg.sender,
            termId: termId,
            side: side,
            collateralAmount: collateralAmount,
            notional: notional,
            fixedRateBps: fixedRateBps,
            settled: false
        });

        if (side == Side.LongYield) {
            termMarket.longOpenInterest += notional;
        } else {
            termMarket.shortOpenInterest += notional;
        }

        emit PositionOpened(
            positionId,
            msg.sender,
            termId,
            side,
            collateralAmount,
            notional,
            fixedRateBps
        );
    }
}
