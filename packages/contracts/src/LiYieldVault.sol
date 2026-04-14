// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @notice Recipient hook used for atomic deploy: vault transfers assets then calls this in the same tx.
interface ILiYieldExecutorVaultHook {
    function executeFromVault(address token, uint256 amount, bytes32 targetId, bytes calldata lifiCalldata)
        external
        payable;
}

/// @title LiYieldVault
/// @notice ERC-4626 vault whose shares are the protocol `liToken`. Underlying assets are deposited here;
///         routing into external vaults via LI.FI Composer is expected to be executed by keepers or users off-chain.
contract LiYieldVault is ERC4626, AccessControl, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant KEEPER_ROLE = keccak256("KEEPER_ROLE");
    bytes32 public constant TREASURY_ROLE = keccak256("TREASURY_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant VALUATION_ORACLE_ROLE = keccak256("VALUATION_ORACLE_ROLE");
    bytes32 public constant FEE_MANAGER_ROLE = keccak256("FEE_MANAGER_ROLE");
    bytes32 public constant EMERGENCY_ROLE = keccak256("EMERGENCY_ROLE");

    uint256 public constant BPS = 10_000;
    uint256 public constant YEAR = 365 days;
    uint256 public constant MAX_MANAGEMENT_FEE_BPS = 2_000;

    enum ManagedPositionStatus {
        None,
        Active,
        Closed
    }

    enum RedeemRequestStatus {
        Pending,
        Fulfilled,
        Cancelled
    }

    struct RedeemRequest {
        address owner;
        address receiver;
        uint256 shares;
        uint256 requestedAt;
        RedeemRequestStatus status;
    }

    struct TargetPosition {
        uint256 deployedAssets;
        uint256 lastUpdated;
        bool exists;
    }

    struct ManagedPosition {
        bytes32 targetId;
        uint256 destinationChainId;
        address executor;
        bytes32 externalPositionId;
        uint256 principalAssets;
        uint256 reportedValue;
        uint256 openedAt;
        uint256 lastUpdated;
        ManagedPositionStatus status;
    }

    error ZeroAddress();
    error InvalidTarget();
    error InsufficientIdleAssets();
    error DeployedAssetsUnderflow();
    error TreasuryRecipientNotApproved();
    error InvalidPosition();
    error InvalidAmount();
    error InvalidFeeConfig();
    error EmergencyModeNotActive();
    error EmergencyModeActive();
    error NotRequestOwner();
    error RequestNotPending();

    uint256 public totalDeployedAssets;
    uint256 public nextManagedPositionId = 1;
    uint256 public managementFeeBps;
    uint256 public lastFeeAccruedAt;
    address public feeRecipient;
    bool public emergencyMode;

    uint256 public nextRedeemRequestId = 1;
    uint256 public totalPendingRedeemShares;
    mapping(uint256 requestId => RedeemRequest) public redeemRequests;
    uint256[] private _pendingRequestIds;
    mapping(uint256 requestId => uint256 index) private _pendingRequestIndex;

    mapping(bytes32 targetId => TargetPosition position) public targetPositions;
    mapping(uint256 positionId => ManagedPosition position) public managedPositions;
    mapping(bytes32 targetId => uint256[] positionIds) private targetManagedPositionIds;
    mapping(address recipient => bool approved) public approvedTreasuryRecipients;

    event AssetsDeployed(
        uint256 indexed positionId,
        bytes32 indexed targetId,
        address indexed recipient,
        uint256 amount,
        uint256 destinationChainId,
        bytes32 externalPositionId,
        uint256 targetDeployedAssets,
        uint256 totalDeployedAssets
    );
    event PositionDivestmentRecorded(
        uint256 indexed positionId,
        bytes32 indexed targetId,
        uint256 valueReduction,
        uint256 remainingPositionValue,
        uint256 totalDeployedAssets,
        bool closed
    );
    event DivestmentRecorded(
        bytes32 indexed targetId,
        uint256 amount,
        uint256 targetDeployedAssets,
        uint256 totalDeployedAssets,
        uint256 idleAssets
    );
    event TargetValueReported(
        bytes32 indexed targetId,
        uint256 previousValue,
        uint256 newValue,
        uint256 totalDeployedAssets
    );
    event PositionValueReported(
        uint256 indexed positionId,
        bytes32 indexed targetId,
        uint256 previousValue,
        uint256 newValue,
        uint256 totalDeployedAssets
    );
    event RedeemRequested(uint256 indexed requestId, address indexed owner, address indexed receiver, uint256 shares);
    event RedeemFulfilled(uint256 indexed requestId, address indexed receiver, uint256 shares, uint256 assets);
    event RedeemCancelled(uint256 indexed requestId, address indexed owner, uint256 shares);
    event TreasuryRecipientUpdated(address indexed recipient, bool approved);
    event FeeConfigUpdated(address indexed feeRecipient, uint256 managementFeeBps);
    event ManagementFeeAccrued(address indexed feeRecipient, uint256 feeAssets, uint256 feeShares);
    event EmergencyModeUpdated(bool active);
    event EmergencyIdleRedeemed(address indexed owner, address indexed receiver, uint256 shares, uint256 assets);

    constructor(IERC20 asset_, address initialAdmin)
        ERC20("LiYield Index Share", "liYIELD")
        ERC4626(asset_)
    {
        if (address(asset_) == address(0) || initialAdmin == address(0)) {
            revert ZeroAddress();
        }

        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(KEEPER_ROLE, initialAdmin);
        _grantRole(TREASURY_ROLE, initialAdmin);
        _grantRole(PAUSER_ROLE, initialAdmin);
        _grantRole(VALUATION_ORACLE_ROLE, initialAdmin);
        _grantRole(FEE_MANAGER_ROLE, initialAdmin);
        _grantRole(EMERGENCY_ROLE, initialAdmin);

        feeRecipient = initialAdmin;
        lastFeeAccruedAt = block.timestamp;
    }

    function totalAssets() public view override returns (uint256) {
        return availableIdleAssets() + totalDeployedAssets;
    }

    function totalManagedAssets() public view returns (uint256) {
        return totalAssets();
    }

    function availableIdleAssets() public view returns (uint256) {
        return IERC20(asset()).balanceOf(address(this));
    }

    /// @notice Idle assets not reserved for pending redeem requests.
    function freeIdleAssets() public view returns (uint256) {
        uint256 idle = availableIdleAssets();
        uint256 reserved = pendingRedeemAssetsNeeded();
        return idle > reserved ? idle - reserved : 0;
    }

    /// @notice Total assets needed to fulfill all pending redeem requests at current NAV.
    function pendingRedeemAssetsNeeded() public view returns (uint256) {
        return convertToAssets(totalPendingRedeemShares);
    }

    /// @notice Returns all currently pending redeem request IDs.
    function getPendingRedeemRequestIds() external view returns (uint256[] memory) {
        return _pendingRequestIds;
    }

    function deployedAssets(bytes32 targetId) public view returns (uint256) {
        return targetPositions[targetId].deployedAssets;
    }

    function getTargetManagedPositionIds(bytes32 targetId) external view returns (uint256[] memory) {
        return targetManagedPositionIds[targetId];
    }

    function setTreasuryRecipient(address recipient, bool approved) external onlyRole(TREASURY_ROLE) {
        if (recipient == address(0)) {
            revert ZeroAddress();
        }
        approvedTreasuryRecipients[recipient] = approved;
        emit TreasuryRecipientUpdated(recipient, approved);
    }

    function setFeeConfig(address feeRecipient_, uint256 managementFeeBps_) external onlyRole(FEE_MANAGER_ROLE) {
        if (feeRecipient_ == address(0) || managementFeeBps_ > MAX_MANAGEMENT_FEE_BPS) {
            revert InvalidFeeConfig();
        }

        accrueManagementFee();
        feeRecipient = feeRecipient_;
        managementFeeBps = managementFeeBps_;
        emit FeeConfigUpdated(feeRecipient_, managementFeeBps_);
    }

    function accruedManagementFeeAssets() public view returns (uint256) {
        if (managementFeeBps == 0 || totalSupply() == 0) {
            return 0;
        }

        uint256 elapsed = block.timestamp - lastFeeAccruedAt;
        return (totalAssets() * managementFeeBps * elapsed) / (BPS * YEAR);
    }

    function accrueManagementFee() public returns (uint256 feeShares) {
        uint256 feeAssets = accruedManagementFeeAssets();
        if (feeAssets == 0) {
            return 0;
        }

        feeShares = convertToShares(feeAssets);
        lastFeeAccruedAt = block.timestamp;
        if (feeShares == 0) {
            return 0;
        }

        _mint(feeRecipient, feeShares);
        emit ManagementFeeAccrued(feeRecipient, feeAssets, feeShares);
    }

    function maxDeposit(address receiver) public view override returns (uint256) {
        if (paused()) return 0;
        return super.maxDeposit(receiver);
    }

    function maxMint(address receiver) public view override returns (uint256) {
        if (paused()) return 0;
        return super.maxMint(receiver);
    }

    function maxWithdraw(address owner) public view override returns (uint256) {
        if (paused()) return 0;
        uint256 ownerAssets = super.maxWithdraw(owner);
        uint256 freeIdle = freeIdleAssets();
        return ownerAssets < freeIdle ? ownerAssets : freeIdle;
    }

    function maxRedeem(address owner) public view override returns (uint256) {
        if (paused()) return 0;
        uint256 ownerShares = super.maxRedeem(owner);
        uint256 freeShares = convertToShares(freeIdleAssets());
        return ownerShares < freeShares ? ownerShares : freeShares;
    }

    function deposit(uint256 assets, address receiver) public override whenNotPaused returns (uint256) {
        if (emergencyMode) {
            revert EmergencyModeActive();
        }
        accrueManagementFee();
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver) public override whenNotPaused returns (uint256) {
        if (emergencyMode) {
            revert EmergencyModeActive();
        }
        accrueManagementFee();
        return super.mint(shares, receiver);
    }

    function withdraw(uint256 assets, address receiver, address owner) public override whenNotPaused returns (uint256) {
        if (emergencyMode) {
            revert EmergencyModeActive();
        }
        accrueManagementFee();
        return super.withdraw(assets, receiver, owner);
    }

    function redeem(uint256 shares, address receiver, address owner) public override whenNotPaused returns (uint256) {
        if (emergencyMode) {
            revert EmergencyModeActive();
        }
        accrueManagementFee();
        return super.redeem(shares, receiver, owner);
    }

    function deployToTarget(bytes32 targetId, address recipient, uint256 amount)
        external
        onlyRole(KEEPER_ROLE)
        whenNotPaused
        returns (uint256 positionId)
    {
        positionId = deployToTargetWithPosition(targetId, recipient, amount, block.chainid, bytes32(0));
    }

    /// @dev Shared bookkeeping + emit; callers perform transfer (and optional hook) afterward so a failed
    ///      LI.FI call reverts the entire transaction and rolls back accounting.
    function _bookManagedDeploy(
        bytes32 targetId,
        address recipient,
        uint256 amount,
        uint256 destinationChainId,
        bytes32 externalPositionId
    ) internal returns (uint256 positionId, uint256 targetDeployedAfter, uint256 totalDeployedAfter) {
        if (targetId == bytes32(0) || recipient == address(0)) {
            revert InvalidTarget();
        }
        if (destinationChainId == 0 || amount == 0) {
            revert InvalidAmount();
        }
        if (!approvedTreasuryRecipients[recipient]) {
            revert TreasuryRecipientNotApproved();
        }
        if (freeIdleAssets() < amount) {
            revert InsufficientIdleAssets();
        }

        TargetPosition storage position = targetPositions[targetId];
        position.deployedAssets += amount;
        position.lastUpdated = block.timestamp;
        position.exists = true;
        totalDeployedAssets += amount;

        positionId = nextManagedPositionId++;
        managedPositions[positionId] = ManagedPosition({
            targetId: targetId,
            destinationChainId: destinationChainId,
            executor: recipient,
            externalPositionId: externalPositionId,
            principalAssets: amount,
            reportedValue: amount,
            openedAt: block.timestamp,
            lastUpdated: block.timestamp,
            status: ManagedPositionStatus.Active
        });
        targetManagedPositionIds[targetId].push(positionId);

        targetDeployedAfter = position.deployedAssets;
        totalDeployedAfter = totalDeployedAssets;
    }

    function _transferAndExecuteLifi(
        address recipient,
        address asset_,
        uint256 amount,
        bytes32 targetId,
        bytes calldata lifiCalldata
    ) internal {
        IERC20(asset_).safeTransfer(recipient, amount);
        ILiYieldExecutorVaultHook(recipient).executeFromVault{value: msg.value}(asset_, amount, targetId, lifiCalldata);
    }

    function deployToTargetWithPosition(
        bytes32 targetId,
        address recipient,
        uint256 amount,
        uint256 destinationChainId,
        bytes32 externalPositionId
    )
        public
        onlyRole(KEEPER_ROLE)
        whenNotPaused
        returns (uint256 positionId)
    {
        (uint256 pid, uint256 targetDeployedAfter, uint256 totalDeployedAfter) =
            _bookManagedDeploy(targetId, recipient, amount, destinationChainId, externalPositionId);
        positionId = pid;

        IERC20(asset()).safeTransfer(recipient, amount);
        emit AssetsDeployed(
            positionId,
            targetId,
            recipient,
            amount,
            destinationChainId,
            externalPositionId,
            targetDeployedAfter,
            totalDeployedAfter
        );
    }

    /// @notice Same as `deployToTargetWithPosition` but atomically forwards `lifiCalldata` on `recipient`
    ///         (LiYieldExecutor) in the same transaction. If the hook reverts, no state changes remain.
    function deployToTargetWithPositionAndExecute(
        bytes32 targetId,
        address recipient,
        uint256 amount,
        uint256 destinationChainId,
        bytes32 externalPositionId,
        bytes calldata lifiCalldata
    )
        external
        payable
        onlyRole(KEEPER_ROLE)
        whenNotPaused
        returns (uint256 positionId)
    {
        (uint256 pid, uint256 targetDeployedAfter, uint256 totalDeployedAfter) =
            _bookManagedDeploy(targetId, recipient, amount, destinationChainId, externalPositionId);
        positionId = pid;

        _transferAndExecuteLifi(recipient, asset(), amount, targetId, lifiCalldata);

        emit AssetsDeployed(
            positionId,
            targetId,
            recipient,
            amount,
            destinationChainId,
            externalPositionId,
            targetDeployedAfter,
            totalDeployedAfter
        );
    }

    function recordDivestment(bytes32 targetId, uint256 amount) external onlyRole(KEEPER_ROLE) whenNotPaused {
        TargetPosition storage position = targetPositions[targetId];
        if (targetId == bytes32(0) || !position.exists) {
            revert InvalidTarget();
        }
        if (amount > position.deployedAssets) {
            revert DeployedAssetsUnderflow();
        }

        position.deployedAssets -= amount;
        position.lastUpdated = block.timestamp;
        totalDeployedAssets -= amount;

        emit DivestmentRecorded(targetId, amount, position.deployedAssets, totalDeployedAssets, availableIdleAssets());
    }

    function recordPositionDivestment(uint256 positionId, uint256 valueReduction, bool closePosition)
        external
        onlyRole(KEEPER_ROLE)
        whenNotPaused
    {
        ManagedPosition storage managedPosition = managedPositions[positionId];
        if (managedPosition.status != ManagedPositionStatus.Active) {
            revert InvalidPosition();
        }

        TargetPosition storage targetPosition = targetPositions[managedPosition.targetId];
        uint256 previousReportedValue = managedPosition.reportedValue;
        if (previousReportedValue == 0) {
            if (!closePosition || valueReduction != 0) {
                revert InvalidAmount();
            }

            managedPosition.status = ManagedPositionStatus.Closed;
            managedPosition.principalAssets = 0;
            managedPosition.lastUpdated = block.timestamp;
            targetPosition.lastUpdated = block.timestamp;

            emit PositionDivestmentRecorded(positionId, managedPosition.targetId, 0, 0, totalDeployedAssets, true);
            return;
        }

        if (valueReduction == 0 || valueReduction > previousReportedValue) {
            revert InvalidAmount();
        }
        if (closePosition && valueReduction != previousReportedValue) {
            revert InvalidAmount();
        }

        uint256 principalReduction = (managedPosition.principalAssets * valueReduction) / previousReportedValue;

        managedPosition.reportedValue = previousReportedValue - valueReduction;
        managedPosition.principalAssets -= principalReduction;
        managedPosition.lastUpdated = block.timestamp;
        targetPosition.deployedAssets -= valueReduction;
        targetPosition.lastUpdated = block.timestamp;
        totalDeployedAssets -= valueReduction;

        if (closePosition) {
            managedPosition.status = ManagedPositionStatus.Closed;
            managedPosition.principalAssets = 0;
        }

        emit PositionDivestmentRecorded(
            positionId,
            managedPosition.targetId,
            valueReduction,
            managedPosition.reportedValue,
            totalDeployedAssets,
            closePosition
        );
    }

    function reportTargetValue(bytes32 targetId, uint256 newValue) external onlyRole(VALUATION_ORACLE_ROLE) whenNotPaused {
        TargetPosition storage position = targetPositions[targetId];
        if (targetId == bytes32(0) || !position.exists) {
            revert InvalidTarget();
        }

        uint256 previousValue = position.deployedAssets;
        if (newValue > previousValue) {
            totalDeployedAssets += newValue - previousValue;
        } else {
            totalDeployedAssets -= previousValue - newValue;
        }

        position.deployedAssets = newValue;
        position.lastUpdated = block.timestamp;

        emit TargetValueReported(targetId, previousValue, newValue, totalDeployedAssets);
    }

    function reportPositionValue(uint256 positionId, uint256 newValue) external onlyRole(VALUATION_ORACLE_ROLE) whenNotPaused {
        ManagedPosition storage managedPosition = managedPositions[positionId];
        if (managedPosition.status != ManagedPositionStatus.Active) {
            revert InvalidPosition();
        }

        TargetPosition storage targetPosition = targetPositions[managedPosition.targetId];
        uint256 previousValue = managedPosition.reportedValue;
        if (newValue > previousValue) {
            uint256 increase = newValue - previousValue;
            targetPosition.deployedAssets += increase;
            totalDeployedAssets += increase;
        } else {
            uint256 decrease = previousValue - newValue;
            targetPosition.deployedAssets -= decrease;
            totalDeployedAssets -= decrease;
        }

        managedPosition.reportedValue = newValue;
        managedPosition.lastUpdated = block.timestamp;
        targetPosition.lastUpdated = block.timestamp;

        emit PositionValueReported(positionId, managedPosition.targetId, previousValue, newValue, totalDeployedAssets);
    }

    function activateEmergencyMode() external onlyRole(EMERGENCY_ROLE) {
        emergencyMode = true;
        if (!paused()) {
            _pause();
        }
        emit EmergencyModeUpdated(true);
    }

    function deactivateEmergencyMode() external onlyRole(DEFAULT_ADMIN_ROLE) {
        emergencyMode = false;
        if (paused()) {
            _unpause();
        }
        emit EmergencyModeUpdated(false);
    }

    function emergencyRedeemIdle(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
        if (!emergencyMode) {
            revert EmergencyModeNotActive();
        }
        if (shares == 0 || receiver == address(0) || owner == address(0) || totalSupply() == 0) {
            revert InvalidAmount();
        }

        uint256 supply = totalSupply();
        assets = (availableIdleAssets() * shares) / supply;
        if (assets == 0) {
            revert InsufficientIdleAssets();
        }

        if (msg.sender != owner) {
            _spendAllowance(owner, msg.sender, shares);
        }

        _burn(owner, shares);
        IERC20(asset()).safeTransfer(receiver, assets);
        emit EmergencyIdleRedeemed(owner, receiver, shares, assets);
    }

    // ─── Redeem Queue ────────────────────────────────────────────────────────

    /// @notice Request an async redemption. Shares are locked in the vault until
    ///         the keeper calls fulfillRedeemBatch once enough idle liquidity is available.
    function requestRedeem(uint256 shares, address receiver) external whenNotPaused returns (uint256 requestId) {
        if (emergencyMode) revert EmergencyModeActive();
        if (shares == 0 || receiver == address(0)) revert InvalidAmount();

        _transfer(msg.sender, address(this), shares);

        requestId = nextRedeemRequestId++;
        redeemRequests[requestId] = RedeemRequest({
            owner: msg.sender,
            receiver: receiver,
            shares: shares,
            requestedAt: block.timestamp,
            status: RedeemRequestStatus.Pending
        });
        _pendingRequestIndex[requestId] = _pendingRequestIds.length;
        _pendingRequestIds.push(requestId);
        totalPendingRedeemShares += shares;

        emit RedeemRequested(requestId, msg.sender, receiver, shares);
    }

    /// @notice Fulfill one or more pending redeem requests. Caller must ensure
    ///         availableIdleAssets() >= sum of assets owed before calling.
    function fulfillRedeemBatch(uint256[] calldata requestIds) external onlyRole(KEEPER_ROLE) whenNotPaused {
        accrueManagementFee();
        for (uint256 i = 0; i < requestIds.length; i++) {
            _fulfillRedeem(requestIds[i]);
        }
    }

    function _fulfillRedeem(uint256 requestId) internal {
        RedeemRequest storage req = redeemRequests[requestId];
        if (req.status != RedeemRequestStatus.Pending) revert RequestNotPending();

        uint256 assets = convertToAssets(req.shares);
        if (availableIdleAssets() < assets) revert InsufficientIdleAssets();

        req.status = RedeemRequestStatus.Fulfilled;
        _removePendingRequest(requestId);
        totalPendingRedeemShares -= req.shares;

        _burn(address(this), req.shares);
        IERC20(asset()).safeTransfer(req.receiver, assets);

        emit RedeemFulfilled(requestId, req.receiver, req.shares, assets);
    }

    /// @notice Cancel a pending redeem request. Only the original owner may cancel.
    function cancelRedeem(uint256 requestId) external {
        RedeemRequest storage req = redeemRequests[requestId];
        if (req.owner != msg.sender) revert NotRequestOwner();
        if (req.status != RedeemRequestStatus.Pending) revert RequestNotPending();

        req.status = RedeemRequestStatus.Cancelled;
        _removePendingRequest(requestId);
        totalPendingRedeemShares -= req.shares;

        _transfer(address(this), req.owner, req.shares);

        emit RedeemCancelled(requestId, req.owner, req.shares);
    }

    function _removePendingRequest(uint256 requestId) internal {
        uint256 idx = _pendingRequestIndex[requestId];
        uint256 lastId = _pendingRequestIds[_pendingRequestIds.length - 1];
        _pendingRequestIds[idx] = lastId;
        _pendingRequestIndex[lastId] = idx;
        _pendingRequestIds.pop();
        delete _pendingRequestIndex[requestId];
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }
}
