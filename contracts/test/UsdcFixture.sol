// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Fixture} from "./Fixture.sol";
import {CurveUsdcDeploy} from "../scripts/CurveUsdcDeploy.sol";
import {CurveBuybackTreasury} from "../contracts/CurveBuybackTreasury.sol";
import {CurveUsdcLaunchpad} from "../contracts/CurveUsdcLaunchpad.sol";
import {MockWETH} from "./mocks/MockWETH.sol";
import {MockIcarusPool} from "./mocks/MockIcarus.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract MockUsdcQuote is MockWETH {
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

/// @dev Both systems coexist. The USDC.e treasury burns the WETH system's selected CURVE.
abstract contract UsdcFixture is Fixture, CurveUsdcDeploy {
    uint256 internal constant USDC_TARGET = 8_000e6;
    MockUsdcQuote internal usdc;
    UsdcDeployment internal u;
    address internal originalCurve;
    MockIcarusPool internal quotePool;

    function setUp() public virtual override {
        super.setUp();
        MockUsdcQuote implementation = new MockUsdcQuote();
        vm.etch(USDC_E, address(implementation).code);
        usdc = MockUsdcQuote(USDC_E);
        originalCurve = _launch(creator, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _sellOut(alice, originalCurve);
        launchpad.graduate(originalCurve);
        CurveBuybackTreasury originalBuybacks = escrow.buybackTreasury();
        vm.prank(owner);
        originalBuybacks.setCurveToken(originalCurve);

        quotePool = MockIcarusPool(icarus.createPool(USDC_E, address(weth), false));
        usdc.mint(address(quotePool), 1_000_000e6);
        weth.mint(address(quotePool), 500 ether);
        quotePool.mint(address(this));
        u = _deployUsdcCurve(address(this), _usdcParams());
    }

    function _usdcParams() internal view returns (UsdcParams memory) {
        return UsdcParams({
            owner: owner,
            guardian: guardian,
            treasury: treasury,
            icarusFactory: address(icarus),
            originalBuybackTreasury: address(escrow.buybackTreasury()),
            walletCapBps: 10_000,
            graduationTarget: USDC_TARGET,
            fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
        });
    }

    function _fundUsdc(address account, uint256 amount) internal {
        usdc.mint(account, amount);
        vm.prank(account);
        usdc.approve(address(u.launchpad), type(uint256).max);
    }

    function _launchUsdc(uint256 firstBuy, uint16 taxBps) internal returns (address token) {
        _fundUsdc(creator, 1e6 + firstBuy);
        vm.prank(creator);
        (token,) = u.launchpad
            .launch(CurveUsdcLaunchpad.Metadata("USDC market", "USD", "ipfs://usdc-market"), taxBps, firstBuy, 0, 1e6);
    }

    function _buyUsdc(address who, address token, uint256 spend) internal returns (uint256) {
        _fundUsdc(who, spend);
        vm.prank(who);
        return u.launchpad.buy(token, spend, 0, vm.getBlockTimestamp());
    }

    function _sellUsdc(address who, address token, uint256 amount) internal returns (uint256) {
        vm.startPrank(who);
        IERC20(token).approve(address(u.launchpad), amount);
        uint256 net = u.launchpad.sell(token, amount, 0, vm.getBlockTimestamp());
        vm.stopPrank();
        return net;
    }

    function _readyUsdc() internal returns (address token) {
        token = _launchUsdc(0, 0);
        vm.warp(vm.getBlockTimestamp() + 5);
        _buyUsdc(bob, token, USDC_TARGET * 102 / 100);
    }

    function _observe(MockIcarusPool pool) internal {
        for (uint256 i; i < 3; ++i) {
            vm.warp(vm.getBlockTimestamp() + 1801);
            pool.sync();
        }
    }
}
