// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {LiYieldVault} from "../src/LiYieldVault.sol";

/// @notice Deploy only `LiYieldVault` (ERC-4626 vault + share token in one contract).
/// @dev Underlying `asset` must already exist on the chain (e.g. Base USDC, or a mock you deployed earlier).
contract DeployVaultOnly is Script {
    address internal constant USDC_BASE = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

    function run() external returns (LiYieldVault vault) {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);
        address asset = vm.envOr("LIYIELD_VAULT_ASSET", USDC_BASE);

        vm.startBroadcast(deployerPk);

        vault = new LiYieldVault(IERC20(asset), deployer);

        vm.stopBroadcast();

        _writeDeploymentManifest(deployer, asset, address(vault));

        console2.log("Underlying asset:", asset);
        console2.log("LiYieldVault (liYIELD):", address(vault));
    }

    function _writeDeploymentManifest(address deployer, address asset, address vault) internal {
        string memory defaultPath = string.concat(vm.projectRoot(), "/deployments/contracts.vault-only.json");
        string memory path = vm.envOr("LIYIELD_DEPLOYMENT_OUTPUT_FILE", defaultPath);
        string memory obj = "contracts";

        address zero = address(0);

        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "usdc", asset);
        vm.serializeAddress(obj, "mockErc20", asset);
        vm.serializeAddress(obj, "vault", vault);
        vm.serializeAddress(obj, "settlementIndex", zero);
        string memory finalJson = vm.serializeAddress(obj, "yieldSwapMarket", zero);
        vm.writeJson(finalJson, path);
    }
}
