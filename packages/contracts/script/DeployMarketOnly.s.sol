// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

/// @notice Deploy `SettlementIndex` + `YieldSwapMarket` for an existing vault.
/// @dev Intended to be used after `DeployVaultOnly`, filling in the remaining addresses in the same manifest.
///
/// Env vars:
/// - PRIVATE_KEY (required): deployer private key
/// - LIYIELD_VAULT (required): LiYieldVault address (used as liToken)
/// - LIYIELD_USDC (optional): underlying asset address, only for writing the manifest
/// - LIYIELD_MARKET_ADMIN (optional): initial admin for both contracts; defaults to deployer
/// - LIYIELD_DEPLOYMENT_OUTPUT_FILE (optional): JSON output path
contract DeployMarketOnly is Script {
    function run() external returns (SettlementIndex settlementIndex, YieldSwapMarket market) {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);

        address vaultAddr = vm.envAddress("LIYIELD_VAULT");
        address admin = vm.envOr("LIYIELD_MARKET_ADMIN", deployer);
        address usdc = vm.envOr("LIYIELD_USDC", address(0));

        vm.startBroadcast(deployerPk);

        settlementIndex = new SettlementIndex(admin);
        market = new YieldSwapMarket(vaultAddr, address(settlementIndex), admin);

        vm.stopBroadcast();

        _writeDeploymentManifest(deployer, usdc, vaultAddr, address(settlementIndex), address(market));

        console2.log("LiYieldVault (liYIELD):", vaultAddr);
        console2.log("SettlementIndex:", address(settlementIndex));
        console2.log("YieldSwapMarket:", address(market));
        console2.log("Admin:", admin);
    }

    function _writeDeploymentManifest(
        address deployer,
        address usdc,
        address vault,
        address settlementIndex,
        address yieldSwapMarket
    ) internal {
        string memory defaultPath = string.concat(vm.projectRoot(), "/deployments/contracts.vault-only.json");
        string memory path = vm.envOr("LIYIELD_DEPLOYMENT_OUTPUT_FILE", defaultPath);
        string memory obj = "contracts";

        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "usdc", usdc);
        vm.serializeAddress(obj, "mockErc20", usdc);
        vm.serializeAddress(obj, "vault", vault);
        vm.serializeAddress(obj, "settlementIndex", settlementIndex);
        string memory finalJson = vm.serializeAddress(obj, "yieldSwapMarket", yieldSwapMarket);
        vm.writeJson(finalJson, path);
    }
}

