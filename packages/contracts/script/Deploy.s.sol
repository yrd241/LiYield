// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";

import {MockERC20} from "../src/MockERC20.sol";
import {LiYieldVault} from "../src/LiYieldVault.sol";
import {SettlementIndex} from "../src/SettlementIndex.sol";
import {YieldSwapMarket} from "../src/YieldSwapMarket.sol";

contract Deploy is Script {
    address internal constant DEMO_USER = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    bytes32 internal constant TERM_ID = keccak256("TERM-7D-001");

    function run() external returns (MockERC20 token, LiYieldVault vault, SettlementIndex settlementIndex, YieldSwapMarket market) {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);

        vm.startBroadcast(deployerPk);

        token = new MockERC20("Demo USDC", "dUSDC");
        vault = new LiYieldVault(token, deployer);
        settlementIndex = new SettlementIndex(deployer);
        market = new YieldSwapMarket(address(vault), address(settlementIndex), deployer);

        token.mint(deployer, 100_000e18);
        token.approve(address(vault), type(uint256).max);
        vault.deposit(50_000e18, deployer);
        vault.approve(address(market), type(uint256).max);

        market.seedSettlementLiquidity(10_000e18);
        market.fundInsurance(2_000e18);
        market.configureTerm(TERM_ID, 500, 1000);
        market.updateMarkRate(TERM_ID, 500);

        token.mint(DEMO_USER, 10_000e18);

        vm.stopBroadcast();

        _writeFrontendDeployment(deployer, address(token), address(vault), address(settlementIndex), address(market));

        console2.log("MockERC20:", address(token));
        console2.log("LiYieldVault:", address(vault));
        console2.log("SettlementIndex:", address(settlementIndex));
        console2.log("YieldSwapMarket:", address(market));
        console2.log("Demo user:", DEMO_USER);
    }

    function _writeFrontendDeployment(
        address deployer,
        address token,
        address vault,
        address settlementIndex,
        address market
    ) internal {
        string memory defaultPath = string.concat(vm.projectRoot(), "/deployments/contracts.local.json");
        string memory path = vm.envOr("LIYIELD_DEPLOYMENT_OUTPUT_FILE", defaultPath);
        string memory obj = "contracts";

        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "demoUser", DEMO_USER);
        vm.serializeString(obj, "termLabel", "TERM-7D-001");
        vm.serializeBytes32(obj, "termId", TERM_ID);
        vm.serializeAddress(obj, "mockErc20", token);
        vm.serializeAddress(obj, "vault", vault);
        vm.serializeAddress(obj, "settlementIndex", settlementIndex);
        string memory finalJson = vm.serializeAddress(obj, "yieldSwapMarket", market);
        vm.writeJson(finalJson, path);
    }
}
