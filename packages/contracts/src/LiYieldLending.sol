// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title LiYieldLending
/// @notice Minimal collateralized lending: stake `liToken` (vault shares), borrow a stable asset. Replace fixed
///         `liTokenPrice` with an oracle before production.
contract LiYieldLending is Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable borrowAsset;
    IERC20 public immutable liToken;

    /// @notice Borrow-asset amount per 1e18 liToken (same decimals as borrow asset).
    uint256 public liTokenPrice;

    uint256 public constant BPS = 10_000;
    /// @notice Max borrow as fraction of collateral value (e.g. 7000 = 70%).
    uint256 public collateralFactorBps = 7000;

    mapping(address => uint256) public collateral;
    mapping(address => uint256) public debt;

    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, uint256 amount);
    event LiTokenPriceUpdated(uint256 newPrice);
    event CollateralFactorUpdated(uint256 newBps);

    error HealthFactorTooLow();
    error InsufficientLiquidity();
    error ZeroAddress();

    constructor(address borrowAsset_, address liToken_, address initialOwner, uint256 initialLiTokenPrice)
        Ownable(initialOwner)
    {
        if (borrowAsset_ == address(0) || liToken_ == address(0) || initialOwner == address(0)) revert ZeroAddress();
        borrowAsset = IERC20(borrowAsset_);
        liToken = IERC20(liToken_);
        liTokenPrice = initialLiTokenPrice;
    }

    function setLiTokenPrice(uint256 newPrice) external onlyOwner {
        liTokenPrice = newPrice;
        emit LiTokenPriceUpdated(newPrice);
    }

    function setCollateralFactorBps(uint256 newBps) external onlyOwner {
        require(newBps <= BPS, "factor");
        collateralFactorBps = newBps;
        emit CollateralFactorUpdated(newBps);
    }

    /// @notice Collateral value in borrow-asset units (floor).
    function collateralValue(address user) public view returns (uint256) {
        return Math.mulDiv(collateral[user], liTokenPrice, 1e18);
    }

    /// @notice Max additional borrow-asset amount user can take at current price and factor.
    function maxBorrow(address user) public view returns (uint256) {
        uint256 maxDebt = Math.mulDiv(collateralValue(user), collateralFactorBps, BPS);
        if (maxDebt <= debt[user]) return 0;
        return maxDebt - debt[user];
    }

    function depositCollateral(uint256 amount) external {
        liToken.safeTransferFrom(msg.sender, address(this), amount);
        collateral[msg.sender] += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function withdrawCollateral(uint256 amount) external {
        collateral[msg.sender] -= amount;
        if (!_isHealthy(msg.sender)) revert HealthFactorTooLow();
        liToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        debt[msg.sender] += amount;
        if (!_isHealthy(msg.sender)) revert HealthFactorTooLow();
        if (borrowAsset.balanceOf(address(this)) < amount) revert InsufficientLiquidity();
        borrowAsset.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount);
    }

    function repay(uint256 amount) external {
        borrowAsset.safeTransferFrom(msg.sender, address(this), amount);
        debt[msg.sender] -= amount;
        emit Repaid(msg.sender, amount);
    }

    function _isHealthy(address user) internal view returns (bool) {
        uint256 maxDebt = Math.mulDiv(collateralValue(user), collateralFactorBps, BPS);
        return debt[user] <= maxDebt;
    }

    /// @notice Owner seeds borrow liquidity (e.g. stablecoins for lenders).
    function seedBorrowLiquidity(uint256 amount) external onlyOwner {
        borrowAsset.safeTransferFrom(msg.sender, address(this), amount);
    }
}
