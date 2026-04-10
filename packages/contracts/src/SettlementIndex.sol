// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title SettlementIndex
/// @notice Publishes realized strategy yield for a settlement term such as 7D or 30D.
contract SettlementIndex is Ownable {
    struct Settlement {
        uint256 realizedRateBps;
        uint256 publishedAt;
        bool isSet;
    }

    mapping(bytes32 termId => Settlement settlement) public settlements;

    event SettlementUpdated(bytes32 indexed termId, uint256 realizedRateBps, uint256 publishedAt);

    constructor(address initialOwner) Ownable(initialOwner) {}

    function setSettlement(bytes32 termId, uint256 realizedRateBps) external onlyOwner {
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
