// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title LiYieldVault
/// @notice ERC-4626 vault whose shares are the protocol `liToken`. Underlying assets are deposited here;
///         routing into external vaults via LI.FI Composer is expected to be executed by keepers or users off-chain.
contract LiYieldVault is ERC4626 {
    constructor(IERC20 asset_)
        ERC20("LiYield Index Share", "liYIELD")
        ERC4626(asset_)
    {}
}
