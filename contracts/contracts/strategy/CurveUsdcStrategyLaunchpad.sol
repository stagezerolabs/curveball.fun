// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CurveUsdcLaunchpad} from "../CurveUsdcLaunchpad.sol";
import {CurveStrategyFeeEscrow} from "./CurveStrategyFeeEscrow.sol";
import {CurveStrategyVault} from "./CurveStrategyVault.sol";

/// @notice USDC.e curve release that can bind a strategy at launch, before the optional first buy.
contract CurveUsdcStrategyLaunchpad is CurveUsdcLaunchpad {
    CurveStrategyVault public immutable strategyVault;

    constructor(Config memory config) CurveUsdcLaunchpad(config) {
        strategyVault = CurveStrategyFeeEscrow(config.escrow).strategyVault();
        if (
            address(strategyVault.launchpad()) != address(this) || address(strategyVault.quoteToken()) != quoteToken
                || address(strategyVault.factory()) != icarusFactory || strategyVault.escrow() != config.escrow
        ) revert InvalidConfig();
    }

    function launchWithStrategy(
        Metadata calldata meta,
        uint16 taxBps,
        uint256 maxSpend,
        uint256 minOut,
        uint256 maxLaunchFee,
        CurveStrategyVault.Policy calldata policy
    ) external nonReentrant whenNotPaused returns (address token, uint256 tokensOut) {
        _authorizeStandardLaunch();
        token = _launchMarket(meta, taxBps, maxLaunchFee);
        strategyVault.configure(token, policy);
        tokensOut = _firstBuy(token, maxSpend, minOut);
    }
}
