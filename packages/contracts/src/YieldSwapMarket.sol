// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {SettlementIndex} from "./SettlementIndex.sol";

/// @title YieldSwapMarket
/// @notice A minimal protocol-as-counterparty market where users post `liYIELD`
///         as collateral and take a long/short view on future realized strategy yield.
///         The fixed rate is priced on-chain from a simple term-level quote curve.
contract YieldSwapMarket is AccessControl {
    using SafeERC20 for IERC20;
    using Math for uint256;

    bytes32 public constant TREASURY_ROLE = keccak256("TREASURY_ROLE");
    bytes32 public constant RISK_MANAGER_ROLE = keccak256("RISK_MANAGER_ROLE");
    bytes32 public constant TERM_MANAGER_ROLE = keccak256("TERM_MANAGER_ROLE");
    bytes32 public constant MARK_RATE_ORACLE_ROLE = keccak256("MARK_RATE_ORACLE_ROLE");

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
        uint256 maturityTimestamp;
        uint256 markRateBps;
        uint256 longOpenInterest;
        uint256 shortOpenInterest;
        bool isConfigured;
        bool hasMarkRate;
        uint256 durationSeconds;
    }

    error ZeroAddress();
    error InsufficientAvailableCollateral();
    error InvalidPosition();
    error AlreadySettled();
    error SettlementNotAvailable();
    error InsufficientSettlementLiquidity();
    error TermNotConfigured();
    error TermMatured();
    error TermNotMatured();
    error RateSlippage();
    error MarkRateNotAvailable();
    error PositionNotLiquidatable();
    error InvalidLiquidationSize();
    error InvalidReductionSize();
    error NotPositionOwner();
    error InsufficientCollateralForReduction();
    error InvalidLiquidityAmount();
    error InsufficientLiquidityShares();
    error LiquidityWithdrawalLocked();
    error LiquidityWithdrawalCooldownActive();
    error OracleDataStale();
    error InvalidOracleValue();
    error InvalidRiskParameters();
    error InitialMarginTooLow();

    IERC20 public immutable liToken;
    SettlementIndex public immutable settlementIndex;

    uint256 public constant BPS = 10_000;
    uint256 public constant YEAR_SECONDS = 365 days;

    uint256 public nextPositionId;
    uint256 public totalOpenInterest;
    uint256 public lpLiquidityAssets;
    uint256 public totalLiquidityShares;
    uint256 public settlementLiquidity;
    uint256 public insuranceFundBalance;
    uint256 public initialMarginBps = 2_000;
    uint256 public maintenanceMarginBps = 1_500;
    uint256 public liquidationPenaltyBps = 500;
    uint256 public maxLiquidationPortionBps = 5_000;
    uint256 public openPositionFeeBps;
    uint256 public closePositionFeeBps;
    uint256 public liquidityWithdrawalCooldown;
    uint256 public defaultTermDurationSeconds = 7 days;
    uint256 public collateralPriceUsd = 1e18;
    uint256 public collateralPriceUpdatedAt;
    uint256 public oracleHeartbeat = 1 hours;

    mapping(uint256 positionId => Position position) public positions;
    mapping(address user => uint256 amount) public collateralBalance;
    mapping(address user => uint256 amount) public lockedCollateral;
    mapping(address user => uint256 amount) public liquidityShares;
    mapping(address user => uint256 timestamp) public lastLiquidityDepositAt;
    mapping(bytes32 termId => TermMarket market) public termMarkets;
    mapping(bytes32 termId => uint256 timestamp) public termMarkRateUpdatedAt;
    mapping(address user => mapping(bytes32 termId => uint256[] positionIds)) private userTermPositionIds;
    mapping(address user => mapping(bytes32 termId => uint256 positionIdPlusOne)) private activePositionIds;

    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event SettlementLiquiditySeeded(uint256 amount);
    event InsuranceFunded(uint256 amount);
    event LiquidityDeposited(address indexed user, uint256 assets, uint256 shares);
    event LiquidityWithdrawn(address indexed user, uint256 assets, uint256 shares);
    event TermConfigured(
        bytes32 indexed termId,
        uint256 baseRateBps,
        uint256 rateScalarBps,
        uint256 maturityTimestamp
    );
    event MarkRateUpdated(bytes32 indexed termId, uint256 markRateBps);
    event RiskParametersUpdated(
        uint256 initialMarginBps,
        uint256 maintenanceMarginBps,
        uint256 liquidationPenaltyBps,
        uint256 maxLiquidationPortionBps
    );
    event FeeParametersUpdated(
        uint256 openPositionFeeBps,
        uint256 closePositionFeeBps,
        uint256 liquidityWithdrawalCooldown
    );
    event CollateralPriceUpdated(uint256 priceUsd, uint256 updatedAt);
    event OracleHeartbeatUpdated(uint256 oracleHeartbeat);
    event DefaultTermDurationUpdated(uint256 durationSeconds);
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
    event PositionLiquidated(
        uint256 indexed positionId,
        address indexed liquidator,
        uint256 closedNotional,
        uint256 markRateBps,
        int256 pnl,
        uint256 penaltyAmount,
        uint256 remainingNotional
    );
    event PositionReduced(
        uint256 indexed positionId,
        address indexed user,
        uint256 closedNotional,
        uint256 markRateBps,
        int256 pnl,
        uint256 remainingNotional
    );

    constructor(address liToken_, address settlementIndex_, address initialAdmin) {
        if (liToken_ == address(0) || settlementIndex_ == address(0) || initialAdmin == address(0)) {
            revert ZeroAddress();
        }

        liToken = IERC20(liToken_);
        settlementIndex = SettlementIndex(settlementIndex_);

        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(TREASURY_ROLE, initialAdmin);
        _grantRole(RISK_MANAGER_ROLE, initialAdmin);
        _grantRole(TERM_MANAGER_ROLE, initialAdmin);
        _grantRole(MARK_RATE_ORACLE_ROLE, initialAdmin);
        collateralPriceUpdatedAt = block.timestamp;
    }

    function availableCollateral(address user) public view returns (uint256) {
        return collateralBalance[user] - lockedCollateral[user];
    }

    function depositCollateral(uint256 amount) external {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        collateralBalance[msg.sender] += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function convertToLiquidityShares(uint256 assets) public view returns (uint256) {
        if (assets == 0) {
            return 0;
        }
        if (totalLiquidityShares == 0 || lpLiquidityAssets == 0) {
            return assets;
        }
        return (assets * totalLiquidityShares) / lpLiquidityAssets;
    }

    function convertToLiquidityAssets(uint256 shares) public view returns (uint256) {
        if (shares == 0) {
            return 0;
        }
        if (totalLiquidityShares == 0 || lpLiquidityAssets == 0) {
            return shares;
        }
        return (shares * lpLiquidityAssets) / totalLiquidityShares;
    }

    function depositLiquidity(uint256 assets) external returns (uint256 shares) {
        if (assets == 0) {
            revert InvalidLiquidityAmount();
        }

        shares = convertToLiquidityShares(assets);
        if (shares == 0) {
            revert InvalidLiquidityAmount();
        }

        liToken.safeTransferFrom(msg.sender, address(this), assets);
        lpLiquidityAssets += assets;
        totalLiquidityShares += shares;
        liquidityShares[msg.sender] += shares;
        lastLiquidityDepositAt[msg.sender] = block.timestamp;

        emit LiquidityDeposited(msg.sender, assets, shares);
    }

    function withdrawLiquidity(uint256 shares) external returns (uint256 assets) {
        if (shares == 0) {
            revert InvalidLiquidityAmount();
        }
        if (shares > liquidityShares[msg.sender]) {
            revert InsufficientLiquidityShares();
        }
        if (totalOpenInterest > 0) {
            revert LiquidityWithdrawalLocked();
        }
        if (block.timestamp < lastLiquidityDepositAt[msg.sender] + liquidityWithdrawalCooldown) {
            revert LiquidityWithdrawalCooldownActive();
        }

        assets = convertToLiquidityAssets(shares);
        liquidityShares[msg.sender] -= shares;
        totalLiquidityShares -= shares;
        lpLiquidityAssets -= assets;
        liToken.safeTransfer(msg.sender, assets);

        emit LiquidityWithdrawn(msg.sender, assets, shares);
    }

    function withdrawCollateral(uint256 amount) external {
        if (availableCollateral(msg.sender) < amount) {
            revert InsufficientAvailableCollateral();
        }

        collateralBalance[msg.sender] -= amount;
        liToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function seedSettlementLiquidity(uint256 amount) external onlyRole(TREASURY_ROLE) {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        settlementLiquidity += amount;
        emit SettlementLiquiditySeeded(amount);
    }

    function fundInsurance(uint256 amount) external onlyRole(TREASURY_ROLE) {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        insuranceFundBalance += amount;
        emit InsuranceFunded(amount);
    }

    function setRiskParameters(
        uint256 initialMarginBps_,
        uint256 maintenanceMarginBps_,
        uint256 liquidationPenaltyBps_,
        uint256 maxLiquidationPortionBps_
    ) external onlyRole(RISK_MANAGER_ROLE) {
        if (
            initialMarginBps_ < maintenanceMarginBps_ || initialMarginBps_ > BPS || maintenanceMarginBps_ > BPS
                || liquidationPenaltyBps_ > BPS || maxLiquidationPortionBps_ == 0 || maxLiquidationPortionBps_ > BPS
        ) {
            revert InvalidRiskParameters();
        }

        initialMarginBps = initialMarginBps_;
        maintenanceMarginBps = maintenanceMarginBps_;
        liquidationPenaltyBps = liquidationPenaltyBps_;
        maxLiquidationPortionBps = maxLiquidationPortionBps_;

        emit RiskParametersUpdated(
            initialMarginBps_,
            maintenanceMarginBps_,
            liquidationPenaltyBps_,
            maxLiquidationPortionBps_
        );
    }

    function setFeeParameters(
        uint256 openPositionFeeBps_,
        uint256 closePositionFeeBps_,
        uint256 liquidityWithdrawalCooldown_
    ) external onlyRole(RISK_MANAGER_ROLE) {
        openPositionFeeBps = openPositionFeeBps_;
        closePositionFeeBps = closePositionFeeBps_;
        liquidityWithdrawalCooldown = liquidityWithdrawalCooldown_;

        emit FeeParametersUpdated(
            openPositionFeeBps_,
            closePositionFeeBps_,
            liquidityWithdrawalCooldown_
        );
    }

    function setOracleHeartbeat(uint256 oracleHeartbeat_) external onlyRole(RISK_MANAGER_ROLE) {
        if (oracleHeartbeat_ == 0) {
            revert InvalidOracleValue();
        }
        oracleHeartbeat = oracleHeartbeat_;
        emit OracleHeartbeatUpdated(oracleHeartbeat_);
    }

    function setDefaultTermDuration(uint256 durationSeconds_) external onlyRole(TERM_MANAGER_ROLE) {
        if (durationSeconds_ == 0) {
            revert InvalidOracleValue();
        }
        defaultTermDurationSeconds = durationSeconds_;
        emit DefaultTermDurationUpdated(durationSeconds_);
    }

    function configureTerm(
        bytes32 termId,
        uint256 baseRateBps,
        uint256 rateScalarBps
    ) external onlyRole(TERM_MANAGER_ROLE) {
        _configureTerm(termId, baseRateBps, rateScalarBps, 0);
    }

    function configureTermWithMaturity(
        bytes32 termId,
        uint256 baseRateBps,
        uint256 rateScalarBps,
        uint256 maturityTimestamp
    ) external onlyRole(TERM_MANAGER_ROLE) {
        _configureTerm(termId, baseRateBps, rateScalarBps, maturityTimestamp);
    }

    function updateMarkRate(bytes32 termId, uint256 markRateBps) external onlyRole(MARK_RATE_ORACLE_ROLE) {
        TermMarket storage termMarket = termMarkets[termId];
        if (!termMarket.isConfigured) {
            revert TermNotConfigured();
        }

        termMarket.markRateBps = markRateBps;
        termMarket.hasMarkRate = true;
        termMarkRateUpdatedAt[termId] = block.timestamp;

        emit MarkRateUpdated(termId, markRateBps);
    }

    function updateCollateralPriceUsd(uint256 collateralPriceUsd_) external onlyRole(MARK_RATE_ORACLE_ROLE) {
        if (collateralPriceUsd_ == 0) {
            revert InvalidOracleValue();
        }
        collateralPriceUsd = collateralPriceUsd_;
        collateralPriceUpdatedAt = block.timestamp;
        emit CollateralPriceUpdated(collateralPriceUsd_, block.timestamp);
    }

    function reducePosition(uint256 positionId, uint256 closeNotional) external {
        _reducePosition(positionId, closeNotional, msg.sender);
    }

    function closePosition(uint256 positionId) external {
        Position storage position = positions[positionId];
        if (position.owner == address(0)) {
            revert InvalidPosition();
        }

        _reducePosition(positionId, position.notional, msg.sender);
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

        uint256 effectiveLiquidity = lpLiquidityAssets + settlementLiquidity + insuranceFundBalance;
        if (effectiveLiquidity == 0) {
            effectiveLiquidity = 1;
        }

        int256 curveShiftBps = _roundSignedRateShift(
            int256(termMarket.rateScalarBps) * postTradeSkew,
            effectiveLiquidity
        );
        int256 quotedRateBps = int256(termMarket.baseRateBps) + curveShiftBps;
        if (quotedRateBps <= 0) {
            return 0;
        }

        return uint256(quotedRateBps);
    }

    function getAccountHealth(address user, bytes32 termId)
        public
        view
        returns (int256 equity, uint256 marginRatioBps, bool isLiquidatable)
    {
        TermMarket memory termMarket = termMarkets[termId];
        if (!termMarket.hasMarkRate) {
            revert MarkRateNotAvailable();
        }
        _requireFreshOracleData(termId);

        uint256[] storage positionIds = userTermPositionIds[user][termId];
        uint256 totalNotional;
        int256 unrealizedPnl;

        for (uint256 i = 0; i < positionIds.length; i++) {
            Position storage position = positions[positionIds[i]];
            if (position.settled) {
                continue;
            }

            totalNotional += position.notional;
            unrealizedPnl += _getMarkedPnl(position, termMarket.markRateBps);
        }

        uint256 priceUsd = collateralPriceUsd;
        uint256 collateralValueUsd = (collateralBalance[user] * priceUsd) / 1e18;
        int256 unrealizedPnlUsd = (unrealizedPnl * int256(priceUsd)) / 1e18;

        equity = int256(collateralValueUsd) + unrealizedPnlUsd;
        if (totalNotional == 0) {
            return (equity, 0, false);
        }

        uint256 totalNotionalUsd = (totalNotional * priceUsd) / 1e18;
        if (equity <= 0) {
            return (equity, 0, true);
        }

        marginRatioBps = (uint256(equity) * BPS) / totalNotionalUsd;
        isLiquidatable = marginRatioBps < maintenanceMarginBps;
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

    function liquidatePosition(uint256 positionId, uint256 closeNotional) external {
        Position storage position = positions[positionId];
        if (position.owner == address(0)) {
            revert InvalidPosition();
        }
        if (position.settled) {
            revert AlreadySettled();
        }
        if (closeNotional == 0 || closeNotional > position.notional) {
            revert InvalidLiquidationSize();
        }
        if ((closeNotional * BPS) / position.notional > maxLiquidationPortionBps) {
            revert InvalidLiquidationSize();
        }

        (, , bool isLiquidatable) = getAccountHealth(position.owner, position.termId);
        if (!isLiquidatable) {
            revert PositionNotLiquidatable();
        }

        TermMarket storage termMarket = termMarkets[position.termId];
        uint256 markRateBps = termMarket.markRateBps;
        uint256 collateralShare = (position.collateralAmount * closeNotional) / position.notional;
        int256 signedPnl = _getMarkedPnlForSlice(position, markRateBps, closeNotional);
        _applyLiquidationPnl(position.owner, signedPnl);
        uint256 collectiblePenalty = _collectLiquidationPenalty(
            position.owner,
            collateralShare,
            msg.sender
        );

        lockedCollateral[position.owner] -= collateralShare;
        position.collateralAmount -= collateralShare;
        position.notional -= closeNotional;

        if (position.side == Side.LongYield) {
            termMarket.longOpenInterest -= closeNotional;
        } else {
            termMarket.shortOpenInterest -= closeNotional;
        }
        totalOpenInterest -= closeNotional;

        if (position.notional == 0) {
            position.settled = true;
            _clearActivePosition(position);
        }

        emit PositionLiquidated(
            positionId,
            msg.sender,
            closeNotional,
            markRateBps,
            signedPnl,
            collectiblePenalty,
            position.notional
        );
    }

    function settlePosition(uint256 positionId) external {
        Position storage position = positions[positionId];
        if (position.owner == address(0)) {
            revert InvalidPosition();
        }
        if (position.settled) {
            revert AlreadySettled();
        }

        TermMarket memory termMarket = termMarkets[position.termId];
        if (termMarket.maturityTimestamp != 0 && block.timestamp < termMarket.maturityTimestamp) {
            revert TermNotMatured();
        }

        (uint256 realizedRateBps,, bool isSet) = settlementIndex.getSettlement(position.termId);
        if (!isSet) {
            revert SettlementNotAvailable();
        }

        position.settled = true;
        _clearActivePosition(position);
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

        uint256 pnlMagnitude = _scaledPnlMagnitude(
            position.notional,
            rateDeltaBps,
            _termDurationSeconds(termMarkets[position.termId])
        );
        bool userWins = (position.side == Side.LongYield && longWins)
            || (position.side == Side.ShortYield && !longWins);

        int256 signedPnl;
        if (userWins && pnlMagnitude > 0) {
            _allocatePositivePnl(pnlMagnitude);
            collateralBalance[position.owner] += pnlMagnitude;
            signedPnl = int256(pnlMagnitude);
        } else if (!userWins && pnlMagnitude > 0) {
            uint256 loss = pnlMagnitude > position.collateralAmount
                ? position.collateralAmount
                : pnlMagnitude;
            collateralBalance[position.owner] -= loss;
            _allocateNegativePnl(loss);
            signedPnl = -int256(loss);
        }
        if (position.side == Side.LongYield) {
            termMarkets[position.termId].longOpenInterest -= position.notional;
        } else {
            termMarkets[position.termId].shortOpenInterest -= position.notional;
        }
        totalOpenInterest -= position.notional;

        emit PositionSettled(positionId, position.owner, signedPnl, realizedRateBps);
    }

    function _openPosition(
        bytes32 termId,
        Side side,
        uint256 collateralAmount,
        uint256 notional,
        uint256 rateLimitBps
    ) internal returns (uint256 positionId) {
        uint256 minimumInitialMargin = (notional * initialMarginBps) / BPS;
        if (collateralAmount < minimumInitialMargin) {
            revert InitialMarginTooLow();
        }

        uint256 feeAmount = (notional * openPositionFeeBps) / BPS;
        if (availableCollateral(msg.sender) < collateralAmount + feeAmount) {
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
        if (_isTermMatured(termMarket)) {
            revert TermMatured();
        }

        if (feeAmount > 0) {
            collateralBalance[msg.sender] -= feeAmount;
            _allocateNegativePnl(feeAmount);
        }
        positionId = _activePositionId(msg.sender, termId);

        if (_hasActivePosition(msg.sender, termId)) {
            Position storage position = positions[positionId];
            if (position.side == side) {
                _mergeSameSidePosition(position, termMarket, side, collateralAmount, notional, fixedRateBps);
            } else {
                _netOppositePosition(position, termMarket, side, collateralAmount, notional, fixedRateBps);
            }
        } else {
            positionId = nextPositionId++;
            positions[positionId] = Position({
                owner: msg.sender,
                termId: termId,
                side: side,
                collateralAmount: collateralAmount,
                notional: notional,
                fixedRateBps: fixedRateBps,
                settled: false
            });
            userTermPositionIds[msg.sender][termId].push(positionId);
            activePositionIds[msg.sender][termId] = positionId + 1;
            lockedCollateral[msg.sender] += collateralAmount;

            if (side == Side.LongYield) {
                termMarket.longOpenInterest += notional;
            } else {
                termMarket.shortOpenInterest += notional;
            }
            totalOpenInterest += notional;
        }

        emit PositionOpened(
            positionId,
            msg.sender,
            termId,
            positions[positionId].side,
            positions[positionId].collateralAmount,
            positions[positionId].notional,
            positions[positionId].fixedRateBps
        );
    }

    function _getMarkedPnl(Position storage position, uint256 markRateBps) internal view returns (int256) {
        return _getMarkedPnlForSlice(position, markRateBps, position.notional);
    }

    function _mergeSameSidePosition(
        Position storage position,
        TermMarket storage termMarket,
        Side side,
        uint256 collateralAmount,
        uint256 notional,
        uint256 fixedRateBps
    ) internal {
        uint256 existingNotional = position.notional;
        uint256 mergedNotional = existingNotional + notional;
        position.fixedRateBps =
            ((position.fixedRateBps * existingNotional) + (fixedRateBps * notional)) / mergedNotional;
        position.notional = mergedNotional;
        position.collateralAmount += collateralAmount;
        lockedCollateral[msg.sender] += collateralAmount;

        if (side == Side.LongYield) {
            termMarket.longOpenInterest += notional;
        } else {
            termMarket.shortOpenInterest += notional;
        }
        totalOpenInterest += notional;
    }

    function _netOppositePosition(
        Position storage position,
        TermMarket storage termMarket,
        Side side,
        uint256 collateralAmount,
        uint256 notional,
        uint256 fixedRateBps
    ) internal {
        uint256 existingNotional = position.notional;
        uint256 offsetNotional = existingNotional > notional ? notional : existingNotional;
        uint256 unlockedCollateral = (position.collateralAmount * offsetNotional) / existingNotional;
        uint256 remainingExistingNotional = existingNotional - offsetNotional;
        uint256 residualIncomingNotional = notional - offsetNotional;
        uint256 remainingLockedCollateral = lockedCollateral[msg.sender] - unlockedCollateral;

        int256 signedPnl = _getNettedPnl(position, fixedRateBps, offsetNotional);
        if (residualIncomingNotional > 0) {
            remainingLockedCollateral += collateralAmount;
        }
        _applyNettedPnl(msg.sender, signedPnl, remainingLockedCollateral);
        lockedCollateral[msg.sender] = remainingLockedCollateral;

        if (position.side == Side.LongYield) {
            termMarket.longOpenInterest -= offsetNotional;
        } else {
            termMarket.shortOpenInterest -= offsetNotional;
        }
        totalOpenInterest -= offsetNotional;

        if (remainingExistingNotional > 0) {
            position.notional = remainingExistingNotional;
            position.collateralAmount -= unlockedCollateral;
            return;
        }

        if (residualIncomingNotional > 0) {
            position.side = side;
            position.fixedRateBps = fixedRateBps;
            position.notional = residualIncomingNotional;
            position.collateralAmount = collateralAmount;

            if (side == Side.LongYield) {
                termMarket.longOpenInterest += residualIncomingNotional;
            } else {
                termMarket.shortOpenInterest += residualIncomingNotional;
            }
            totalOpenInterest += residualIncomingNotional;
            return;
        }

        position.notional = 0;
        position.collateralAmount = 0;
        position.settled = true;
        _clearActivePosition(position);
    }

    function _getMarkedPnlForSlice(
        Position storage position,
        uint256 markRateBps,
        uint256 sliceNotional
    ) internal view returns (int256) {
        int256 rateDelta;
        if (position.side == Side.LongYield) {
            rateDelta = int256(markRateBps) - int256(position.fixedRateBps);
        } else {
            rateDelta = int256(position.fixedRateBps) - int256(markRateBps);
        }

        uint256 pnlMagnitude = _scaledPnlMagnitude(
            sliceNotional,
            _abs(rateDelta),
            _termDurationSeconds(termMarkets[position.termId])
        );
        return rateDelta >= 0 ? int256(pnlMagnitude) : -int256(pnlMagnitude);
    }

    function _applyLiquidationPnl(address owner_, int256 signedPnl) internal {
        if (signedPnl > 0) {
            _allocatePositivePnl(uint256(signedPnl));
            collateralBalance[owner_] += uint256(signedPnl);
            return;
        }

        if (signedPnl >= 0) {
            return;
        }

        uint256 loss = uint256(-signedPnl);
        uint256 absorbedLoss = loss > collateralBalance[owner_] ? collateralBalance[owner_] : loss;

        collateralBalance[owner_] -= absorbedLoss;
        _allocateNegativePnl(absorbedLoss);

        uint256 shortfall = loss - absorbedLoss;
        if (shortfall == 0) {
            return;
        }

        uint256 coveredByInsurance = shortfall > insuranceFundBalance
            ? insuranceFundBalance
            : shortfall;
        insuranceFundBalance -= coveredByInsurance;
        settlementLiquidity += coveredByInsurance;
    }

    function _collectLiquidationPenalty(
        address owner_,
        uint256 collateralShare,
        address liquidator
    ) internal returns (uint256 collectiblePenalty) {
        uint256 penaltyAmount = (collateralShare * liquidationPenaltyBps) / BPS;
        collectiblePenalty = penaltyAmount > collateralBalance[owner_]
            ? collateralBalance[owner_]
            : penaltyAmount;
        collateralBalance[owner_] -= collectiblePenalty;

        uint256 liquidatorReward = collectiblePenalty / 2;
        uint256 insuranceTopUp = collectiblePenalty - liquidatorReward;
        insuranceFundBalance += insuranceTopUp;
        if (liquidatorReward > 0) {
            liToken.safeTransfer(liquidator, liquidatorReward);
        }
    }

    function _allocatePositivePnl(uint256 amount) internal {
        uint256 lpShare = amount > lpLiquidityAssets ? lpLiquidityAssets : amount;
        lpLiquidityAssets -= lpShare;

        uint256 protocolShare = amount - lpShare;
        uint256 settlementShare = protocolShare > settlementLiquidity ? settlementLiquidity : protocolShare;
        settlementLiquidity -= settlementShare;

        uint256 insuranceShare = protocolShare - settlementShare;
        if (insuranceShare > insuranceFundBalance) {
            revert InsufficientSettlementLiquidity();
        }
        insuranceFundBalance -= insuranceShare;
    }

    function _allocateNegativePnl(uint256 amount) internal {
        if (amount == 0) {
            return;
        }

        if (totalLiquidityShares > 0 && lpLiquidityAssets > 0) {
            lpLiquidityAssets += amount;
            return;
        }

        settlementLiquidity += amount;
    }

    function _configureTerm(
        bytes32 termId,
        uint256 baseRateBps,
        uint256 rateScalarBps,
        uint256 maturityTimestamp
    ) internal {
        TermMarket storage termMarket = termMarkets[termId];
        termMarket.baseRateBps = baseRateBps;
        termMarket.rateScalarBps = rateScalarBps;
        termMarket.maturityTimestamp = maturityTimestamp;
        termMarket.durationSeconds = defaultTermDurationSeconds;
        termMarket.isConfigured = true;

        emit TermConfigured(termId, baseRateBps, rateScalarBps, maturityTimestamp);
    }

    function _reducePosition(uint256 positionId, uint256 closeNotional, address caller) internal {
        Position storage position = positions[positionId];
        if (position.owner == address(0)) {
            revert InvalidPosition();
        }
        if (position.owner != caller) {
            revert NotPositionOwner();
        }
        if (position.settled) {
            revert AlreadySettled();
        }
        if (closeNotional == 0 || closeNotional > position.notional) {
            revert InvalidReductionSize();
        }

        TermMarket storage termMarket = termMarkets[position.termId];
        if (_isTermMatured(termMarket)) {
            revert TermMatured();
        }
        if (!termMarket.hasMarkRate) {
            revert MarkRateNotAvailable();
        }
        _requireFreshOracleData(position.termId);

        uint256 markRateBps = termMarket.markRateBps;
        uint256 collateralShare = (position.collateralAmount * closeNotional) / position.notional;
        uint256 remainingLockedCollateral = lockedCollateral[position.owner] - collateralShare;
        uint256 feeAmount = (closeNotional * closePositionFeeBps) / BPS;
        if (feeAmount > 0 && feeAmount > collateralBalance[position.owner] - remainingLockedCollateral) {
            revert InsufficientAvailableCollateral();
        }
        int256 signedPnl = _getMarkedPnlForSlice(position, markRateBps, closeNotional);

        if (signedPnl > 0) {
            _allocatePositivePnl(uint256(signedPnl));
            collateralBalance[position.owner] += uint256(signedPnl);
        } else if (signedPnl < 0) {
            uint256 loss = uint256(-signedPnl);
            if (loss > collateralBalance[position.owner] - remainingLockedCollateral) {
                revert InsufficientCollateralForReduction();
            }

            collateralBalance[position.owner] -= loss;
            _allocateNegativePnl(loss);
        }

        if (feeAmount > 0) {
            collateralBalance[position.owner] -= feeAmount;
            _allocateNegativePnl(feeAmount);
        }

        lockedCollateral[position.owner] -= collateralShare;
        position.collateralAmount -= collateralShare;
        position.notional -= closeNotional;

        if (position.side == Side.LongYield) {
            termMarket.longOpenInterest -= closeNotional;
        } else {
            termMarket.shortOpenInterest -= closeNotional;
        }
        totalOpenInterest -= closeNotional;

        if (position.notional == 0) {
            position.settled = true;
            _clearActivePosition(position);
        }

        emit PositionReduced(
            positionId,
            position.owner,
            closeNotional,
            markRateBps,
            signedPnl,
            position.notional
        );
    }

    function _isTermMatured(TermMarket storage termMarket) internal view returns (bool) {
        return termMarket.maturityTimestamp != 0 && block.timestamp >= termMarket.maturityTimestamp;
    }

    function _hasActivePosition(address user, bytes32 termId) internal view returns (bool) {
        return activePositionIds[user][termId] != 0;
    }

    function _activePositionId(address user, bytes32 termId) internal view returns (uint256) {
        uint256 stored = activePositionIds[user][termId];
        return stored == 0 ? type(uint256).max : stored - 1;
    }

    function _clearActivePosition(Position storage position) internal {
        activePositionIds[position.owner][position.termId] = 0;
    }

    function _getNettedPnl(
        Position storage position,
        uint256 incomingFixedRateBps,
        uint256 offsetNotional
    ) internal view returns (int256) {
        int256 rateDelta;
        if (position.side == Side.LongYield) {
            rateDelta = int256(incomingFixedRateBps) - int256(position.fixedRateBps);
        } else {
            rateDelta = int256(position.fixedRateBps) - int256(incomingFixedRateBps);
        }

        uint256 pnlMagnitude = _scaledPnlMagnitude(
            offsetNotional,
            _abs(rateDelta),
            _termDurationSeconds(termMarkets[position.termId])
        );
        return rateDelta >= 0 ? int256(pnlMagnitude) : -int256(pnlMagnitude);
    }

    function _applyNettedPnl(address owner_, int256 signedPnl, uint256 remainingLockedCollateral) internal {
        if (signedPnl > 0) {
            _allocatePositivePnl(uint256(signedPnl));
            collateralBalance[owner_] += uint256(signedPnl);
            return;
        }

        if (signedPnl >= 0) {
            return;
        }

        uint256 loss = uint256(-signedPnl);
        if (loss > collateralBalance[owner_] - remainingLockedCollateral) {
            revert InsufficientCollateralForReduction();
        }

        collateralBalance[owner_] -= loss;
        _allocateNegativePnl(loss);
    }

    function _requireFreshOracleData(bytes32 termId) internal view {
        uint256 heartbeat = oracleHeartbeat;
        if (block.timestamp > collateralPriceUpdatedAt + heartbeat) {
            revert OracleDataStale();
        }
        if (block.timestamp > termMarkRateUpdatedAt[termId] + heartbeat) {
            revert OracleDataStale();
        }
    }

    function _roundSignedRateShift(int256 numerator, uint256 denominator) internal pure returns (int256) {
        if (numerator == 0) {
            return 0;
        }

        int256 signedDenominator = int256(denominator);
        int256 quotient = numerator / signedDenominator;
        int256 remainder = numerator % signedDenominator;
        if (remainder == 0) {
            return quotient;
        }

        uint256 absRemainder = uint256(remainder > 0 ? remainder : -remainder);
        if (absRemainder * 2 >= denominator) {
            return quotient + (numerator > 0 ? int256(1) : int256(-1));
        }

        return quotient;
    }

    function _scaledPnlMagnitude(
        uint256 notional,
        uint256 rateDeltaBps,
        uint256 termDurationSeconds
    ) internal pure returns (uint256) {
        if (notional == 0 || rateDeltaBps == 0 || termDurationSeconds == 0) {
            return 0;
        }

        return Math.mulDiv(notional, rateDeltaBps * termDurationSeconds, BPS * YEAR_SECONDS);
    }

    function _termDurationSeconds(TermMarket storage termMarket) internal view returns (uint256) {
        return termMarket.durationSeconds == 0 ? defaultTermDurationSeconds : termMarket.durationSeconds;
    }

    function _abs(int256 value) internal pure returns (uint256) {
        return uint256(value >= 0 ? value : -value);
    }
}
