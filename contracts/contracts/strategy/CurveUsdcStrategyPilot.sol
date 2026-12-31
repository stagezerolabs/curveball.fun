// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CurveStrategyVault} from "./CurveStrategyVault.sol";
import {CurveUsdcStrategyLaunchpad} from "./CurveUsdcStrategyLaunchpad.sol";

contract CurveUsdcStrategyPilot is CurveUsdcStrategyLaunchpad {
    address public immutable pilotCreator;
    address public immutable pilotVenueAccount;
    bytes32 public immutable pilotInviteHash;
    uint64 public constant MAX_PILOT_MARGIN = 100e6;
    address public pilotToken;

    error PilotLaunchOnly();
    error PilotAlreadyLaunched();
    error InvalidPilotInvite();
    error InvalidPilotMargin();
    error UnexpectedToken(address expected, address actual);

    constructor(Config memory config, address creator, address venueAccount, bytes32 inviteHash)
        CurveUsdcStrategyLaunchpad(config)
    {
        if (
            creator == address(0) || venueAccount == address(0) || venueAccount == creator
                || venueAccount == strategyVault.operator() || inviteHash == bytes32(0)
        ) revert InvalidConfig();
        pilotCreator = creator;
        pilotVenueAccount = venueAccount;
        pilotInviteHash = inviteHash;
    }

    function launchPilot(
        Metadata calldata meta,
        address expectedToken,
        bool isShort,
        uint64 marginCap,
        uint256 maxLaunchFee,
        bytes32 inviteCode
    ) external nonReentrant whenNotPaused returns (address token) {
        if (msg.sender != pilotCreator) revert PilotLaunchOnly();
        if (pilotToken != address(0)) revert PilotAlreadyLaunched();
        if (keccak256(abi.encode(msg.sender, inviteCode)) != pilotInviteHash) revert InvalidPilotInvite();
        if (marginCap == 0 || marginCap > MAX_PILOT_MARGIN) revert InvalidPilotMargin();
        token = super._launchMarket(meta, 0, maxLaunchFee);
        if (token != expectedToken) revert UnexpectedToken(expectedToken, token);
        pilotToken = token;
        strategyVault.configure(
            token, CurveStrategyVault.Policy(pilotVenueAccount, 1, isShort, 0, 10_000, marginCap, marginCap)
        );
    }

    function _authorizeStandardLaunch() internal view override {
        if (pilotCreator != address(0)) revert PilotLaunchOnly();
    }
}
