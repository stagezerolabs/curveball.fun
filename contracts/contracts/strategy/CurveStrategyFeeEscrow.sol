// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {CurveFeeEscrow} from "../CurveFeeEscrow.sol";
import {CurveStrategyVault} from "./CurveStrategyVault.sol";

/// @notice Moves a market's opted-in share of creator quote proceeds to its strategy funding balance.
contract CurveStrategyFeeEscrow is CurveFeeEscrow {
    using SafeERC20 for IERC20;

    CurveStrategyVault public immutable strategyVault;
    mapping(address token => uint256) public strategyClaimable;

    event StrategyFeeAccrued(address indexed token, uint256 amount);

    constructor(
        address launchpad_,
        address quoteToken_,
        address factory_,
        address owner_,
        address buyback_,
        address vault_
    ) CurveFeeEscrow(launchpad_, quoteToken_, factory_, owner_, buyback_) {
        strategyVault = CurveStrategyVault(vault_);
        if (
            address(strategyVault.launchpad()) != launchpad_ || address(strategyVault.quoteToken()) != quoteToken_
                || address(strategyVault.factory()) != factory_ || strategyVault.escrow() != address(this)
        ) revert Unauthorized();
    }

    /// @notice Anyone can deliver accrued quote fees to their pre-bound strategy vault.
    function fundStrategy(address token) external nonReentrant returns (uint256 amount) {
        amount = strategyClaimable[token];
        if (amount == 0) return 0;
        strategyClaimable[token] = 0;
        totalOwed[quoteToken] -= amount;
        IERC20(quoteToken).forceApprove(address(strategyVault), amount);
        strategyVault.creditFees(token, amount);
    }

    function _creditStrategy(address token, address asset, uint256 creatorAmount) internal override returns (uint256) {
        if (asset != quoteToken) return 0;
        uint256 amount = Math.mulDiv(creatorAmount, strategyVault.creatorAllocationBps(token), 10_000);
        if (amount == 0) return 0;
        strategyClaimable[token] += amount;
        emit StrategyFeeAccrued(token, amount);
        return amount;
    }

    function _markStrategyGraduated(address token, address pool) internal override {
        strategyVault.markGraduated(token, pool);
    }
}
