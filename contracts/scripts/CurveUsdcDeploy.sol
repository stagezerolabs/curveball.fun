// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CommonBase} from "forge-std/Base.sol";
import {CurveUsdcLaunchpad} from "../contracts/CurveUsdcLaunchpad.sol";
import {CurveFeeEscrow} from "../contracts/CurveFeeEscrow.sol";
import {CurveUsdcBuybackTreasury} from "../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../contracts/CurveLpLocker.sol";
import {CurveIcarusSwapAdapter} from "../contracts/CurveIcarusSwapAdapter.sol";

/// @notice Deploys a separate USDC.e system and verifies its immutable wiring.
/// @dev The existing escrow, locker, token and swap adapter implementations work with six decimals.
abstract contract CurveUsdcDeploy is CommonBase {
    address internal constant USDC_E = 0xe436820ba0C69702c1d3E601d421c0eF38262739;

    struct UsdcParams {
        address owner;
        address guardian;
        address treasury;
        address icarusFactory;
        address originalBuybackTreasury;
        uint16 walletCapBps;
        uint256 graduationTarget;
        CurveUsdcLaunchpad.FeeDefaults fees;
    }

    struct UsdcDeployment {
        CurveUsdcLaunchpad launchpad;
        CurveFeeEscrow escrow;
        CurveLpLocker locker;
        CurveUsdcBuybackTreasury buybackTreasury;
        CurveIcarusSwapAdapter swapAdapter;
    }

    error UsdcAddressPredictionMismatch(address predicted, address actual);
    error UsdcWiringMismatch(string pointer);

    function _deployUsdcCurve(address deployer, UsdcParams memory p) internal returns (UsdcDeployment memory d) {
        uint256 nonce = vm.getNonce(deployer);
        address predicted = vm.computeCreateAddress(deployer, nonce + 3);
        address predictedBuyback = vm.computeCreateAddress(deployer, nonce + 1);
        d.escrow = new CurveFeeEscrow(predicted, USDC_E, p.icarusFactory, p.owner, predictedBuyback);
        d.buybackTreasury = new CurveUsdcBuybackTreasury(
            predicted, address(d.escrow), USDC_E, p.icarusFactory, p.owner, p.originalBuybackTreasury
        );
        if (address(d.buybackTreasury) != predictedBuyback) {
            revert UsdcAddressPredictionMismatch(predictedBuyback, address(d.buybackTreasury));
        }
        d.locker = new CurveLpLocker(predicted, address(d.escrow));
        d.launchpad = new CurveUsdcLaunchpad(
            CurveUsdcLaunchpad.Config({
                owner: p.owner,
                guardian: p.guardian,
                treasury: p.treasury,
                icarusFactory: p.icarusFactory,
                escrow: address(d.escrow),
                locker: address(d.locker),
                walletCapBps: p.walletCapBps,
                graduationTarget: p.graduationTarget,
                fees: p.fees
            })
        );
        if (address(d.launchpad) != predicted) revert UsdcAddressPredictionMismatch(predicted, address(d.launchpad));
        d.swapAdapter = new CurveIcarusSwapAdapter(predicted, USDC_E, p.icarusFactory);
        _checkUsdcWiring(d, p);
    }

    function _checkUsdcWiring(UsdcDeployment memory d, UsdcParams memory p) internal view {
        address launchpad = address(d.launchpad);
        _usdcCheck(d.escrow.launchpad() == launchpad, "escrow.launchpad");
        _usdcCheck(d.escrow.quoteToken() == USDC_E, "escrow.quoteToken");
        _usdcCheck(address(d.escrow.icarusFactory()) == p.icarusFactory, "escrow.icarusFactory");
        _usdcCheck(d.escrow.owner() == p.owner, "escrow.owner");
        _usdcCheck(address(d.escrow.buybackTreasury()) == address(d.buybackTreasury), "escrow.buybackTreasury");
        _usdcCheck(d.buybackTreasury.escrow() == address(d.escrow), "buybackTreasury.escrow");
        _usdcCheck(d.buybackTreasury.launchpad() == launchpad, "buybackTreasury.launchpad");
        _usdcCheck(d.buybackTreasury.quoteToken() == USDC_E, "buybackTreasury.quoteToken");
        _usdcCheck(address(d.buybackTreasury.icarusFactory()) == p.icarusFactory, "buybackTreasury.icarusFactory");
        _usdcCheck(
            address(d.buybackTreasury.originalBuybackTreasury()) == p.originalBuybackTreasury,
            "buybackTreasury.original"
        );
        _usdcCheck(d.buybackTreasury.owner() == p.owner, "buybackTreasury.owner");
        _usdcCheck(d.locker.launchpad() == launchpad, "locker.launchpad");
        _usdcCheck(address(d.locker.escrow()) == address(d.escrow), "locker.escrow");
        _usdcCheck(d.launchpad.escrow() == address(d.escrow), "launchpad.escrow");
        _usdcCheck(d.launchpad.locker() == address(d.locker), "launchpad.locker");
        _usdcCheck(d.launchpad.quoteToken() == USDC_E, "launchpad.quoteToken");
        _usdcCheck(d.launchpad.icarusFactory() == p.icarusFactory, "launchpad.icarusFactory");
        _usdcCheck(d.launchpad.owner() == p.owner, "launchpad.owner");
        _usdcCheck(d.launchpad.guardian() == p.guardian, "launchpad.guardian");
        _usdcCheck(d.launchpad.treasury() == p.treasury, "launchpad.treasury");
        _usdcCheck(d.launchpad.walletCapBps() == p.walletCapBps, "launchpad.walletCapBps");
        _usdcCheck(address(d.swapAdapter.launchpad()) == launchpad, "swapAdapter.launchpad");
        _usdcCheck(d.swapAdapter.quoteToken() == USDC_E, "swapAdapter.quoteToken");
        _usdcCheck(address(d.swapAdapter.icarusFactory()) == p.icarusFactory, "swapAdapter.icarusFactory");
    }

    function _usdcCheck(bool ok, string memory pointer) private pure {
        if (!ok) revert UsdcWiringMismatch(pointer);
    }
}
