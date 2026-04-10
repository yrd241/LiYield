// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {LiYieldVault} from "../src/LiYieldVault.sol";
import {LiYieldLending} from "../src/LiYieldLending.sol";

contract MockERC20 is ERC20 {
    constructor(string memory n, string memory s) ERC20(n, s) {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }
}

contract LiYieldTest is Test {
    MockERC20 underlying;
    MockERC20 borrow;
    LiYieldVault vault;
    LiYieldLending lending;

    address alice = address(0xA11CE);
    address owner = address(0xBEEF);

    function setUp() public {
        underlying = new MockERC20("Underlying", "UND");
        borrow = new MockERC20("Borrow", "BRW");
        vault = new LiYieldVault(IERC20(address(underlying)));
        lending = new LiYieldLending(address(borrow), address(vault), owner, 1e18);

        underlying.mint(alice, 1000e18);
        borrow.mint(owner, 1_000_000e18);

        vm.startPrank(alice);
        underlying.approve(address(vault), type(uint256).max);
        vault.deposit(100e18, alice);
        vm.stopPrank();

        vm.prank(owner);
        borrow.approve(address(lending), type(uint256).max);
        vm.prank(owner);
        lending.seedBorrowLiquidity(500_000e18);
    }

    function test_depositBorrow() public {
        vm.startPrank(alice);
        vault.approve(address(lending), type(uint256).max);
        lending.depositCollateral(10e18);
        lending.borrow(5e18);
        assertEq(borrow.balanceOf(alice), 5e18);
        assertEq(lending.debt(alice), 5e18);
        vm.stopPrank();
    }
}
