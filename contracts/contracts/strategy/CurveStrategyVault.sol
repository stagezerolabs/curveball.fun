// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CurveToken} from "../CurveToken.sol";
import {IIcarusFactory, IIcarusPool} from "../interfaces/IIcarus.sol";
import {ICurveLaunchpad} from "../interfaces/ICurveLaunchpad.sol";

interface IStrategyIcarusPool is IIcarusPool {
    function observations(uint256 index)
        external
        view
        returns (uint256 timestamp, uint256 reserve0Cumulative, uint256 reserve1Cumulative);
}

/// @notice Separates a market's pending margin, deployed principal and profit-funded buybacks.
/// @dev The operator attests to venue exits. Transfers and budgets are checked on-chain, while
///      venue fills, venue signer permissions and risk controls are reconciled by the operator.
contract CurveStrategyVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant POLICY_VERSION = 1;
    uint256 public constant MAX_CREATOR_ALLOCATION_BPS = 5_000;
    uint256 public constant PROFIT_BUYBACK_BPS = 10_000;
    uint256 public constant MAX_LEVERAGE_BPS = 50_000;
    uint256 public constant BUYBACK_CHUNK_BPS = 2_500;
    uint256 public constant MAX_IMPACT_BPS = 25;
    uint256 public constant SLIPPAGE_BPS = 100;
    uint256 public constant MAX_TWAP_LOOKBACK = 3 hours;
    uint256 private constant BPS = 10_000;
    uint256 private constant TWAP_WINDOWS = 2;

    struct Policy {
        address venueAccount;
        uint16 marketId;
        bool isShort;
        uint16 creatorAllocationBps;
        uint16 maxLeverageBps;
        uint64 collateralCap;
        uint64 notionalCap;
    }

    struct MarketBalances {
        uint256 funding;
        uint256 deployedPrincipal;
        uint256 lossCarry;
        uint256 buybackBudget;
        uint256 seedObservations;
    }

    ICurveLaunchpad public immutable launchpad;
    IERC20 public immutable quoteToken;
    IIcarusFactory public immutable factory;
    address public immutable escrow;
    address public immutable operator;

    mapping(address token => Policy) public policies;
    mapping(address token => bytes32) public policyHash;
    mapping(address venueAccount => address token) public accountMarket;
    mapping(address token => MarketBalances) public marketBalances;
    mapping(bytes32 operation => bool) public processedOperations;

    event PolicyLocked(address indexed token, address indexed creator, address indexed venueAccount, bytes32 hash);
    event SeedDeposited(address indexed token, address indexed creator, uint256 amount);
    event FeesFunded(address indexed token, uint256 amount);
    event MarginSent(address indexed token, bytes32 indexed operation, uint256 amount);
    event ExitSettled(
        address indexed token,
        bytes32 indexed operation,
        uint256 returnedQuote,
        int256 netPnl,
        uint256 profitAllocated,
        uint256 lossCarry
    );
    event BuybackBurned(
        address indexed token, address indexed pool, bytes32 indexed operation, uint256 quoteSpent, uint256 burned
    );

    error Unauthorized();
    error InvalidPolicy();
    error InvalidMarket();
    error AccountInUse();
    error InvalidAmount();
    error TransferMismatch();
    error InvalidOperation();
    error CollateralCapExceeded();
    error ExitMismatch();
    error PoolUnavailable();
    error ObservationsUnavailable();
    error PriceOutsideLimit();
    error Expired();

    constructor(address launchpad_, address escrow_, address quoteToken_, address factory_, address operator_) {
        if (
            launchpad_ == address(0) || escrow_ == address(0) || quoteToken_.code.length == 0
                || factory_.code.length == 0 || operator_ == address(0)
        ) revert InvalidPolicy();
        launchpad = ICurveLaunchpad(launchpad_);
        quoteToken = IERC20(quoteToken_);
        factory = IIcarusFactory(factory_);
        escrow = escrow_;
        operator = operator_;
    }

    function configure(address token, Policy calldata policy) external {
        if (msg.sender != address(launchpad)) revert Unauthorized();
        (address creator,,) = launchpad.feePolicy(token);
        if (creator == address(0) || policyHash[token] != bytes32(0)) revert InvalidMarket();
        if (
            policy.venueAccount == address(0) || policy.venueAccount == address(this) || policy.marketId == 0
                || policy.marketId >= 0x8000 || policy.creatorAllocationBps > MAX_CREATOR_ALLOCATION_BPS
                || policy.maxLeverageBps < BPS || policy.maxLeverageBps > MAX_LEVERAGE_BPS || policy.collateralCap == 0
                || policy.notionalCap == 0
                || policy.notionalCap > uint256(policy.collateralCap) * policy.maxLeverageBps / BPS
        ) revert InvalidPolicy();
        if (accountMarket[policy.venueAccount] != address(0)) revert AccountInUse();

        bytes32 hash = keccak256(abi.encode(POLICY_VERSION, block.chainid, launchpad, token, policy));
        policies[token] = policy;
        policyHash[token] = hash;
        accountMarket[policy.venueAccount] = token;
        emit PolicyLocked(token, creator, policy.venueAccount, hash);
    }

    function creatorAllocationBps(address token) external view returns (uint256) {
        return policies[token].creatorAllocationBps;
    }

    function seed(address token, uint256 amount) external nonReentrant {
        if (policyHash[token] == bytes32(0)) revert InvalidMarket();
        (address creator,,) = launchpad.feePolicy(token);
        if (msg.sender != creator) revert Unauthorized();
        _receiveQuote(creator, amount);
        marketBalances[token].funding += amount;
        emit SeedDeposited(token, creator, amount);
    }

    function creditFees(address token, uint256 amount) external nonReentrant {
        if (msg.sender != escrow) revert Unauthorized();
        if (policyHash[token] == bytes32(0)) revert InvalidMarket();
        _receiveQuote(escrow, amount);
        marketBalances[token].funding += amount;
        emit FeesFunded(token, amount);
    }

    /// @notice Moves prefunded margin to the token's bound account, before the off-chain venue deposit.
    function sendMargin(address token, bytes32 operation, uint256 amount) external nonReentrant {
        _recordOperatorAction(token, operation);
        MarketBalances storage balances = marketBalances[token];
        if (amount == 0 || amount > balances.funding) revert InvalidAmount();
        if (balances.deployedPrincipal + amount > policies[token].collateralCap) revert CollateralCapExceeded();
        balances.funding -= amount;
        balances.deployedPrincipal += amount;
        quoteToken.safeTransfer(policies[token].venueAccount, amount);
        emit MarginSent(token, operation, amount);
    }

    /// @notice Reconciles a fully exited position and simultaneously receives the reported quote proceeds.
    /// @dev Partially closed positions stay pending until a complete exit is reconciled. The operator's
    ///      net P&L includes funding and fees. A net loss reduces returned principal and carries forward.
    function settleExit(address token, bytes32 operation, uint256 returnedQuote, int256 netPnl) external nonReentrant {
        _recordOperatorAction(token, operation);
        MarketBalances storage balances = marketBalances[token];
        uint256 principal = balances.deployedPrincipal;
        if (principal == 0 || returnedQuote > uint256(type(int256).max)) revert ExitMismatch();
        if (int256(returnedQuote) - int256(principal) != netPnl) revert ExitMismatch();
        if (returnedQuote != 0) _receiveQuote(policies[token].venueAccount, returnedQuote);

        balances.deployedPrincipal = 0;
        uint256 returnedPrincipal = Math.min(principal, returnedQuote);
        balances.funding += returnedPrincipal;
        balances.lossCarry += principal - returnedPrincipal;
        uint256 grossProfit = returnedQuote - returnedPrincipal;
        uint256 lossRecovered = Math.min(grossProfit, balances.lossCarry);
        balances.lossCarry -= lossRecovered;
        balances.funding += lossRecovered;
        uint256 profitAllocated = grossProfit - lossRecovered;
        balances.buybackBudget += profitAllocated;
        emit ExitSettled(token, operation, returnedQuote, netPnl, profitAllocated, balances.lossCarry);
    }

    function markGraduated(address token, address pool) external {
        if (msg.sender != escrow) revert Unauthorized();
        if (policyHash[token] != bytes32(0)) {
            marketBalances[token].seedObservations = IIcarusPool(pool).observationLength();
        }
    }

    /// @notice Atomically spends settled buyback quote on the originating market's tokens and burns the output.
    function buyback(address token, bytes32 operation, uint256 amountIn, uint256 minTokensOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 burned)
    {
        _recordOperatorAction(token, operation);
        if (block.timestamp > deadline) revert Expired();
        address poolAddress = launchpad.poolOf(token);
        if (
            poolAddress == address(0) || poolAddress != factory.getPool(token, address(quoteToken), false)
                || factory.isPaused()
        ) revert PoolUnavailable();

        MarketBalances storage balances = marketBalances[token];
        IStrategyIcarusPool pool = IStrategyIcarusPool(poolAddress);
        pool.sync();
        _checkObservations(pool, balances.seedObservations);

        bool quoteIsFirst = pool.token0() == address(quoteToken);
        uint256 output = _buybackQuote(pool, quoteIsFirst, amountIn, minTokensOut, balances.buybackBudget);
        balances.buybackBudget -= amountIn;
        burned = _swapAndBurn(pool, token, quoteIsFirst, amountIn, output);
        emit BuybackBurned(token, poolAddress, operation, amountIn, burned);
    }

    function _swapAndBurn(IStrategyIcarusPool pool, address token, bool quoteIsFirst, uint256 amountIn, uint256 output)
        private
        returns (uint256 burned)
    {
        IERC20 underlying = IERC20(token);
        uint256 initialBalance = underlying.balanceOf(address(this));
        quoteToken.safeTransfer(address(pool), amountIn);
        pool.swap(quoteIsFirst ? 0 : output, quoteIsFirst ? output : 0, address(this), "");
        burned = underlying.balanceOf(address(this)) - initialBalance;
        if (burned < output) revert TransferMismatch();
        CurveToken(token).burn(burned);
    }

    function _checkObservations(IStrategyIcarusPool pool, uint256 seededLength) private view {
        uint256 length = pool.observationLength();
        if (seededLength == 0 || length <= TWAP_WINDOWS + seededLength) revert ObservationsUnavailable();
        (uint256 earliest,,) = pool.observations(length - 1 - TWAP_WINDOWS);
        if (block.timestamp - earliest > MAX_TWAP_LOOKBACK) revert ObservationsUnavailable();
    }

    function _buybackQuote(
        IStrategyIcarusPool pool,
        bool quoteIsFirst,
        uint256 amountIn,
        uint256 minTokensOut,
        uint256 budget
    ) private view returns (uint256 output) {
        (uint256 reserve0, uint256 reserve1,) = pool.getReserves();
        uint256 quoteReserve = quoteIsFirst ? reserve0 : reserve1;
        uint256 budgetChunk = Math.max(1, budget * BUYBACK_CHUNK_BPS / BPS);
        if (
            amountIn == 0 || minTokensOut == 0 || amountIn > budget || amountIn > budgetChunk
                || amountIn > quoteReserve * MAX_IMPACT_BPS / BPS
        ) revert InvalidAmount();
        uint256 fee = factory.getFee(address(pool), false);
        uint256 twapOutput = pool.quote(address(quoteToken), amountIn, TWAP_WINDOWS);
        uint256 twapMinimum = twapOutput * (BPS - fee) / BPS * (BPS - SLIPPAGE_BPS) / BPS;
        output = pool.getAmountOut(amountIn, address(quoteToken));
        if (twapOutput == 0 || output < Math.max(minTokensOut, twapMinimum)) revert PriceOutsideLimit();
    }

    function _receiveQuote(address from, uint256 amount) private {
        if (amount == 0) revert InvalidAmount();
        uint256 initialBalance = quoteToken.balanceOf(address(this));
        quoteToken.safeTransferFrom(from, address(this), amount);
        if (quoteToken.balanceOf(address(this)) - initialBalance != amount) revert TransferMismatch();
    }

    function _recordOperatorAction(address token, bytes32 operation) private {
        if (msg.sender != operator) revert Unauthorized();
        if (policyHash[token] == bytes32(0)) revert InvalidMarket();
        if (operation == bytes32(0) || processedOperations[operation]) revert InvalidOperation();
        processedOperations[operation] = true;
    }
}
