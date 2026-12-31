// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {CurveStrategyVault} from "./CurveStrategyVault.sol";
import {CurveUsdcStrategyLaunchpad} from "./CurveUsdcStrategyLaunchpad.sol";

/// @notice Allows each approved creator to launch one strategy token using a dedicated RISEx account.
contract CurveUsdcStrategyTeamPilot is CurveUsdcStrategyLaunchpad {
    uint64 public constant MAX_PILOT_MARGIN = 100e6;
    uint8 public constant MAX_PILOT_LEVERAGE = 5;

    struct PilotCreator {
        address venueAccount;
        bytes32 inviteHash;
        address token;
    }

    mapping(uint16 marketId => bool) public isMarketAllowed;
    mapping(address creator => PilotCreator) public pilotCreators;
    mapping(address venueAccount => address) private venueCreator;

    event PilotMarketApproval(uint16 indexed marketId, bool allowed);
    event PilotCreatorApproval(address indexed creator, address indexed venueAccount, bytes32 inviteHash);
    event PilotLaunched(
        address indexed creator,
        address indexed token,
        address indexed venueAccount,
        uint16 marketId,
        bool isShort,
        uint8 leverage,
        uint64 marginCap
    );

    error PilotLaunchOnly();
    error PilotAlreadyLaunched();
    error InvalidPilotInvite();
    error InvalidPilotMarket();
    error InvalidPilotMargin();
    error InvalidPilotLeverage();
    error PilotVenueInUse();
    error UnexpectedToken(address expected, address actual);

    constructor(Config memory config) CurveUsdcStrategyLaunchpad(config) {}

    function setMarketAllowed(uint16 marketId, bool allowed) external onlyOwner {
        if (marketId == 0 || marketId >= 0x8000) revert InvalidPilotMarket();
        isMarketAllowed[marketId] = allowed;
        emit PilotMarketApproval(marketId, allowed);
    }

    function marketApprovals(uint16[] calldata marketIds) external view returns (bool[] memory approved) {
        approved = new bool[](marketIds.length);
        for (uint256 i; i < marketIds.length; ++i) {
            approved[i] = isMarketAllowed[marketIds[i]];
        }
    }

    function approveCreator(address creator, address venueAccount, bytes32 inviteHash) external onlyOwner {
        if (
            creator == address(0) || venueAccount == address(0) || venueAccount == creator
                || venueAccount == strategyVault.operator() || venueAccount == address(strategyVault)
                || inviteHash == bytes32(0)
        ) revert InvalidConfig();
        PilotCreator storage approval = pilotCreators[creator];
        if (approval.token != address(0)) revert PilotAlreadyLaunched();
        address currentCreator = venueCreator[venueAccount];
        if (
            (currentCreator != address(0) && currentCreator != creator)
                || pilotCreators[venueAccount].venueAccount != address(0) || venueCreator[creator] != address(0)
        ) revert PilotVenueInUse();

        if (approval.venueAccount != venueAccount) {
            delete venueCreator[approval.venueAccount];
            venueCreator[venueAccount] = creator;
            approval.venueAccount = venueAccount;
        }
        approval.inviteHash = inviteHash;
        emit PilotCreatorApproval(creator, venueAccount, inviteHash);
    }

    function revokeCreator(address creator) external onlyOwner {
        PilotCreator memory approval = pilotCreators[creator];
        if (approval.token != address(0)) revert PilotAlreadyLaunched();
        delete venueCreator[approval.venueAccount];
        delete pilotCreators[creator];
        emit PilotCreatorApproval(creator, address(0), bytes32(0));
    }

    function launchPilot(
        Metadata calldata meta,
        address expectedToken,
        uint16 marketId,
        bool isShort,
        uint8 leverage,
        uint64 marginCap,
        uint256 maxLaunchFee,
        bytes32 inviteCode
    ) external nonReentrant whenNotPaused returns (address token) {
        PilotCreator storage approval = pilotCreators[msg.sender];
        address venueAccount = approval.venueAccount;
        if (venueAccount == address(0)) revert PilotLaunchOnly();
        if (approval.token != address(0)) revert PilotAlreadyLaunched();
        if (keccak256(abi.encode(msg.sender, inviteCode)) != approval.inviteHash) revert InvalidPilotInvite();
        if (!isMarketAllowed[marketId]) revert InvalidPilotMarket();
        if (marginCap == 0 || marginCap > MAX_PILOT_MARGIN) revert InvalidPilotMargin();
        if (leverage == 0 || leverage > MAX_PILOT_LEVERAGE) revert InvalidPilotLeverage();

        token = _launchMarket(meta, 0, maxLaunchFee);
        if (token != expectedToken) revert UnexpectedToken(expectedToken, token);
        approval.token = token;
        strategyVault.configure(
            token,
            CurveStrategyVault.Policy(
                venueAccount, marketId, isShort, 0, uint16(leverage) * 10_000, marginCap, marginCap * leverage
            )
        );
        emit PilotLaunched(msg.sender, token, venueAccount, marketId, isShort, leverage, marginCap);
    }

    function _authorizeStandardLaunch() internal pure override {
        revert PilotLaunchOnly();
    }
}
