// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {UsdcFixture} from "../UsdcFixture.sol";
import {CurveUsdcBuybackTreasury} from "../../contracts/CurveUsdcBuybackTreasury.sol";
import {MockIcarusPool} from "../mocks/MockIcarus.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract UsdcBuybackTreasuryTest is UsdcFixture {
    function _activate() internal {
        vm.prank(owner);
        u.buybackTreasury.setCurveToken(originalCurve);
    }

    function _mature() internal {
        _observe(quotePool);
        _observe(MockIcarusPool(launchpad.poolOf(originalCurve)));
    }

    function test_usdcFeesBuyAndBurnOnlyTheExistingCurve() public {
        address token = _readyUsdc();
        u.launchpad.graduate(token);
        _activate();
        _mature();
        uint256 originalBudget = escrow.buybackTreasury().quoteBudget();
        uint256 otherSupply = IERC20(token).totalSupply();
        uint256 curveSupply = IERC20(originalCurve).totalSupply();
        uint256 usdcBudget = u.buybackTreasury.quoteBudget();
        uint256 received = u.buybackTreasury.convertQuote();
        assertGt(received, 0);
        assertLt(u.buybackTreasury.quoteBudget(), usdcBudget);
        assertEq(u.buybackTreasury.wethBudget(), received);
        assertEq(weth.balanceOf(address(u.buybackTreasury)), received);
        vm.prank(owner);
        uint256 burned = u.buybackTreasury.buyback();
        assertGt(burned, 0);
        assertEq(IERC20(originalCurve).totalSupply(), curveSupply - burned);
        assertEq(IERC20(token).totalSupply(), otherSupply);
        assertEq(escrow.buybackTreasury().quoteBudget(), originalBudget);
        assertEq(weth.balanceOf(address(u.buybackTreasury)), u.buybackTreasury.wethBudget());
        assertEq(usdc.balanceOf(address(u.buybackTreasury)), u.buybackTreasury.quoteBudget());
    }

    function test_newMarketCannotReplaceTheExistingCurveTarget() public {
        address token = _readyUsdc();
        u.launchpad.graduate(token);
        vm.expectRevert(CurveUsdcBuybackTreasury.InvalidTarget.selector);
        vm.prank(owner);
        u.buybackTreasury.setCurveToken(token);
        _activate();
        vm.expectRevert(CurveUsdcBuybackTreasury.AlreadySet.selector);
        vm.prank(owner);
        u.buybackTreasury.setCurveToken(originalCurve);
    }

    function test_targetMustHaveBeenActivatedInOriginalTreasury() public {
        address other = _launch(bob, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _sellOut(alice, other);
        launchpad.graduate(other);
        vm.expectRevert(CurveUsdcBuybackTreasury.InvalidTarget.selector);
        vm.prank(owner);
        u.buybackTreasury.setCurveToken(other);
    }

    function test_quoteConversionWaitsForFreshObservations() public {
        _readyUsdc();
        uint256 budget = u.buybackTreasury.quoteBudget();
        assertGt(budget, 0);
        assertEq(u.buybackTreasury.convertQuote(), 0);
        assertEq(u.buybackTreasury.quoteBudget(), budget);
        assertEq(u.buybackTreasury.wethBudget(), 0);
        _observe(quotePool);
        assertGt(u.buybackTreasury.convertQuote(), 0);
    }

    function test_pausedFactorySkipsConversionAndBurnWithoutSpending() public {
        _readyUsdc();
        _activate();
        _mature();
        uint256 budget = u.buybackTreasury.quoteBudget();
        icarus.setPauseState(true);
        assertEq(u.buybackTreasury.convertQuote(), 0);
        assertEq(u.buybackTreasury.quoteBudget(), budget);
        icarus.setPauseState(false);
        assertGt(u.buybackTreasury.convertQuote(), 0);
        uint256 wethBefore = u.buybackTreasury.wethBudget();
        icarus.setPauseState(true);
        vm.prank(owner);
        assertEq(u.buybackTreasury.buyback(), 0);
        assertEq(u.buybackTreasury.wethBudget(), wethBefore);
        assertEq(u.buybackTreasury.lastBuyback(), 0);
    }

    function test_manipulatedQuotePoolSkipsConversion() public {
        _readyUsdc();
        _observe(quotePool);
        uint256 input = 1_000_000e6;
        uint256 output = quotePool.getAmountOut(input, USDC_E);
        usdc.mint(address(quotePool), input);
        bool usdcIs0 = quotePool.token0() == USDC_E;
        quotePool.swap(usdcIs0 ? 0 : output, usdcIs0 ? output : 0, address(this), "");
        uint256 budget = u.buybackTreasury.quoteBudget();
        assertEq(u.buybackTreasury.convertQuote(), 0);
        assertEq(u.buybackTreasury.quoteBudget(), budget);
    }

    function test_unbackedAndUnauthorizedCreditsAreRejected() public {
        vm.expectRevert(CurveUsdcBuybackTreasury.Unauthorized.selector);
        u.buybackTreasury.fund(address(0), USDC_E, 1e6);
        vm.expectRevert(CurveUsdcBuybackTreasury.InvalidMarket.selector);
        vm.prank(address(u.escrow));
        u.buybackTreasury.fund(address(0), USDC_E, 1e6);
    }

    function test_lpMarketTokenFeesConvertToUsdcWithoutBurningTheMarket() public {
        address token = _readyUsdc();
        MockIcarusPool pool = MockIcarusPool(u.launchpad.graduate(token));
        uint256 input = 1_000_000 ether;
        vm.prank(bob);
        IERC20(token).transfer(address(pool), input);
        uint256 output = pool.getAmountOut(input, token);
        bool tokenIs0 = pool.token0() == token;
        pool.swap(tokenIs0 ? 0 : output, tokenIs0 ? output : 0, address(this), "");
        (uint256 tokenFees,) = u.locker.claim(address(pool));
        assertGt(tokenFees, 0);
        uint256 budget = u.buybackTreasury.tokenBudget(token);
        assertGt(budget, 0);
        _observe(pool);
        uint256 beforeSupply = IERC20(token).totalSupply();
        uint256 beforeQuote = u.buybackTreasury.quoteBudget();
        uint256 received = u.buybackTreasury.convert(token);
        assertGt(received, 0);
        assertLt(u.buybackTreasury.tokenBudget(token), budget);
        assertEq(u.buybackTreasury.quoteBudget(), beforeQuote + received);
        assertEq(IERC20(token).totalSupply(), beforeSupply);
        assertEq(IERC20(token).balanceOf(address(u.escrow)), u.escrow.totalOwed(token));
    }

    function test_publicBurnCooldownAndOwnerOverrideMatchOriginalPolicy() public {
        _readyUsdc();
        _activate();
        _mature();
        u.buybackTreasury.convertQuote();
        vm.prank(owner);
        assertGt(u.buybackTreasury.buyback(), 0);
        vm.expectRevert(CurveUsdcBuybackTreasury.BuybackNotStale.selector);
        vm.prank(alice);
        u.buybackTreasury.buyback();
        vm.prank(owner);
        assertGt(u.buybackTreasury.buyback(), 0);
        vm.warp(vm.getBlockTimestamp() + 1 days);
        vm.prank(alice);
        assertGt(u.buybackTreasury.buyback(), 0);
    }
}
