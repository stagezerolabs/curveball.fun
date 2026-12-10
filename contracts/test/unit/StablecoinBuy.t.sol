// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Fixture} from "../Fixture.sol";
import {MockWETH} from "../mocks/MockWETH.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract StablecoinBuyWallet {
    struct Call {
        address to;
        bytes data;
    }
    address immutable owner = msg.sender;

    function execute(Call[] memory calls) external {
        require(msg.sender == owner);
        for (uint256 i; i < calls.length; ++i) {
            (bool success, bytes memory result) = calls[i].to.call(calls[i].data);
            if (!success) {
                assembly { revert(add(result, 32), mload(result)) }
            }
        }
    }
}

contract StablecoinBuyRouter {
    struct Route {
        address from;
        address to;
        bool stable;
        address factory;
    }
    uint256 public output = 0.001 ether;

    function setOutput(uint256 amount) external {
        output = amount;
    }

    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 minimum,
        Route[] calldata routes,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts) {
        require(block.timestamp <= deadline && output >= minimum, "swap slippage or deadline");
        require(IERC20(routes[0].from).transferFrom(msg.sender, address(this), amountIn));
        require(IERC20(routes[0].to).transfer(to, output));
        amounts = new uint256[](2);
        amounts[0] = amountIn;
        amounts[1] = output;
    }
}

contract MockBuyStablecoin is MockWETH {
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

/// @dev Executes the TypeScript SDK's actual calldata against the real launchpad.
/// Run with: make test-stablecoin-sdk
contract StablecoinBuyTest is Fixture {
    StablecoinBuyWallet wallet;
    StablecoinBuyRouter router;
    MockWETH stablecoin;
    address token;
    uint256 constant BUDGET = 0.000995 ether;

    function setUp() public override {
        if (!vm.envOr("STABLECOIN_SDK_FFI", false)) {
            vm.skip(true);
            return;
        }
        super.setUp();
        wallet = new StablecoinBuyWallet();
        router = new StablecoinBuyRouter();
        stablecoin = new MockBuyStablecoin();
        token = _launch(creator, 0);
        vm.warp(block.timestamp + 5);
        stablecoin.mint(address(wallet), 100_000_000);
        weth.mint(address(router), 1 ether);
        weth.mint(address(wallet), 0.5 ether);
    }

    function _calls(uint256 minimum) internal returns (StablecoinBuyWallet.Call[] memory) {
        string[] memory args = new string[](11);
        args[0] = "bun";
        args[1] = "scripts/encode-stablecoin-buy.ts";
        args[2] = vm.toString(address(stablecoin));
        args[3] = vm.toString(address(weth));
        args[4] = vm.toString(address(icarus));
        args[5] = vm.toString(address(router));
        args[6] = vm.toString(address(launchpad));
        args[7] = vm.toString(address(wallet));
        args[8] = vm.toString(token);
        args[9] = vm.toString(minimum);
        args[10] = vm.toString(block.timestamp + 60);
        return abi.decode(vm.ffi(args), (StablecoinBuyWallet.Call[]));
    }

    function test_sdkBatchBuysForWalletAndPreservesExistingWeth() public {
        uint256 minimum = launchpad.previewBuyFor(token, address(wallet), BUDGET).tokensOut;
        wallet.execute(_calls(minimum));
        assertEq(IERC20(token).balanceOf(address(wallet)), minimum);
        assertEq(launchpad.held(token, address(wallet)), minimum);
        assertEq(stablecoin.balanceOf(address(wallet)), 0);
        assertGe(weth.balanceOf(address(wallet)), 0.5 ether + 0.000005 ether);
        assertEq(stablecoin.allowance(address(wallet), address(router)), 0);
        assertEq(weth.allowance(address(wallet), address(launchpad)), 0);
    }

    function test_buyRevertRollsBackConversionAndApprovals() public {
        uint256 impossible = launchpad.previewBuyFor(token, address(wallet), BUDGET).tokensOut + 1;
        StablecoinBuyWallet.Call[] memory calls = _calls(impossible);
        vm.expectRevert();
        wallet.execute(calls);
        assertEq(stablecoin.balanceOf(address(wallet)), 100_000_000);
        assertEq(stablecoin.balanceOf(address(router)), 0);
        assertEq(weth.balanceOf(address(wallet)), 0.5 ether);
        assertEq(weth.balanceOf(address(router)), 1 ether);
        assertEq(IERC20(token).balanceOf(address(wallet)), 0);
        assertEq(stablecoin.allowance(address(wallet), address(router)), 0);
    }

    function test_swapSlippageRollsBackWithoutSpendingExistingWeth() public {
        StablecoinBuyWallet.Call[] memory calls = _calls(1);
        router.setOutput(BUDGET - 1);
        vm.expectRevert();
        wallet.execute(calls);
        assertEq(stablecoin.balanceOf(address(wallet)), 100_000_000);
        assertEq(weth.balanceOf(address(wallet)), 0.5 ether);
        assertEq(IERC20(token).balanceOf(address(wallet)), 0);
    }
}
