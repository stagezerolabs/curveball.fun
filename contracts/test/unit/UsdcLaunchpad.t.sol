// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {UsdcFixture, MockUsdcQuote} from "../UsdcFixture.sol";
import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveToken} from "../../contracts/CurveToken.sol";
import {CurveMath} from "../../contracts/libraries/CurveMath.sol";
import {CurveFeeEscrow} from "../../contracts/CurveFeeEscrow.sol";
import {IIcarusPool} from "../../contracts/interfaces/IIcarus.sol";
import {MockIcarusPool} from "../mocks/MockIcarus.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract UsdcLaunchpadTest is UsdcFixture {
    function test_hardcodedQuoteMatchesTheAppsRecordedUsdcRoute() public view {
        string memory record =
            vm.readFile(string.concat(vm.projectRoot(), "/../deployments/4153/stablecoin-route.json"));
        assertEq(vm.parseJsonAddress(record, ".asset"), u.launchpad.quoteToken());
        assertEq(vm.parseJsonUint(record, ".decimals"), 6);
        assertEq(vm.parseJsonUint(record, ".chainId"), 4153);
    }

    function test_wrongQuoteDecimalsRejectDeployment() public {
        vm.etch(USDC_E, address(weth).code);
        UsdcParams memory p = _usdcParams();
        CurveUsdcLaunchpad.Config memory config = CurveUsdcLaunchpad.Config({
            owner: p.owner,
            guardian: p.guardian,
            treasury: p.treasury,
            icarusFactory: p.icarusFactory,
            escrow: address(u.escrow),
            locker: address(u.locker),
            walletCapBps: p.walletCapBps,
            graduationTarget: p.graduationTarget,
            fees: p.fees
        });
        vm.expectRevert(CurveUsdcLaunchpad.InvalidConfig.selector);
        new CurveUsdcLaunchpad(config);
    }

    function test_failedFirstBuyRollsBackFeeTokenAndAllowanceSpend() public {
        _fundUsdc(creator, 101e6);
        uint256 beforeTreasury = usdc.balanceOf(treasury);
        address predicted = u.launchpad.predictToken(creator);
        vm.expectRevert(CurveUsdcLaunchpad.Slippage.selector);
        vm.prank(creator);
        u.launchpad.launch(CurveUsdcLaunchpad.Metadata("USD", "USD", "ipfs://usd"), 0, 100e6, 800_000_000 ether, 1e6);
        assertEq(usdc.balanceOf(creator), 101e6);
        assertEq(usdc.balanceOf(treasury), beforeTreasury);
        assertEq(predicted.code.length, 0);
        assertEq(u.launchpad.launchNonce(creator), 0);
        assertEq(u.buybackTreasury.quoteBudget(), 0);
    }

    function test_launchChargesOneUsdcAndLeavesWethSystemUntouched() public {
        uint256 treasuryUsdc = usdc.balanceOf(treasury);
        uint256 treasuryWeth = weth.balanceOf(treasury);
        uint256 originalBudget = escrow.buybackTreasury().quoteBudget();
        address token = _launchUsdc(0, 0);
        assertEq(u.launchpad.quoteToken(), USDC_E);
        assertEq(u.launchpad.quoteLaunchFee(), 1e6);
        assertEq(usdc.balanceOf(treasury), treasuryUsdc + 1e6);
        assertEq(weth.balanceOf(treasury), treasuryWeth);
        assertEq(escrow.buybackTreasury().quoteBudget(), originalBudget);
        assertEq(u.launchpad.market(token).initialVirtualQuote, USDC_TARGET / 4);
        assertEq(IERC20(token).totalSupply(), 1_000_000_000 ether);
        assertEq(launchpad.poolOf(token), address(0));
        assertEq(u.launchpad.poolOf(originalCurve), address(0));
        _checkUsdcWiring(u, _usdcParams());
    }

    function test_launchFeeCapRevertsWithoutCreatingAMarketOrCharging() public {
        _fundUsdc(creator, 1e6);
        address predicted = u.launchpad.predictToken(creator);
        vm.expectRevert(abi.encodeWithSelector(CurveUsdcLaunchpad.LaunchFeeTooHigh.selector, 1e6, 999_999));
        vm.prank(creator);
        u.launchpad.launch(CurveUsdcLaunchpad.Metadata("USD", "USD", "ipfs://usd"), 0, 0, 0, 999_999);
        assertEq(usdc.balanceOf(creator), 1e6);
        assertEq(predicted.code.length, 0);
        assertEq(u.launchpad.launchNonce(creator), 0);
    }

    function test_launchFirstBuyChargesUsdcOpeningTax() public {
        uint256 treasuryBefore = usdc.balanceOf(treasury);
        address token = _launchUsdc(199e6, 0);
        // Quote, opening tax and base fee all use integer micro-USDC amounts.
        uint256 curveQuote = uint256(199e6) * 10_000 / 19_975;
        assertEq(u.launchpad.market(token).realQuote, curveQuote);
        assertEq(usdc.balanceOf(treasury) - treasuryBefore, 1e6 + curveQuote * 9_900 / 10_000);
        assertGt(IERC20(token).balanceOf(creator), 0);
        assertEq(u.launchpad.antiSnipeTaxBps(token), 9_900);
    }

    function test_buyAndSellPayUsdcWithExactFeeAndTaxSplits() public {
        address token = _launchUsdc(0, 50);
        vm.warp(vm.getBlockTimestamp() + 5);
        // 1,012.5 USDC buys with exactly 1,000 USDC curve quote, 7.5 fee and 5 creator tax.
        uint256 bought = _buyUsdc(alice, token, 1_012_500_000);
        assertEq(u.launchpad.market(token).realQuote, 1_000e6);
        assertEq(u.launchpad.totalRealQuote(), 1_000e6);
        assertEq(usdc.balanceOf(address(u.launchpad)), 1_000e6);
        assertEq(u.escrow.claimable(creator, USDC_E), 8_750_000);
        assertEq(u.escrow.claimable(treasury, USDC_E), 1_875_000);
        assertEq(u.buybackTreasury.quoteBudget(), 1_875_000);
        uint256 beforeBalance = usdc.balanceOf(alice);
        uint256 paid = _sellUsdc(alice, token, bought);
        // Curve rounding retains at most one micro-USDC on this round trip.
        assertApproxEqAbs(paid, 987_500_000, 1);
        assertEq(usdc.balanceOf(alice) - beforeBalance, paid);
        assertLe(u.launchpad.totalRealQuote(), 1);
        assertEq(usdc.balanceOf(address(u.launchpad)), u.launchpad.totalRealQuote());
        assertEq(u.launchpad.held(token, alice), 0);
        uint256 owed = u.escrow.claimable(creator, USDC_E);
        uint256 creatorBalance = usdc.balanceOf(creator);
        vm.prank(creator);
        assertEq(u.escrow.claim(USDC_E), owed);
        assertEq(usdc.balanceOf(creator), creatorBalance + owed);
        assertEq(usdc.balanceOf(address(u.escrow)), u.escrow.totalOwed(USDC_E));
    }

    function test_dustBuyAndSellAreRejectedInMicroUsdcUnits() public {
        address token = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _fundUsdc(alice, 133);
        vm.expectRevert(CurveMath.DustTrade.selector);
        vm.prank(alice);
        u.launchpad.buy(token, 133, 0, vm.getBlockTimestamp());
        uint256 bought = _buyUsdc(alice, token, 100e6);
        assertGt(bought, 0);
        vm.expectRevert(CurveMath.DustTrade.selector);
        vm.prank(alice);
        u.launchpad.previewSell(token, 1 ether);
    }

    function test_graduationSeedsUsdcPoolAtClosingPriceAndLocksLp() public {
        address token = _readyUsdc();
        CurveUsdcLaunchpad.Market memory m = u.launchpad.market(token);
        assertEq(uint8(m.state), uint8(CurveUsdcLaunchpad.State.Ready));
        assertEq(m.realQuote, USDC_TARGET);
        address pool = u.launchpad.graduate(token);
        assertEq(pool, icarus.getPool(token, USDC_E, false));
        assertEq(icarus.getPool(token, address(weth), false), address(0));
        assertEq(usdc.balanceOf(pool), USDC_TARGET);
        assertEq(IERC20(token).balanceOf(pool), 160_000_000 ether);
        assertEq(IERC20(token).totalSupply(), 960_000_000 ether);
        assertEq(u.launchpad.totalRealQuote(), 0);
        assertEq(u.locker.tokenOf(pool), token);
        assertEq(IIcarusPool(pool).balanceOf(address(u.locker)) + 1_000, IIcarusPool(pool).totalSupply());
        assertEq(IERC20(token).balanceOf(address(u.launchpad)), 0);
        assertTrue(CurveToken(token).unlocked());
        assertGt(u.buybackTreasury.seedObservations(token), 0);
    }

    function test_graduatedAdapterTradesBothDirectionsInUsdc() public {
        address token = _readyUsdc();
        u.launchpad.graduate(token);
        usdc.mint(alice, 10e6);
        vm.startPrank(alice);
        usdc.approve(address(u.swapAdapter), 10e6);
        uint256 out = u.swapAdapter.quoteExactIn(token, true, 10e6);
        assertEq(u.swapAdapter.swapExactIn(token, true, 10e6, out, vm.getBlockTimestamp()), out);
        IERC20(token).approve(address(u.swapAdapter), out);
        uint256 returned = u.swapAdapter.quoteExactIn(token, false, out);
        assertEq(u.swapAdapter.swapExactIn(token, false, out, returned, vm.getBlockTimestamp()), returned);
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), returned);
        assertEq(usdc.balanceOf(address(u.swapAdapter)), 0);
    }

    function test_graduationMatchesSyncedUsdcDonation() public {
        address token = _readyUsdc();
        address pool = icarus.createPool(token, USDC_E, false);
        usdc.mint(pool, 100e6);
        MockIcarusPool(pool).sync();
        u.launchpad.graduate(token);
        assertEq(usdc.balanceOf(pool), USDC_TARGET + 100e6);
        assertEq(IERC20(token).balanceOf(pool), 162_000_000 ether);
    }

    function test_abortReopensUsdcSellsAfterTimeout() public {
        address token = _readyUsdc();
        vm.warp(vm.getBlockTimestamp() + u.launchpad.GRADUATION_TIMEOUT());
        uint256 paid = _sellUsdc(bob, token, 100_000_000 ether);
        assertGt(paid, 0);
        assertEq(uint8(u.launchpad.market(token).state), uint8(CurveUsdcLaunchpad.State.Aborted));
        assertEq(usdc.balanceOf(address(u.launchpad)), u.launchpad.totalRealQuote());
    }

    function test_pausedBuysStillAllowUsdcSellsAndClaims() public {
        address token = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        uint256 bought = _buyUsdc(alice, token, 100e6);
        vm.prank(guardian);
        u.launchpad.pause();
        vm.expectRevert(CurveUsdcLaunchpad.EnforcedPause.selector);
        vm.prank(alice);
        u.launchpad.buy(token, 1e6, 0, vm.getBlockTimestamp());
        assertGt(_sellUsdc(alice, token, bought), 0);
        vm.prank(creator);
        assertGt(u.escrow.claim(USDC_E), 0);
    }

    function test_rescueCannotTakeUsdcReservesAcrossMarkets() public {
        address first = _launchUsdc(0, 0);
        address second = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _buyUsdc(alice, first, 100e6);
        _buyUsdc(bob, second, 200e6);
        vm.expectRevert(CurveUsdcLaunchpad.NotRescuable.selector);
        vm.prank(owner);
        u.launchpad.rescue(USDC_E, owner, 1);
        usdc.mint(address(u.launchpad), 10);
        vm.prank(owner);
        u.launchpad.rescue(USDC_E, owner, 10);
        assertEq(usdc.balanceOf(address(u.launchpad)), u.launchpad.totalRealQuote());
    }

    function test_existingEscrowRejectsUsdcLayer() public {
        address token = _launchUsdc(0, 0);
        vm.expectRevert(CurveFeeEscrow.Unauthorized.selector);
        vm.prank(address(u.launchpad));
        escrow.distribute(token, USDC_E, 1e6, 0);
    }

    function test_targetUpdateOnlyAffectsNewMarketsAndRejectsInvalidPrecision() public {
        address old = _launchUsdc(0, 0);
        vm.prank(owner);
        u.launchpad.setGraduationTarget(12_000e6);
        address next = _launchUsdc(0, 0);
        assertEq(u.launchpad.market(old).initialVirtualQuote, 2_000e6);
        assertEq(u.launchpad.market(next).initialVirtualQuote, 3_000e6);
        vm.expectRevert(CurveMath.InvalidTarget.selector);
        vm.prank(owner);
        u.launchpad.setGraduationTarget(12_000e6 + 1);
        vm.expectRevert(CurveUsdcLaunchpad.InvalidConfig.selector);
        vm.prank(owner);
        u.launchpad.setGraduationTarget(4e6 - 1);
    }

    function test_fivePercentWalletCapClampsUsdcSpend() public {
        UsdcParams memory p = _usdcParams();
        p.walletCapBps = 500;
        u = _deployUsdcCurve(address(this), p);
        address token = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _buyUsdc(alice, token, USDC_TARGET);
        assertEq(IERC20(token).balanceOf(alice), 40_000_000 ether);
        assertGt(usdc.balanceOf(alice), 0);
        vm.expectRevert(CurveUsdcLaunchpad.WalletCapExceeded.selector);
        vm.prank(alice);
        u.launchpad.buy(token, 1e6, 0, vm.getBlockTimestamp());
        _sellUsdc(alice, token, 1_000_000 ether);
        assertEq(u.launchpad.remainingWalletCapacity(token, alice), 1_000_000 ether);
    }

    function testFuzz_roundTripNeverSpendsOtherMarketsReserves(uint64 raw) public {
        uint256 spend = bound(uint256(raw), 1e6, 5_000e6);
        address token = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        uint256 bought = _buyUsdc(alice, token, spend);
        uint256 paid = _sellUsdc(alice, token, bought);
        assertLe(paid, spend);
        assertEq(usdc.balanceOf(address(u.launchpad)), u.launchpad.totalRealQuote());
        assertEq(usdc.balanceOf(address(u.escrow)), u.escrow.totalOwed(USDC_E));
        assertEq(usdc.balanceOf(address(u.buybackTreasury)), u.buybackTreasury.quoteBudget());
    }
}
