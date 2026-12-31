// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CurveUsdcBuybackTreasury} from "../../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../../contracts/CurveLpLocker.sol";
import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveStrategyFeeEscrow} from "../../contracts/strategy/CurveStrategyFeeEscrow.sol";
import {CurveStrategyTeamPilotVault} from "../../contracts/strategy/CurveStrategyTeamPilotVault.sol";
import {CurveStrategyVault} from "../../contracts/strategy/CurveStrategyVault.sol";
import {CurveUsdcStrategyTeamPilot} from "../../contracts/strategy/CurveUsdcStrategyTeamPilot.sol";
import {UsdcFixture} from "../UsdcFixture.sol";

contract StrategyTeamPilotTest is UsdcFixture {
    uint16 private constant BTC_MARKET = 1;
    uint16 private constant ETH_MARKET = 2;
    uint64 private constant MARGIN = 100e6;
    uint256 private constant FEE = 1e6;
    bytes32 private constant CREATOR_INVITE = keccak256("test fixture creator");
    bytes32 private constant SECOND_INVITE = keccak256("test fixture second creator");

    CurveUsdcStrategyTeamPilot private pilot;
    CurveStrategyTeamPilotVault private vault;
    address private venue = makeAddr("RISEx first venue");
    address private secondVenue = makeAddr("RISEx second venue");

    function setUp() public override {
        super.setUp();
        uint256 nonce = vm.getNonce(address(this));
        address predictedEscrow = vm.computeCreateAddress(address(this), nonce + 1);
        address predictedBuyback = vm.computeCreateAddress(address(this), nonce + 2);
        address predictedLaunchpad = vm.computeCreateAddress(address(this), nonce + 4);
        vault = new CurveStrategyTeamPilotVault(
            predictedLaunchpad, predictedEscrow, USDC_E, address(icarus), address(this)
        );
        CurveStrategyFeeEscrow strategyEscrow = new CurveStrategyFeeEscrow(
            predictedLaunchpad, USDC_E, address(icarus), owner, predictedBuyback, address(vault)
        );
        new CurveUsdcBuybackTreasury(
            predictedLaunchpad,
            address(strategyEscrow),
            USDC_E,
            address(icarus),
            owner,
            address(escrow.buybackTreasury())
        );
        CurveLpLocker strategyLocker = new CurveLpLocker(predictedLaunchpad, address(strategyEscrow));
        pilot = new CurveUsdcStrategyTeamPilot(
            CurveUsdcLaunchpad.Config({
                owner: owner,
                guardian: guardian,
                treasury: treasury,
                icarusFactory: address(icarus),
                escrow: address(strategyEscrow),
                locker: address(strategyLocker),
                walletCapBps: 500,
                graduationTarget: USDC_TARGET,
                fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
            })
        );
        assertEq(address(pilot), predictedLaunchpad);

        vm.startPrank(owner);
        pilot.setMarketAllowed(BTC_MARKET, true);
        pilot.setMarketAllowed(ETH_MARKET, true);
        pilot.approveCreator(creator, venue, _commitment(creator, CREATOR_INVITE));
        pilot.approveCreator(alice, secondVenue, _commitment(alice, SECOND_INVITE));
        vm.stopPrank();
        _fundCreator(creator);
        _fundCreator(alice);
    }

    function testTwoCreatorsLaunchDistinctMarketsAndLockPolicy() public {
        address firstToken = _launchAs(creator, BTC_MARKET, false, 1, CREATOR_INVITE);
        address secondToken = _launchAs(alice, ETH_MARKET, true, 5, SECOND_INVITE);
        assertNotEq(firstToken, secondToken);

        _assertPolicy(firstToken, creator, venue, BTC_MARKET, false, 1, CREATOR_INVITE);
        _assertPolicy(secondToken, alice, secondVenue, ETH_MARKET, true, 5, SECOND_INVITE);
        assertEq(pilot.totalRealQuote(), 0);

        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotAlreadyLaunched.selector);
        vm.prank(creator);
        pilot.launchPilot(_teamMeta(), firstToken, BTC_MARKET, false, 1, MARGIN, FEE, CREATOR_INVITE);

        vm.startPrank(owner);
        pilot.setMarketAllowed(ETH_MARKET, false);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotAlreadyLaunched.selector);
        pilot.approveCreator(alice, secondVenue, _commitment(alice, CREATOR_INVITE));
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotAlreadyLaunched.selector);
        pilot.revokeCreator(alice);
        vm.stopPrank();
        _assertPolicy(secondToken, alice, secondVenue, ETH_MARKET, true, 5, SECOND_INVITE);
    }

    function testMarketApprovalsFollowAllowlistOrder() public {
        uint16[] memory marketIds = new uint16[](3);
        marketIds[0] = ETH_MARKET;
        marketIds[1] = 3;
        marketIds[2] = BTC_MARKET;
        bool[] memory approvals = pilot.marketApprovals(marketIds);
        assertTrue(approvals[0]);
        assertFalse(approvals[1]);
        assertTrue(approvals[2]);
    }

    function testOnlyPilotPathAndValidInputsCanLaunch() public {
        address expected = pilot.predictToken(creator);

        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotLaunchOnly.selector);
        vm.prank(bob);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 1, MARGIN, FEE, CREATOR_INVITE);

        vm.startPrank(creator);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotLaunchOnly.selector);
        pilot.launch(_teamMeta(), 0, 0, 0, FEE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotLaunchOnly.selector);
        pilot.launchWithStrategy(
            _teamMeta(), 0, 0, 0, FEE, CurveStrategyVault.Policy(venue, BTC_MARKET, true, 0, 10_000, MARGIN, MARGIN)
        );
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotInvite.selector);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 1, MARGIN, FEE, SECOND_INVITE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotMarket.selector);
        pilot.launchPilot(_teamMeta(), expected, 3, true, 1, MARGIN, FEE, CREATOR_INVITE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotLeverage.selector);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 0, MARGIN, FEE, CREATOR_INVITE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotLeverage.selector);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 6, MARGIN, FEE, CREATOR_INVITE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotMargin.selector);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 1, MARGIN + 1, FEE, CREATOR_INVITE);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotMargin.selector);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, true, 1, 0, FEE, CREATOR_INVITE);
        vm.expectRevert(
            abi.encodeWithSelector(CurveUsdcStrategyTeamPilot.UnexpectedToken.selector, address(1), expected)
        );
        pilot.launchPilot(_teamMeta(), address(1), BTC_MARKET, true, 1, MARGIN, FEE, CREATOR_INVITE);
        vm.stopPrank();

        assertEq(usdc.allowance(creator, address(pilot)), FEE);
        assertEq(pilot.predictToken(creator), expected);
        assertEq(expected.code.length, 0);
        (,, address deployed) = pilot.pilotCreators(creator);
        assertEq(deployed, address(0));
        assertEq(_launchAs(creator, BTC_MARKET, true, 1, CREATOR_INVITE), expected);
    }

    function testOnlyOwnerCanConfigureAndVenueBindingsAreExclusive() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        vm.prank(bob);
        pilot.setMarketAllowed(5, true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        vm.prank(bob);
        pilot.approveCreator(bob, makeAddr("third venue"), _commitment(bob, CREATOR_INVITE));

        vm.startPrank(owner);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotMarket.selector);
        pilot.setMarketAllowed(0, true);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotMarket.selector);
        pilot.setMarketAllowed(0x8000, true);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotVenueInUse.selector);
        pilot.approveCreator(bob, venue, _commitment(bob, CREATOR_INVITE));
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotVenueInUse.selector);
        pilot.approveCreator(bob, creator, _commitment(bob, CREATOR_INVITE));
        vm.expectRevert(CurveUsdcStrategyTeamPilot.PilotVenueInUse.selector);
        pilot.approveCreator(venue, makeAddr("fourth venue"), _commitment(venue, CREATOR_INVITE));
        vm.stopPrank();
    }

    function testOwnerCanReplaceOrRevokeAnUnusedApproval() public {
        address replacement = makeAddr("replacement venue");
        vm.startPrank(owner);
        pilot.approveCreator(creator, replacement, _commitment(creator, SECOND_INVITE));
        pilot.revokeCreator(alice);
        pilot.approveCreator(bob, venue, _commitment(bob, CREATOR_INVITE));
        vm.stopPrank();

        (address revokedVenue, bytes32 revokedInvite, address revokedToken) = pilot.pilotCreators(alice);
        assertEq(revokedVenue, address(0));
        assertEq(revokedInvite, bytes32(0));
        assertEq(revokedToken, address(0));

        address expected = pilot.predictToken(creator);
        vm.expectRevert(CurveUsdcStrategyTeamPilot.InvalidPilotInvite.selector);
        vm.prank(creator);
        pilot.launchPilot(_teamMeta(), expected, BTC_MARKET, false, 1, MARGIN, FEE, CREATOR_INVITE);
        assertEq(_launchAs(creator, BTC_MARKET, false, 1, SECOND_INVITE), expected);
        assertEq(vault.accountMarket(replacement), expected);
    }

    function testEachCreatorRecoversOnlyTheirIdleFunding() public {
        address firstToken = _launchAs(creator, BTC_MARKET, false, 1, CREATOR_INVITE);
        address secondToken = _launchAs(alice, ETH_MARKET, true, 5, SECOND_INVITE);
        _seed(creator, firstToken, 20e6);
        _seed(alice, secondToken, 40e6);

        vm.expectRevert(CurveStrategyVault.Unauthorized.selector);
        vm.prank(alice);
        vault.returnIdleFunding(firstToken);

        vault.sendMargin(firstToken, bytes32(uint256(1)), 10e6);
        vm.expectRevert(CurveStrategyVault.InvalidAmount.selector);
        vm.prank(creator);
        vault.returnIdleFunding(firstToken);

        vm.prank(venue);
        usdc.approve(address(vault), 10e6);
        vault.settleExit(firstToken, bytes32(uint256(2)), 10e6, 0);

        vm.prank(creator);
        assertEq(vault.returnIdleFunding(firstToken), 20e6);
        assertEq(usdc.balanceOf(address(vault)), 40e6);
        vm.prank(alice);
        assertEq(vault.returnIdleFunding(secondToken), 40e6);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function _launchAs(address who, uint16 market, bool short, uint8 leverage, bytes32 invite)
        private
        returns (address)
    {
        address expected = pilot.predictToken(who);
        vm.prank(who);
        return pilot.launchPilot(_teamMeta(), expected, market, short, leverage, MARGIN, FEE, invite);
    }

    function _assertPolicy(
        address token,
        address who,
        address account,
        uint16 market,
        bool short,
        uint8 leverage,
        bytes32 invite
    ) private view {
        {
            (address approvedVenue, bytes32 inviteHash, address launchedToken) = pilot.pilotCreators(who);
            assertEq(approvedVenue, account);
            assertEq(inviteHash, _commitment(who, invite));
            assertEq(launchedToken, token);
        }
        CurveStrategyVault.Policy memory expected =
            CurveStrategyVault.Policy(account, market, short, 0, uint16(leverage) * 10_000, MARGIN, MARGIN * leverage);
        assertEq(vault.policyHash(token), keccak256(abi.encode(uint256(1), block.chainid, pilot, token, expected)));
        assertEq(vault.accountMarket(account), token);
        assertEq(pilot.market(token).taxBps, 0);
    }

    function _fundCreator(address who) private {
        usdc.mint(who, FEE);
        vm.prank(who);
        usdc.approve(address(pilot), FEE);
    }

    function _seed(address who, address token, uint256 amount) private {
        usdc.mint(who, amount);
        vm.startPrank(who);
        usdc.approve(address(vault), amount);
        vault.seed(token, amount);
        vm.stopPrank();
    }

    function _commitment(address who, bytes32 invite) private pure returns (bytes32) {
        return keccak256(abi.encode(who, invite));
    }

    function _teamMeta() private pure returns (CurveUsdcLaunchpad.Metadata memory) {
        return CurveUsdcLaunchpad.Metadata("Team pilot", "TEAM", "ipfs://strategy-team-pilot");
    }
}
