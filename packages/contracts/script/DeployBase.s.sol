// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {LiYieldVault} from "../src/LiYieldVault.sol";
import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

/// @notice Deploy LiYield contracts to Base mainnet using real USDC.
contract DeployBase is Script {
    address internal constant USDC_BASE = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    bytes32 internal constant TERM_ID = keccak256("TERM-7D-001");

    function run() external returns (LiYieldVault vault, SettlementIndex settlementIndex, YieldSwapMarket market) {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);

        vm.startBroadcast(deployerPk);

        vault = new LiYieldVault(IERC20(USDC_BASE), deployer);
        settlementIndex = new SettlementIndex(deployer);
        market = new YieldSwapMarket(address(vault), address(settlementIndex), deployer);

        market.configureTerm(TERM_ID, 500, 1000);
        market.updateMarkRate(TERM_ID, 500);

        vm.stopBroadcast();

        _writeFrontendDeployment(deployer, address(vault), address(settlementIndex), address(market));

        console2.log("USDC (Base):", USDC_BASE);
        console2.log("LiYieldVault:", address(vault));
        console2.log("SettlementIndex:", address(settlementIndex));
        console2.log("YieldSwapMarket:", address(market));
    }

    function _writeFrontendDeployment(
        address deployer,
        address vault,
        address settlementIndex,
        address market
    ) internal {
        string memory defaultPath = string.concat(vm.projectRoot(), "/deployments/contracts.base.json");
        string memory path = vm.envOr("LIYIELD_DEPLOYMENT_OUTPUT_FILE", defaultPath);
        string memory obj = "contracts";

        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeString(obj, "termLabel", "TERM-7D-001");
        vm.serializeBytes32(obj, "termId", TERM_ID);
        vm.serializeAddress(obj, "usdc", USDC_BASE);
        // Same address as `usdc`; keeper/server manifests expect `mockErc20` for the vault asset.
        vm.serializeAddress(obj, "mockErc20", USDC_BASE);
        vm.serializeAddress(obj, "vault", vault);
        vm.serializeAddress(obj, "settlementIndex", settlementIndex);
        string memory finalJson = vm.serializeAddress(obj, "yieldSwapMarket", market);
        vm.writeJson(finalJson, path);
    }
}
