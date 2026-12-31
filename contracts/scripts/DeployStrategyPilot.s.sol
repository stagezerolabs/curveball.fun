// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CommonBase} from "forge-std/Base.sol";
import {CurveUsdcLaunchpad} from "../contracts/CurveUsdcLaunchpad.sol";
import {CurveUsdcBuybackTreasury} from "../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../contracts/CurveLpLocker.sol";
import {CurveStrategyFeeEscrow} from "../contracts/strategy/CurveStrategyFeeEscrow.sol";
import {CurveStrategyPilotVault} from "../contracts/strategy/CurveStrategyPilotVault.sol";
import {CurveUsdcStrategyPilot} from "../contracts/strategy/CurveUsdcStrategyPilot.sol";

abstract contract StrategyPilotDeployment is CommonBase {
    address internal constant PILOT_QUOTE = 0xe436820ba0C69702c1d3E601d421c0eF38262739;

    struct PilotRoles {
        address creator;
        address operator;
        address venueAccount;
        bytes32 inviteHash;
    }

    error InvalidProductionDeployment();

    function _deployStrategyPilot(
        address deployer,
        CurveUsdcLaunchpad.Config memory config,
        address originalBuyback,
        PilotRoles memory roles
    ) internal returns (CurveUsdcStrategyPilot launchpad, CurveStrategyPilotVault vault) {
        uint256 nonce = vm.getNonce(deployer);
        address escrow = vm.computeCreateAddress(deployer, nonce + 1);
        address buyback = vm.computeCreateAddress(deployer, nonce + 2);
        address predictedLaunchpad = vm.computeCreateAddress(deployer, nonce + 4);
        vault =
            new CurveStrategyPilotVault(predictedLaunchpad, escrow, PILOT_QUOTE, config.icarusFactory, roles.operator);
        config.escrow = address(
            new CurveStrategyFeeEscrow(
                predictedLaunchpad, PILOT_QUOTE, config.icarusFactory, config.owner, buyback, address(vault)
            )
        );
        address actualBuyback = address(
            new CurveUsdcBuybackTreasury(
                predictedLaunchpad, escrow, PILOT_QUOTE, config.icarusFactory, config.owner, originalBuyback
            )
        );
        if (config.escrow != escrow || actualBuyback != buyback) revert InvalidProductionDeployment();
        config.locker = address(new CurveLpLocker(predictedLaunchpad, escrow));
        launchpad = new CurveUsdcStrategyPilot(config, roles.creator, roles.venueAccount, roles.inviteHash);
        if (address(launchpad) != predictedLaunchpad || address(launchpad.strategyVault()) != address(vault)) {
            revert InvalidProductionDeployment();
        }
    }
}

contract DeployStrategyPilot is Script, StrategyPilotDeployment {
    address private constant EXISTING_LAUNCHPAD = 0xAe6d01620577307974eA6Ab7a26E535dD5B99f21;
    address private constant ORIGINAL_BUYBACK = 0x402524223D629A7bf59b94DB0798a6D4995d5B0E;
    address private constant FACTORY = 0xEe10C6a0f158bFEeef3d48Dc0D26130Cf6115615;
    address private constant DEPLOYER = 0xd07988eCBCf446b9650dC93Ed9c61Bf97F02a8d3;
    address private constant OWNER = 0xC7FD90b14110D4b4a1854c9b1A14aC934f1d2f5d;
    address private constant TREASURY = 0x7e6B1bEfC7dd622c20961140779eF61cd9C62Ce4;

    function run() external returns (CurveUsdcStrategyPilot launchpad, CurveStrategyPilotVault vault) {
        if (block.chainid != 4153) revert InvalidProductionDeployment();
        PilotRoles memory roles = PilotRoles(
            vm.envAddress("RISEX_PILOT_CREATOR"),
            vm.envAddress("RISEX_PILOT_OPERATOR"),
            vm.envAddress("RISEX_PILOT_VENUE_ACCOUNT"),
            vm.envBytes32("RISEX_PILOT_INVITE_HASH")
        );
        CurveUsdcLaunchpad live = CurveUsdcLaunchpad(EXISTING_LAUNCHPAD);
        if (
            roles.creator == address(0) || roles.operator == address(0) || live.quoteToken() != PILOT_QUOTE
                || live.icarusFactory() != FACTORY || live.owner() != OWNER || live.guardian() != DEPLOYER
                || live.treasury() != TREASURY
        ) {
            revert InvalidProductionDeployment();
        }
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
        (launchpad, vault) = _deployStrategyPilot(deployer, config, ORIGINAL_BUYBACK, roles);
        vm.stopBroadcast();
        console2.log("RISEX_PILOT_LAUNCHPAD", address(launchpad));
        console2.log("RISEX_STRATEGY_VAULTS", address(vault));
    }
}
