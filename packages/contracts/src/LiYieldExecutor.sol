// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title LiYieldExecutor
/// @notice On-chain executor that receives assets from LiYieldVault and routes them
///         into LI.FI Earn vaults via the LI.FI Composer. Eliminates the EOA custody
///         risk: funds are never held by a private key, only by this contract.
///
/// Deployment flow:
///   1. Deploy with immutable `vault` + KEEPER_ROLE for the keeper
///   2. Call vault.setTreasuryRecipient(address(this), true) with TREASURY_ROLE
///   3. Preferred: keeper calls vault.deployToTargetWithPositionAndExecute{value: ...}(..., lifiCalldata)
///      → one atomic tx: vault → executor → LI.FI (native `value` from the quote is forwarded to the router)
///   4. Optional: `execute` when assets are already held here (recovery / legacy); attach the same `msg.value` as LI.FI expects
contract LiYieldExecutor is AccessControl {
    using SafeERC20 for IERC20;

    bytes32 public constant KEEPER_ROLE = keccak256("KEEPER_ROLE");

    /// @notice Vault that may atomically transfer assets then invoke `executeFromVault`
    address public immutable vault;

    /// @notice The LI.FI Diamond/Composer router that executes cross-chain swaps and deposits
    address public immutable lifiRouter;

    /// @notice Approved target tokens that this executor may route (e.g. USDC)
    mapping(address token => bool approved) public approvedTokens;

    event Executed(address indexed token, uint256 amount, bytes32 indexed targetId);
    event TokenApprovalSet(address indexed token, bool approved);
    event TokensRecovered(address indexed token, address indexed to, uint256 amount);

    error TokenNotApproved(address token);
    error LifiCallFailed();
    error ZeroAddress();
    error ZeroAmount();
    error OnlyVault();

    constructor(address admin, address keeper, address vault_, address lifiRouter_, address[] memory tokens) {
        if (admin == address(0) || keeper == address(0) || vault_ == address(0) || lifiRouter_ == address(0)) {
            revert ZeroAddress();
        }

        vault = vault_;
        lifiRouter = lifiRouter_;

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(KEEPER_ROLE, keeper);

        for (uint256 i = 0; i < tokens.length; i++) {
            approvedTokens[tokens[i]] = true;
            emit TokenApprovalSet(tokens[i], true);
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Keeper actions
    // ─────────────────────────────────────────────────────────────

    /// @notice Execute a LI.FI routing call with funds already held by this contract.
    /// @dev    The keeper constructs `lifiCalldata` off-chain from the LI.FI SDK/API quote.
    ///         Only KEEPER_ROLE may call this, so the routing target is still gated by a
    ///         trusted party — but the funds are never exposed to an EOA private key.
    /// @param token       ERC-20 asset to route (must be in approvedTokens)
    /// @param amount      Amount to approve to lifiRouter for this call
    /// @param targetId    Informational: mirrors the targetId used in vault.deployToTargetWithPosition
    /// @param lifiCalldata ABI-encoded calldata for the LI.FI Diamond, generated from SDK quote
    function execute(
        address token,
        uint256 amount,
        bytes32 targetId,
        bytes calldata lifiCalldata
    ) external payable onlyRole(KEEPER_ROLE) {
        _routeToLifi(token, amount, targetId, lifiCalldata);
    }

    /// @notice Called only by the LiYieldVault during `deployToTargetWithPositionAndExecute`.
    function executeFromVault(
        address token,
        uint256 amount,
        bytes32 targetId,
        bytes calldata lifiCalldata
    ) external payable {
        if (msg.sender != vault) revert OnlyVault();
        _routeToLifi(token, amount, targetId, lifiCalldata);
    }

    function _routeToLifi(address token, uint256 amount, bytes32 targetId, bytes calldata lifiCalldata) internal {
        if (!approvedTokens[token]) revert TokenNotApproved(token);
        if (amount == 0) revert ZeroAmount();

        IERC20(token).forceApprove(lifiRouter, amount);

        (bool ok,) = lifiRouter.call{value: msg.value}(lifiCalldata);
        if (!ok) revert LifiCallFailed();

        IERC20(token).forceApprove(lifiRouter, 0);

        emit Executed(token, amount, targetId);
    }

    // ─────────────────────────────────────────────────────────────
    // Admin actions
    // ─────────────────────────────────────────────────────────────

    /// @notice Add or remove a token from the approved routing list
    function setApprovedToken(address token, bool approved) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (token == address(0)) revert ZeroAddress();
        approvedTokens[token] = approved;
        emit TokenApprovalSet(token, approved);
    }

    /// @notice Emergency recovery: sweep tokens stuck in this contract back to a safe address.
    ///         Intended for funds that failed to route (e.g. LI.FI call reverted after transfer).
    function recoverToken(address token, address to, uint256 amount)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (to == address(0)) revert ZeroAddress();
        IERC20(token).safeTransfer(to, amount);
        emit TokensRecovered(token, to, amount);
    }
}
