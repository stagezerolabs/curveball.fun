// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {CurveStrategyVault} from "./CurveStrategyVault.sol";

interface IStrategyPilot {
    function pilotCreator() external view returns (address);
    function pilotToken() external view returns (address);
}

contract CurveStrategyPilotVault is CurveStrategyVault {
    using SafeERC20 for IERC20;

    event IdleFundingReturned(address indexed token, address indexed creator, uint256 amount);

    constructor(address launchpad_, address escrow_, address quote_, address factory_, address operator_)
        CurveStrategyVault(launchpad_, escrow_, quote_, factory_, operator_)
    {}

    function returnIdleFunding() external nonReentrant returns (uint256 amount) {
        IStrategyPilot pilot = IStrategyPilot(address(launchpad));
        if (msg.sender != pilot.pilotCreator()) revert Unauthorized();
        address token = pilot.pilotToken();
        if (token == address(0)) revert InvalidMarket();
        MarketBalances storage balances = marketBalances[token];
        amount = balances.funding;
        if (balances.deployedPrincipal != 0 || amount == 0) revert InvalidAmount();
        balances.funding = 0;
        quoteToken.safeTransfer(msg.sender, amount);
        emit IdleFundingReturned(token, msg.sender, amount);
    }
}
