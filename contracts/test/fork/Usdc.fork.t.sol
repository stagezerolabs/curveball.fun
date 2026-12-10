// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CurveUsdcDeploy} from "../../scripts/CurveUsdcDeploy.sol";
import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveBuybackTreasury} from "../../contracts/CurveBuybackTreasury.sol";
import {IIcarusPool} from "../../contracts/interfaces/IIcarus.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Pinned mainnet fork only. Activation impersonates the timelock locally and broadcasts nothing.
contract UsdcMainnetForkTest is Test, CurveUsdcDeploy {
    uint256 internal constant TARGET = 8_000e6;
    address internal constant ORIGINAL_BUYBACK = 0x402524223D629A7bf59b94DB0798a6D4995d5B0E;
    address internal constant EXISTING_CURVE = 0x65014eDD6ea4A53152780742360Fb4685Abab689;
    address internal constant FACTORY = 0xEe10C6a0f158bFEeef3d48Dc0D26130Cf6115615;
    address internal creator = makeAddr("usdc-fork-creator");
    UsdcDeployment internal u;

    function setUp() public {
        string memory rpc = vm.envOr("RISE_MAINNET_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            require(!vm.envOr("CI_FORK", false), "RISE_MAINNET_RPC_URL required");
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, vm.envOr("FORK_BLOCK", uint256(29_255_943)));
        assertEq(block.chainid, 4153);
        u = _deployUsdcCurve(
            address(this),
            UsdcParams({
                owner: address(this),
                guardian: address(this),
                treasury: address(this),
                icarusFactory: FACTORY,
                originalBuybackTreasury: ORIGINAL_BUYBACK,
                walletCapBps: 10_000,
                graduationTarget: TARGET,
                fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
            })
        );
    }

    function _launch() internal returns (address token) {
        deal(USDC_E, creator, 20_000e6);
        vm.startPrank(creator);
        IERC20(USDC_E).approve(address(u.launchpad), type(uint256).max);
        (token,) =
            u.launchpad.launch(CurveUsdcLaunchpad.Metadata("USDC fork", "USDF", "ipfs://usdc-fork"), 0, 0, 0, 1e6);
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 5);
    }

    function _graduate() internal returns (address token, IIcarusPool pool) {
        token = _launch();
        vm.prank(creator);
        u.launchpad.buy(token, 8_060e6, 800_000_000 ether, vm.getBlockTimestamp());
        pool = IIcarusPool(u.launchpad.graduate(token));
    }

    function test_fork_realUsdcBuysSellsAndClaims() public {
        address token = _launch();
        uint256 beforeBalance = IERC20(USDC_E).balanceOf(creator);
        vm.startPrank(creator);
        uint256 tokens = u.launchpad.buy(token, 1_007_500_000, 0, vm.getBlockTimestamp());
        assertEq(beforeBalance - IERC20(USDC_E).balanceOf(creator), 1_007_500_000);
        IERC20(token).approve(address(u.launchpad), tokens);
        uint256 paid = u.launchpad.sell(token, tokens, 1, vm.getBlockTimestamp());
        assertApproxEqAbs(paid, 992_500_000, 1);
        assertGt(u.escrow.claim(USDC_E), 0);
        vm.stopPrank();
        assertEq(IERC20(USDC_E).balanceOf(address(u.launchpad)), u.launchpad.totalRealQuote());
        assertEq(IERC20(USDC_E).balanceOf(address(u.escrow)), u.escrow.totalOwed(USDC_E));
    }

    function test_fork_realIcarusGraduationPoolSwapsAndLpFees() public {
        (address token, IIcarusPool pool) = _graduate();
        assertEq(IERC20(USDC_E).balanceOf(address(pool)), TARGET);
        assertEq(IERC20(token).balanceOf(address(pool)), 160_000_000 ether);
        assertEq(pool.balanceOf(address(u.locker)) + 1_000, pool.totalSupply());
        vm.startPrank(creator);
        IERC20(USDC_E).approve(address(u.swapAdapter), 100e6);
        uint256 tokens = u.swapAdapter.quoteExactIn(token, true, 100e6);
        assertEq(u.swapAdapter.swapExactIn(token, true, 100e6, tokens, vm.getBlockTimestamp()), tokens);
        IERC20(token).approve(address(u.swapAdapter), tokens);
        uint256 usdc = u.swapAdapter.quoteExactIn(token, false, tokens);
        assertEq(u.swapAdapter.swapExactIn(token, false, tokens, usdc, vm.getBlockTimestamp()), usdc);
        vm.stopPrank();
        (uint256 tokenFees, uint256 quoteFees) = u.locker.claim(address(pool));
        assertGt(tokenFees, 0);
        assertGt(quoteFees, 0);
        assertEq(IERC20(USDC_E).balanceOf(address(u.escrow)), u.escrow.totalOwed(USDC_E));
    }

    function test_fork_usdcFeesConvertThroughRealPoolsAndBurnOriginalCurve() public {
        _graduate();
        CurveBuybackTreasury original = CurveBuybackTreasury(ORIGINAL_BUYBACK);
        // The pinned production snapshot has no selected token. Simulate its authorized activation.
        if (original.curveToken() == address(0)) {
            vm.prank(original.owner());
            original.setCurveToken(EXISTING_CURVE);
        }
        address curve = original.curveToken();
        u.buybackTreasury.setCurveToken(curve);
        IIcarusPool quotePool = u.buybackTreasury.quotePool();
        IIcarusPool curvePool = IIcarusPool(u.buybackTreasury.originalLaunchpad().poolOf(curve));
        for (uint256 i; i < 3; ++i) {
            vm.warp(vm.getBlockTimestamp() + 1801);
            quotePool.sync();
            curvePool.sync();
        }
        uint256 originalBudget = original.quoteBudget();
        assertGt(u.buybackTreasury.convertQuote(), 0);
        uint256 beforeSupply = IERC20(curve).totalSupply();
        uint256 burned = u.buybackTreasury.buyback();
        assertGt(burned, 0);
        assertEq(IERC20(curve).totalSupply(), beforeSupply - burned);
        assertEq(original.quoteBudget(), originalBudget);
    }
}
