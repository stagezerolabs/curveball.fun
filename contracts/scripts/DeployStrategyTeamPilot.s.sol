// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CurveUsdcLaunchpad} from "../contracts/CurveUsdcLaunchpad.sol";
import {CurveUsdcBuybackTreasury} from "../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../contracts/CurveLpLocker.sol";
import {CurveStrategyFeeEscrow} from "../contracts/strategy/CurveStrategyFeeEscrow.sol";
import {CurveStrategyTeamPilotVault} from "../contracts/strategy/CurveStrategyTeamPilotVault.sol";
import {CurveUsdcStrategyTeamPilot} from "../contracts/strategy/CurveUsdcStrategyTeamPilot.sol";

contract DeployStrategyTeamPilot is Script {
    address private constant QUOTE = 0xe436820ba0C69702c1d3E601d421c0eF38262739;
    address private constant EXISTING_LAUNCHPAD = 0xAe6d01620577307974eA6Ab7a26E535dD5B99f21;
    address private constant ORIGINAL_BUYBACK = 0x402524223D629A7bf59b94DB0798a6D4995d5B0E;
    address private constant FACTORY = 0xEe10C6a0f158bFEeef3d48Dc0D26130Cf6115615;
    address private constant DEPLOYER = 0xd07988eCBCf446b9650dC93Ed9c61Bf97F02a8d3;
    address private constant OWNER = 0xC7FD90b14110D4b4a1854c9b1A14aC934f1d2f5d;
    address private constant TREASURY = 0x7e6B1bEfC7dd622c20961140779eF61cd9C62Ce4;

    error InvalidProductionDeployment();

    function run() external returns (CurveUsdcStrategyTeamPilot launchpad, CurveStrategyTeamPilotVault vault) {
        if (block.chainid != 4153) revert InvalidProductionDeployment();
        address operator = vm.envAddress("RISEX_TEAM_PILOT_OPERATOR");
        CurveUsdcLaunchpad live = CurveUsdcLaunchpad(EXISTING_LAUNCHPAD);
        if (
            operator == address(0) || live.quoteToken() != QUOTE || live.icarusFactory() != FACTORY
                || live.owner() != OWNER || live.guardian() != DEPLOYER || live.treasury() != TREASURY
        ) revert InvalidProductionDeployment();

        CurveUsdcLaunchpad.Config memory config = CurveUsdcLaunchpad.Config({
            owner: OWNER,
            guardian: DEPLOYER,
            treasury: TREASURY,
            icarusFactory: FACTORY,
            escrow: address(0),
            locker: address(0),
            walletCapBps: live.walletCapBps(),
            graduationTarget: live.graduationTarget(),
            fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
        });

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        if (deployer != DEPLOYER) revert InvalidProductionDeployment();
        uint256 nonce = vm.getNonce(deployer);
        address predictedEscrow = vm.computeCreateAddress(deployer, nonce + 1);
        address predictedBuyback = vm.computeCreateAddress(deployer, nonce + 2);
        address predictedLaunchpad = vm.computeCreateAddress(deployer, nonce + 4);

        vault = new CurveStrategyTeamPilotVault(predictedLaunchpad, predictedEscrow, QUOTE, FACTORY, operator);
        config.escrow = address(
            new CurveStrategyFeeEscrow(predictedLaunchpad, QUOTE, FACTORY, OWNER, predictedBuyback, address(vault))
        );
        address buyback = address(
            new CurveUsdcBuybackTreasury(predictedLaunchpad, predictedEscrow, QUOTE, FACTORY, OWNER, ORIGINAL_BUYBACK)
        );
        if (config.escrow != predictedEscrow || buyback != predictedBuyback) revert InvalidProductionDeployment();
        config.locker = address(new CurveLpLocker(predictedLaunchpad, predictedEscrow));
        launchpad = new CurveUsdcStrategyTeamPilot(config);
        if (address(launchpad) != predictedLaunchpad || address(launchpad.strategyVault()) != address(vault)) {
            revert InvalidProductionDeployment();
        }
        vm.stopBroadcast();

        console2.log("RISEX_TEAM_PILOT_LAUNCHPAD", address(launchpad));
        console2.log("RISEX_TEAM_PILOT_VAULT", address(vault));
    }
}
