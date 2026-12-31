// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveUsdcBuybackTreasury} from "../../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../../contracts/CurveLpLocker.sol";
import {CurveStrategyFeeEscrow} from "../../contracts/strategy/CurveStrategyFeeEscrow.sol";
import {CurveStrategyVault} from "../../contracts/strategy/CurveStrategyVault.sol";
import {CurveUsdcStrategyLaunchpad} from "../../contracts/strategy/CurveUsdcStrategyLaunchpad.sol";
import {UsdcFixture} from "../UsdcFixture.sol";
import {MockIcarusPool} from "../mocks/MockIcarus.sol";

contract StrategyLaunchTest is UsdcFixture {
    CurveUsdcStrategyLaunchpad private strategyLaunchpad;
    CurveStrategyVault private vault;
    CurveStrategyFeeEscrow private strategyEscrow;
    CurveUsdcBuybackTreasury private sharedBuyback;
    CurveLpLocker private strategyLocker;

    address private operator = makeAddr("strategy operator");
    address private venueAccount = makeAddr("isolated venue account");

    function setUp() public override {
        super.setUp();
        uint256 nonce = vm.getNonce(address(this));
        address predictedEscrow = vm.computeCreateAddress(address(this), nonce + 1);
        address predictedBuyback = vm.computeCreateAddress(address(this), nonce + 2);
        address predictedLaunchpad = vm.computeCreateAddress(address(this), nonce + 4);
        vault = new CurveStrategyVault(predictedLaunchpad, predictedEscrow, USDC_E, address(icarus), operator);
        strategyEscrow = new CurveStrategyFeeEscrow(
            predictedLaunchpad, USDC_E, address(icarus), owner, predictedBuyback, address(vault)
        );
        sharedBuyback = new CurveUsdcBuybackTreasury(
            predictedLaunchpad,
            address(strategyEscrow),
            USDC_E,
            address(icarus),
            owner,
            address(escrow.buybackTreasury())
        );
        strategyLocker = new CurveLpLocker(predictedLaunchpad, address(strategyEscrow));
        strategyLaunchpad = new CurveUsdcStrategyLaunchpad(
            CurveUsdcLaunchpad.Config({
                owner: owner,
                guardian: guardian,
                treasury: treasury,
                icarusFactory: address(icarus),
                escrow: address(strategyEscrow),
                locker: address(strategyLocker),
                walletCapBps: 10_000,
                graduationTarget: USDC_TARGET,
                fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
            })
        );
        assertEq(address(strategyLaunchpad), predictedLaunchpad);
    }

    function testReviewVectorWithoutCreatorTax() public {
        address token = _strategyLaunch(_policy(venueAccount, 2_500), 0);
        _creditQuoteFee(token, 75e6, 0);

        assertEq(strategyEscrow.strategyClaimable(token), 9_375_000);
        assertEq(strategyEscrow.claimable(creator, USDC_E), 28_125_000);
        assertEq(strategyEscrow.claimable(treasury, USDC_E), 18_750_000);
        assertEq(sharedBuyback.quoteBudget(), 18_750_000);
        assertEq(strategyEscrow.totalOwed(USDC_E), 56_250_000);
        assertEq(usdc.balanceOf(address(strategyEscrow)), 56_250_000);
    }

    function testReviewVectorIncludesCreatorTax() public {
        address token = _strategyLaunch(_policy(venueAccount, 2_500), 0);
        _creditQuoteFee(token, 75e6, 50e6);

        assertEq(strategyEscrow.strategyClaimable(token), 21_875_000);
        assertEq(strategyEscrow.claimable(creator, USDC_E), 65_625_000);
        assertEq(strategyEscrow.claimable(treasury, USDC_E), 18_750_000);
        assertEq(sharedBuyback.quoteBudget(), 18_750_000);
        assertEq(strategyEscrow.totalOwed(USDC_E), 106_250_000);
    }

    function testFirstBuyUsesLockedPolicyAndLeavesCurveQuoteWithLaunchpad() public {
        CurveStrategyVault.Policy memory policy = _policy(venueAccount, 2_500);
        address token = _strategyLaunch(policy, 250e6);
        uint256 firstBuyCredit = strategyEscrow.strategyClaimable(token);
        uint256 curveReserve = strategyLaunchpad.totalRealQuote();
        uint256 bought = IERC20(token).balanceOf(creator);

        assertGt(firstBuyCredit, 0);
        assertGt(bought, 0);
        assertEq(strategyLaunchpad.market(token).realQuote, curveReserve);
        assertEq(usdc.balanceOf(address(strategyLaunchpad)), curveReserve);
        bytes32 expectedHash = keccak256(abi.encode(uint256(1), block.chainid, strategyLaunchpad, token, policy));
        assertEq(vault.policyHash(token), expectedHash);
        assertEq(vault.accountMarket(venueAccount), token);

        assertEq(strategyEscrow.fundStrategy(token), firstBuyCredit);
        assertEq(strategyEscrow.fundStrategy(token), 0);
        assertEq(usdc.balanceOf(address(strategyLaunchpad)), curveReserve);
        assertEq(usdc.balanceOf(address(vault)), firstBuyCredit);
        assertEq(_funding(token), firstBuyCredit);

        vm.expectRevert(CurveStrategyVault.Unauthorized.selector);
        vm.prank(creator);
        vault.configure(token, policy);
    }

    function testOrdinaryLaunchOnStrategyDeploymentKeepsFullCreatorClaim() public {
        _prepareLaunch(0);
        vm.prank(creator);
        (address token,) = strategyLaunchpad.launch(_strategyMeta(), 0, 0, 0, 1e6);
        _creditQuoteFee(token, 75e6, 50e6);

        assertEq(vault.policyHash(token), bytes32(0));
        assertEq(strategyEscrow.strategyClaimable(token), 0);
        assertEq(strategyEscrow.claimable(creator, USDC_E), 87_500_000);
        assertEq(sharedBuyback.quoteBudget(), 18_750_000);
    }

    function testZeroAllocationAllowsSeedOnlyPolicy() public {
        address token = _strategyLaunch(_policy(venueAccount, 0), 0);
        _creditQuoteFee(token, 75e6, 50e6);
        _seed(token, 25e6);

        assertNotEq(vault.policyHash(token), bytes32(0));
        assertEq(strategyEscrow.strategyClaimable(token), 0);
        assertEq(strategyEscrow.claimable(creator, USDC_E), 87_500_000);
        assertEq(_funding(token), 25e6);
    }

    function testAllocationCapAndDedicatedAccountAreEnforced() public {
        _prepareLaunch(0);
        vm.expectRevert(CurveStrategyVault.InvalidPolicy.selector);
        vm.prank(creator);
        strategyLaunchpad.launchWithStrategy(_strategyMeta(), 0, 0, 0, 1e6, _policy(venueAccount, 5_001));

        address valid = _strategyLaunch(_policy(venueAccount, 5_000), 0);
        assertEq(vault.accountMarket(venueAccount), valid);
        _prepareLaunch(0);
        vm.expectRevert(CurveStrategyVault.AccountInUse.selector);
        vm.prank(creator);
        strategyLaunchpad.launchWithStrategy(_strategyMeta(), 0, 0, 0, 1e6, _policy(venueAccount, 2_500));
    }

    function testStrategyFeeCreditsAreIndependentAcrossMarketsForSameCreator() public {
        address first = _strategyLaunch(_policy(venueAccount, 2_500), 0);
        address second = _strategyLaunch(_policy(makeAddr("second venue account"), 5_000), 0);
        _creditQuoteFee(first, 75e6, 0);
        _creditQuoteFee(second, 75e6, 0);

        assertEq(strategyEscrow.fundStrategy(first), 9_375_000);
        assertEq(strategyEscrow.strategyClaimable(second), 18_750_000);
        assertEq(_funding(first), 9_375_000);
        assertEq(_funding(second), 0);
        assertEq(strategyEscrow.claimable(creator, USDC_E), 46_875_000);

        vm.prank(creator);
        assertEq(strategyEscrow.claim(USDC_E), 46_875_000);
        assertEq(strategyEscrow.strategyClaimable(second), 18_750_000);
        assertEq(strategyEscrow.fundStrategy(second), 18_750_000);
        assertEq(_funding(second), 18_750_000);
    }

    function testFundedMarketTokenFeesKeepExistingSplitAfterGraduation() public {
        address token = _strategyLaunch(_policy(venueAccount, 2_500), 0);
        MockIcarusPool pool = _graduateStrategy(token);
        uint256 accruedBefore = strategyEscrow.strategyClaimable(token);
        uint256 quoteBuy = 200e6;
        bool quoteIs0 = pool.token0() == USDC_E;
        uint256 tokenBuy = pool.getAmountOut(quoteBuy, USDC_E);
        usdc.mint(address(pool), quoteBuy);
        pool.swap(quoteIs0 ? 0 : tokenBuy, quoteIs0 ? tokenBuy : 0, address(this), "");
        uint256 tokenSell = tokenBuy / 2;
        uint256 quoteSell = pool.getAmountOut(tokenSell, token);
        IERC20(token).transfer(address(pool), tokenSell);
        pool.swap(quoteIs0 ? quoteSell : 0, quoteIs0 ? 0 : quoteSell, address(this), "");

        (uint256 tokenFees, uint256 quoteFees) = strategyLocker.claim(address(pool));

        assertGt(tokenFees, 0);
        assertGt(quoteFees, 0);
        uint256 quoteAllocation = quoteFees * 5_000 / 10_000 * 2_500 / 10_000;
        assertGt(quoteAllocation, 0);
        assertEq(strategyEscrow.strategyClaimable(token), accruedBefore + quoteAllocation);
        assertEq(strategyEscrow.claimable(creator, token), tokenFees * 5_000 / 10_000);
        assertEq(sharedBuyback.tokenBudget(token), tokenFees * 2_500 / 10_000);
    }

    function testMarginAuthorizationCapAndReplay() public {
        address token = _strategyLaunch(_policy(venueAccount, 2_500), 0);
        _seed(token, 125e6);

        vm.expectRevert(CurveStrategyVault.Unauthorized.selector);
        vault.creditFees(token, 1e6);
        vm.expectRevert(CurveStrategyVault.Unauthorized.selector);
        vault.sendMargin(token, "margin", 100e6);

        vm.expectRevert(CurveStrategyVault.CollateralCapExceeded.selector);
        vm.prank(operator);
        vault.sendMargin(token, "margin", 101e6);
        assertFalse(vault.processedOperations("margin"));

        _sendMargin(token, "margin", 100e6);
        assertEq(usdc.balanceOf(venueAccount), 100e6);
        assertEq(_funding(token), 25e6);

        vm.expectRevert(CurveStrategyVault.InvalidOperation.selector);
        vm.prank(operator);
        vault.sendMargin(token, "margin", 1);
    }

    function testSettlementPullsActualReturnAndAllocatesOnlyProfit() public {
        address token = _strategyLaunch(_policy(venueAccount, 0), 0);
        _seed(token, 100e6);
        _sendMargin(token, "margin", 100e6);
        _prepareReturn(130e6);

        vm.expectRevert(CurveStrategyVault.ExitMismatch.selector);
        vm.prank(operator);
        vault.settleExit(token, "exit", 130e6, 31e6);
        assertEq(_budget(token), 0);
        assertFalse(vault.processedOperations("exit"));

        vm.prank(operator);
        vault.settleExit(token, "exit", 130e6, 30e6);
        assertEq(_budget(token), 30e6);
        assertEq(_funding(token), 100e6);
        assertEq(usdc.balanceOf(address(vault)), 130e6);

        vm.expectRevert(CurveStrategyVault.InvalidOperation.selector);
        vm.prank(operator);
        vault.settleExit(token, "exit", 130e6, 30e6);
    }

    function testUnfundedReturnCannotCreateBuybackBudget() public {
        address token = _strategyLaunch(_policy(venueAccount, 0), 0);
        _seed(token, 100e6);
        _sendMargin(token, "margin", 100e6);
        vm.expectRevert();
        vm.prank(operator);
        vault.settleExit(token, "unfunded", 130e6, 30e6);

        assertEq(_budget(token), 0);
        assertFalse(vault.processedOperations("unfunded"));
    }

    function testLossCarryUsesReturnedProfitToRestorePrincipalFirst() public {
        address token = _strategyLaunch(_policy(venueAccount, 0), 0);
        _seed(token, 100e6);
        _sendMargin(token, "margin1", 100e6);
        _settle(token, "loss", 75e6, -25e6);
        assertEq(_funding(token), 75e6);
        assertEq(_budget(token), 0);

        _sendMargin(token, "margin2", 75e6);
        _settle(token, "recovery", 110e6, 35e6);
        assertEq(_funding(token), 100e6);
        assertEq(_budget(token), 10e6);
    }

    function testBuybackStaysPendingUntilCanonicalGraduatedPoolIsReady() public {
        address token = _fundedProfit();
        vm.expectRevert(CurveStrategyVault.PoolUnavailable.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, block.timestamp);

        MockIcarusPool pool = _graduateStrategy(token);
        vm.expectRevert(CurveStrategyVault.ObservationsUnavailable.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, block.timestamp);
        assertEq(_budget(token), 30e6);

        _observe(pool);
        uint256 supplyBefore = IERC20(token).totalSupply();
        uint256 expected = pool.getAmountOut(5e6, USDC_E);
        vm.prank(operator);
        uint256 actual = vault.buyback(token, "buyback", 5e6, expected, block.timestamp);
        assertEq(actual, expected);
        assertEq(IERC20(token).totalSupply(), supplyBefore - expected);
        assertEq(IERC20(token).balanceOf(address(vault)), 0);
        assertEq(_budget(token), 25e6);
        assertEq(_funding(token), 100e6);

        vm.expectRevert(CurveStrategyVault.InvalidOperation.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, block.timestamp);
        assertEq(_budget(token), 25e6);
    }

    function testBuybackRespectsSlippageCapAndMarketBinding() public {
        address token = _fundedProfit();
        MockIcarusPool pool = _graduateStrategy(token);
        _observe(pool);

        uint256 quoted = pool.getAmountOut(5e6, USDC_E);
        vm.expectRevert(CurveStrategyVault.PriceOutsideLimit.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, quoted + 1, block.timestamp);

        vm.expectRevert(CurveStrategyVault.InvalidAmount.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 8e6, 1, block.timestamp);

        address second = _strategyLaunch(_policy(makeAddr("other venue"), 0), 0);
        MockIcarusPool otherPool = _graduateStrategy(second);
        _observe(otherPool);
        vm.expectRevert(CurveStrategyVault.InvalidAmount.selector);
        vm.prank(operator);
        vault.buyback(second, "buyback", 5e6, 1, block.timestamp);
        assertEq(_budget(token), 30e6);
        assertEq(_budget(second), 0);
    }

    function testBuybackRejectsPoolThatDoesNotMatchFactory() public {
        address token = _fundedProfit();
        _graduateStrategy(token);
        vm.mockCall(
            address(icarus),
            abi.encodeWithSelector(icarus.getPool.selector, token, USDC_E, false),
            abi.encode(address(quotePool))
        );

        vm.expectRevert(CurveStrategyVault.PoolUnavailable.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, block.timestamp);
        assertEq(_budget(token), 30e6);
    }

    function testExpiredAndStaleBuybacksDoNotSpendBudget() public {
        address token = _fundedProfit();
        MockIcarusPool pool = _graduateStrategy(token);
        _observe(pool);
        uint256 deadline = vm.getBlockTimestamp();
        vm.warp(deadline + 3 hours + 1);
        vm.expectRevert(CurveStrategyVault.Expired.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, deadline);

        vm.expectRevert(CurveStrategyVault.ObservationsUnavailable.selector);
        vm.prank(operator);
        vault.buyback(token, "buyback", 5e6, 1, vm.getBlockTimestamp());
        assertEq(_budget(token), 30e6);
    }

    function testFuzzFeeConservation(uint16 inputBps, uint64 fee, uint64 tax) public {
        uint16 allocation = uint16(bound(inputBps, 0, 5_000));
        address token = _strategyLaunch(_policy(venueAccount, allocation), 0);
        _creditQuoteFee(token, fee, tax);
        uint256 owed = strategyEscrow.claimable(creator, USDC_E) + strategyEscrow.strategyClaimable(token)
            + strategyEscrow.claimable(treasury, USDC_E);
        assertEq(owed + sharedBuyback.quoteBudget(), uint256(fee) + tax);
        assertEq(owed, strategyEscrow.totalOwed(USDC_E));
        assertEq(owed, usdc.balanceOf(address(strategyEscrow)));
    }

    function _policy(address account, uint16 allocation) private pure returns (CurveStrategyVault.Policy memory) {
        return CurveStrategyVault.Policy({
            venueAccount: account,
            marketId: 1,
            isShort: false,
            creatorAllocationBps: allocation,
            maxLeverageBps: 20_000,
            collateralCap: 100e6,
            notionalCap: 200e6
        });
    }

    function _strategyMeta() private pure returns (CurveUsdcLaunchpad.Metadata memory) {
        return CurveUsdcLaunchpad.Metadata("Strategy market", "STRAT", "ipfs://strategy-market");
    }

    function _prepareLaunch(uint256 firstBuy) private {
        usdc.mint(creator, 1e6 + firstBuy);
        vm.prank(creator);
        usdc.approve(address(strategyLaunchpad), type(uint256).max);
    }

    function _strategyLaunch(CurveStrategyVault.Policy memory policy, uint256 firstBuy)
        private
        returns (address token)
    {
        _prepareLaunch(firstBuy);
        vm.prank(creator);
        (token,) = strategyLaunchpad.launchWithStrategy(_strategyMeta(), 50, firstBuy, 0, 1e6, policy);
    }

    function _creditQuoteFee(address token, uint256 fee, uint256 tax) private {
        // Exercise exact review inputs through the same escrow entry point reached by curve trades.
        usdc.mint(address(strategyEscrow), fee + tax);
        vm.prank(address(strategyLaunchpad));
        strategyEscrow.distribute(token, USDC_E, fee, tax);
    }

    function _seed(address token, uint256 amount) private {
        usdc.mint(creator, amount);
        vm.startPrank(creator);
        usdc.approve(address(vault), amount);
        vault.seed(token, amount);
        vm.stopPrank();
    }

    function _sendMargin(address token, bytes32 operation, uint256 amount) private {
        vm.prank(operator);
        vault.sendMargin(token, operation, amount);
    }

    function _prepareReturn(uint256 amount) private {
        usdc.mint(venueAccount, amount);
        vm.prank(venueAccount);
        usdc.approve(address(vault), amount);
    }

    function _settle(address token, bytes32 operation, uint256 returnedQuote, int256 pnl) private {
        _prepareReturn(returnedQuote);
        vm.prank(operator);
        vault.settleExit(token, operation, returnedQuote, pnl);
    }

    function _fundedProfit() private returns (address token) {
        token = _strategyLaunch(_policy(venueAccount, 0), 0);
        _seed(token, 100e6);
        _sendMargin(token, "margin", 100e6);
        _settle(token, "exit", 130e6, 30e6);
    }

    function _graduateStrategy(address token) private returns (MockIcarusPool pool) {
        vm.warp(vm.getBlockTimestamp() + 5);
        uint256 spend = USDC_TARGET * 102 / 100;
        usdc.mint(bob, spend);
        vm.startPrank(bob);
        usdc.approve(address(strategyLaunchpad), spend);
        strategyLaunchpad.buy(token, spend, 1, vm.getBlockTimestamp());
        vm.stopPrank();
        pool = MockIcarusPool(strategyLaunchpad.graduate(token));
    }

    function _funding(address token) private view returns (uint256 funding) {
        (funding,,,,) = vault.marketBalances(token);
    }

    function _budget(address token) private view returns (uint256 budget) {
        (,,, budget,) = vault.marketBalances(token);
    }
}
