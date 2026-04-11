// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title SettlementIndex
/// @notice Publishes realized strategy yield for a settlement term such as 7D or 30D.
contract SettlementIndex is AccessControl {
    bytes32 public constant SETTLEMENT_ORACLE_ROLE = keccak256("SETTLEMENT_ORACLE_ROLE");

    error ZeroAddress();
    error SettlementAlreadySet();

    struct Settlement {
        uint256 realizedRateBps;
        uint256 publishedAt;
        bool isSet;
    }

    mapping(bytes32 termId => Settlement settlement) public settlements;

    event SettlementUpdated(bytes32 indexed termId, uint256 realizedRateBps, uint256 publishedAt);

    constructor(address initialAdmin) {
        if (initialAdmin == address(0)) {
            revert ZeroAddress();
        }

        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(SETTLEMENT_ORACLE_ROLE, initialAdmin);
    }

    function setSettlement(bytes32 termId, uint256 realizedRateBps) external onlyRole(SETTLEMENT_ORACLE_ROLE) {
        if (settlements[termId].isSet) {
            revert SettlementAlreadySet();
        }

        settlements[termId] = Settlement({
            realizedRateBps: realizedRateBps,
            publishedAt: block.timestamp,
            isSet: true
        });

        emit SettlementUpdated(termId, realizedRateBps, block.timestamp);
    }

    function getSettlement(bytes32 termId)
        external
        view
        returns (uint256 realizedRateBps, uint256 publishedAt, bool isSet)
    {
        Settlement memory settlement = settlements[termId];
        return (settlement.realizedRateBps, settlement.publishedAt, settlement.isSet);
    }
}
