// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {LiYieldExecutor} from "../src/LiYieldExecutor.sol";

/// @notice Deploy `LiYieldExecutor` (on-chain treasury recipient / router executor).
///
/// From the monorepo root: set `--root packages/contracts` for remappings/libs, but the script path is still
/// resolved relative to your cwd — use the repo-relative path (not `script/...` alone) or `cd` into the package:
/// `forge script packages/contracts/script/DeployExecutor.s.sol:DeployExecutor --root packages/contracts --rpc-url <RPC> --broadcast --verify`
/// Set `BASESCAN_API_KEY` (see `foundry.toml` `[etherscan].base`) so `--verify` can submit to Basescan.
/// Alternatively: `cd packages/contracts` then `forge script script/DeployExecutor.s.sol:DeployExecutor --rpc-url <RPC> ...` (no `--root`).
///
/// Env vars:
/// - PRIVATE_KEY (required): deployer private key
/// - BASESCAN_API_KEY (required for `--verify` on Base): https://basescan.org/myapikey
/// - LIYIELD_EXECUTOR_ADMIN (optional): DEFAULT_ADMIN_ROLE holder; defaults to deployer
/// - LIYIELD_EXECUTOR_KEEPER (optional): KEEPER_ROLE holder; defaults to deployer
/// - LIYIELD_VAULT (required): LiYieldVault address (immutable on the executor)
/// - LIYIELD_LIFI_ROUTER (required): LI.FI Diamond/Composer router address
/// - LIYIELD_EXECUTOR_TOKENS (optional): comma-delimited token whitelist, e.g. "0xA...,0xB..."
/// - LIYIELD_DEPLOYMENT_OUTPUT_FILE (optional): JSON output path
contract DeployExecutor is Script {
    function run() external returns (LiYieldExecutor executor) {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);

        address admin = vm.envOr("LIYIELD_EXECUTOR_ADMIN", deployer);
        address keeper = vm.envOr("LIYIELD_EXECUTOR_KEEPER", deployer);

        address vaultAddr = vm.envAddress("LIYIELD_VAULT");
        address lifiRouter = vm.envAddress("LIYIELD_LIFI_ROUTER");

        address[] memory empty;
        address[] memory tokens = vm.envOr("LIYIELD_EXECUTOR_TOKENS", ",", empty);

        vm.startBroadcast(deployerPk);
        executor = new LiYieldExecutor(admin, keeper, vaultAddr, lifiRouter, tokens);
        vm.stopBroadcast();

        _writeDeploymentManifest(deployer, admin, keeper, vaultAddr, lifiRouter, address(executor), tokens);

        console2.log("LiYieldExecutor:", address(executor));
        console2.log("Admin:", admin);
        console2.log("Keeper:", keeper);
        console2.log("LI.FI router:", lifiRouter);
    }

    function _writeDeploymentManifest(
        address deployer,
        address admin,
        address keeper,
        address vaultAddr,
        address lifiRouter,
        address executor,
        address[] memory tokens
    ) internal {
        string memory defaultPath = string.concat(vm.projectRoot(), "/deployments/executor.json");
        string memory path = vm.envOr("LIYIELD_DEPLOYMENT_OUTPUT_FILE", defaultPath);
        string memory obj = "executor";

        vm.serializeUint(obj, "chainId", block.chainid);
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeAddress(obj, "admin", admin);
        vm.serializeAddress(obj, "keeper", keeper);
        vm.serializeAddress(obj, "vault", vaultAddr);
        vm.serializeAddress(obj, "lifiRouter", lifiRouter);
        vm.serializeAddress(obj, "executor", executor);
        string memory finalJson = vm.serializeAddress(obj, "tokens", tokens);
        vm.writeJson(finalJson, path);
    }
}

