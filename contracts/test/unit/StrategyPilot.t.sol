// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveStrategyVault} from "../../contracts/strategy/CurveStrategyVault.sol";
import {CurveStrategyPilotVault} from "../../contracts/strategy/CurveStrategyPilotVault.sol";
import {CurveUsdcStrategyPilot} from "../../contracts/strategy/CurveUsdcStrategyPilot.sol";
import {StrategyPilotDeployment} from "../../scripts/DeployStrategyPilot.s.sol";
import {UsdcFixture} from "../UsdcFixture.sol";

contract StrategyPilotTest is UsdcFixture, StrategyPilotDeployment {
    CurveUsdcStrategyPilot private pilot;
    CurveStrategyPilotVault private vault;
    address private venue = makeAddr("RISEx pilot wallet");
    uint64 private constant MARGIN = 10e6;
    bytes32 private constant INVITE = keccak256("test fixture invite");

    function setUp() public override {
        super.setUp();
        (pilot, vault) = _deployStrategyPilot(
            address(this),
            CurveUsdcLaunchpad.Config({
                owner: owner,
                guardian: guardian,
                treasury: treasury,
                icarusFactory: address(icarus),
                escrow: address(0),
                locker: address(0),
                walletCapBps: 500,
                graduationTarget: USDC_TARGET,
                fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
            }),
            address(escrow.buybackTreasury()),
            PilotRoles(creator, address(this), venue, keccak256(abi.encode(creator, INVITE)))
        );
        usdc.mint(creator, MARGIN + 1e6);
        vm.prank(creator);
        usdc.approve(address(pilot), 1e6);
    }

    function testPilotOnlyLaunchesOneExpectedToken() public {
        address expected = pilot.predictToken(creator);
        vm.expectRevert(CurveUsdcStrategyPilot.PilotLaunchOnly.selector);
        vm.prank(alice);
        pilot.launchPilot(_pilotMeta(), expected, false, MARGIN, 1e6, INVITE);

        vm.expectRevert(CurveUsdcStrategyPilot.PilotLaunchOnly.selector);
        vm.prank(creator);
        pilot.launch(_pilotMeta(), 0, 0, 0, 1e6);

        vm.expectRevert(CurveUsdcStrategyPilot.PilotLaunchOnly.selector);
        vm.prank(creator);
        pilot.launchWithStrategy(
            _pilotMeta(), 0, 0, 0, 1e6, CurveStrategyVault.Policy(venue, 1, false, 0, 10_000, MARGIN, MARGIN)
        );

        vm.expectRevert(CurveUsdcStrategyPilot.InvalidPilotInvite.selector);
        vm.prank(creator);
        pilot.launchPilot(_pilotMeta(), expected, false, MARGIN, 1e6, bytes32(0));

        uint64 overCap = pilot.MAX_PILOT_MARGIN() + 1;
        vm.expectRevert(CurveUsdcStrategyPilot.InvalidPilotMargin.selector);
        vm.prank(creator);
        pilot.launchPilot(_pilotMeta(), expected, false, overCap, 1e6, INVITE);

        address wrong = makeAddr("wrong predicted token");
        vm.expectRevert(abi.encodeWithSelector(CurveUsdcStrategyPilot.UnexpectedToken.selector, wrong, expected));
        vm.prank(creator);
        pilot.launchPilot(_pilotMeta(), wrong, false, MARGIN, 1e6, INVITE);
        assertEq(usdc.allowance(creator, address(pilot)), 1e6);
        assertEq(pilot.predictToken(creator), expected);

        address token = _launchPilot();
        assertEq(token, expected);
        assertEq(pilot.pilotToken(), expected);
        assertEq(vault.accountMarket(venue), expected);
        vm.expectRevert(CurveUsdcStrategyPilot.PilotAlreadyLaunched.selector);
        vm.prank(creator);
        pilot.launchPilot(_pilotMeta(), expected, false, MARGIN, 1e6, INVITE);
    }

    function testCreatorRecoversOnlyIdlePrincipal() public {
        address token = _launchPilot();
        vm.startPrank(creator);
        usdc.approve(address(vault), MARGIN);
        vault.seed(token, MARGIN);
        vm.stopPrank();

        vm.expectRevert(CurveStrategyVault.Unauthorized.selector);
        vm.prank(alice);
        vault.returnIdleFunding();

        vault.sendMargin(token, bytes32(uint256(1)), MARGIN);
        vm.expectRevert(CurveStrategyVault.InvalidAmount.selector);
        vm.prank(creator);
        vault.returnIdleFunding();
        vm.prank(venue);
        usdc.approve(address(vault), MARGIN);
        vault.settleExit(token, bytes32(uint256(2)), MARGIN, 0);

        vm.prank(creator);
        assertEq(vault.returnIdleFunding(), MARGIN);
        assertEq(usdc.balanceOf(creator), MARGIN);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function _launchPilot() private returns (address) {
        address expected = pilot.predictToken(creator);
        vm.prank(creator);
        return pilot.launchPilot(_pilotMeta(), expected, false, MARGIN, 1e6, INVITE);
    }

    function _pilotMeta() private pure returns (CurveUsdcLaunchpad.Metadata memory) {
        return CurveUsdcLaunchpad.Metadata("Strategy pilot", "PLT", "ipfs://strategy-pilot");
    }
}
