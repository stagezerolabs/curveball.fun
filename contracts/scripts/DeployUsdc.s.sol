// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script} from "forge-std/Script.sol";
import {CurveUsdcDeploy} from "./CurveUsdcDeploy.sol";
import {CurveMath} from "../contracts/libraries/CurveMath.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IIcarusFactory, IIcarusPool} from "../contracts/interfaces/IIcarus.sol";
import {CurveUsdcLaunchpad} from "../contracts/CurveUsdcLaunchpad.sol";
import {CurveBuybackTreasury} from "../contracts/CurveBuybackTreasury.sol";
import {CurveLaunchpad} from "../contracts/CurveLaunchpad.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/// @notice Additive RISE mainnet deployment, owned by the existing production timelock.
/// @dev USDC_GRADUATION_TARGET is required in micro-USDC. No dollar target is inferred from WETH.
contract DeployUsdc is Script, CurveUsdcDeploy {
    address internal constant ORIGINAL_BUYBACK = 0x402524223D629A7bf59b94DB0798a6D4995d5B0E;
    address internal constant ORIGINAL_LAUNCHPAD = 0xC2C337301303d8bE4803042425aA5A325d30e6d7;
    address internal constant ICARUS = 0xEe10C6a0f158bFEeef3d48Dc0D26130Cf6115615;
    address internal constant OWNER = 0xC7FD90b14110D4b4a1854c9b1A14aC934f1d2f5d;
    address internal constant GUARDIAN = 0xd07988eCBCf446b9650dC93Ed9c61Bf97F02a8d3;
    address internal constant TREASURY = 0x7e6B1bEfC7dd622c20961140779eF61cd9C62Ce4;
    address internal constant WETH = 0x4200000000000000000000000000000000000006;

    error UsdcPreflight(string check);

    function params() public view returns (UsdcParams memory p) {
        if (block.chainid != 4153) revert UsdcPreflight("RISE mainnet only");
        p = UsdcParams({
            owner: OWNER,
            guardian: GUARDIAN,
            treasury: TREASURY,
            icarusFactory: ICARUS,
            originalBuybackTreasury: ORIGINAL_BUYBACK,
            walletCapBps: 500,
            graduationTarget: vm.envUint("USDC_GRADUATION_TARGET"),
            fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
        });
    }

    function run() external returns (UsdcDeployment memory d) {
        UsdcParams memory p = params();
        preflight(p.graduationTarget);
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        if (deployer != GUARDIAN) revert UsdcPreflight("unexpected deployer");
        d = _deployUsdcCurve(deployer, p);
        vm.stopBroadcast();
    }

    function preflight(uint256 target) public view {
        if (block.chainid != 4153) revert UsdcPreflight("RISE mainnet only");
        if (USDC_E.code.length == 0 || IERC20Metadata(USDC_E).decimals() != 6) revert UsdcPreflight("USDC.e mismatch");
        if (target < 4e6) revert UsdcPreflight("target below minimum");
        CurveMath.initialVirtualQuote(target, 1_000_000_000 ether, 800_000_000 ether);
        address quotePool = IIcarusFactory(ICARUS).getPool(USDC_E, WETH, false);
        if (quotePool == address(0) || IIcarusPool(quotePool).totalSupply() == 0) {
            revert UsdcPreflight("USDC.e/WETH pool unavailable");
        }
        CurveBuybackTreasury original = CurveBuybackTreasury(ORIGINAL_BUYBACK);
        if (
            original.launchpad() != ORIGINAL_LAUNCHPAD || original.owner() != OWNER || original.quoteToken() != WETH
                || address(original.icarusFactory()) != ICARUS
        ) revert UsdcPreflight("original buyback wiring changed");
        CurveLaunchpad originalLaunchpad = CurveLaunchpad(ORIGINAL_LAUNCHPAD);
        if (
            originalLaunchpad.owner() != OWNER || originalLaunchpad.guardian() != GUARDIAN
                || originalLaunchpad.treasury() != TREASURY || address(originalLaunchpad.icarusFactory()) != ICARUS
        ) {
            revert UsdcPreflight("production authority changed");
        }
        TimelockController timelock = TimelockController(payable(OWNER));
        if (!timelock.hasRole(timelock.PROPOSER_ROLE(), GUARDIAN) || !timelock.hasRole(timelock.EXECUTOR_ROLE(), GUARDIAN)) {
            revert UsdcPreflight("Dot timelock roles changed");
        }
        if (timelock.getMinDelay() < 2 days) {
            revert UsdcPreflight("timelock delay too short");
        }
    }
}
