// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CurveUsdcBuybackTreasury} from "../../contracts/CurveUsdcBuybackTreasury.sol";
import {CurveLpLocker} from "../../contracts/CurveLpLocker.sol";
import {CurveUsdcLaunchpad} from "../../contracts/CurveUsdcLaunchpad.sol";
import {CurveStrategyFeeEscrow} from "../../contracts/strategy/CurveStrategyFeeEscrow.sol";
import {CurveStrategyVault} from "../../contracts/strategy/CurveStrategyVault.sol";
import {CurveUsdcStrategyLaunchpad} from "../../contracts/strategy/CurveUsdcStrategyLaunchpad.sol";

interface IRisexCollateral {
    function deposit(address account, address asset, uint256 amount) external;
    function getTokenBalance(address account, address asset) external view returns (int256);
    function withdraw(address account, address asset, uint256 amount) external;
}

contract StrategyLaunchMainnetForkTest is Test {
    address private constant QUOTE = 0xe436820ba0C69702c1d3E601d421c0eF38262739;
    address private constant FACTORY = 0xEe10C6a0f158bFEeef3d48Dc0D26130Cf6115615;
    address private constant ORIGINAL_BUYBACK = 0x402524223D629A7bf59b94DB0798a6D4995d5B0E;
    address private constant COLLATERAL_MANAGER = 0x2C03C7d7e2974C6599b6B108879109281ef3F818;
    uint256 private constant MARGIN = 10e6;

    function test_fork_walletDepositAndImmediateWithdrawalSettleThroughVault() public {
        string memory rpc = vm.envOr("RISE_MAINNET_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            require(!vm.envOr("CI_FORK", false), "RISE_MAINNET_RPC_URL required");
            vm.skip(true);
            return;
        }
        vm.setEvmVersion("osaka");
        vm.createSelectFork(rpc, 30_951_967);
        assertEq(block.chainid, 4153);

        (CurveUsdcStrategyLaunchpad launchpad, CurveStrategyVault vault) = _deployStrategy();
        address creator = makeAddr("fork strategy creator");
        address wallet = makeAddr("fork strategy venue wallet");
        IERC20 quote = IERC20(QUOTE);
        IRisexCollateral collateral = IRisexCollateral(COLLATERAL_MANAGER);
        deal(QUOTE, creator, MARGIN + 1e6);

        vm.startPrank(creator);
        quote.approve(address(launchpad), 1e6);
        (address token,) = launchpad.launchWithStrategy(
            CurveUsdcLaunchpad.Metadata("Fork strategy", "FORK", "ipfs://fork-strategy"),
            0,
            0,
            0,
            1e6,
            CurveStrategyVault.Policy(wallet, 1, false, 0, 10_000, uint64(MARGIN), uint64(MARGIN))
        );
        quote.approve(address(vault), MARGIN);
        vault.seed(token, MARGIN);
        vm.stopPrank();

        vault.sendMargin(token, keccak256("fork margin"), MARGIN);
        assertEq(vault.accountMarket(wallet), token);
        assertEq(quote.balanceOf(wallet), MARGIN);

        vm.startPrank(wallet);
        quote.approve(COLLATERAL_MANAGER, MARGIN);
        collateral.deposit(wallet, QUOTE, MARGIN);
        assertEq(quote.balanceOf(wallet), 0);
        assertEq(collateral.getTokenBalance(wallet, QUOTE), int256(MARGIN * 1e12));
        collateral.withdraw(wallet, QUOTE, MARGIN);
        assertEq(collateral.getTokenBalance(wallet, QUOTE), 0);
        assertEq(quote.balanceOf(wallet), MARGIN);
        quote.approve(address(vault), MARGIN);
        vm.stopPrank();

        vault.settleExit(token, keccak256("fork settlement"), MARGIN, 0);
        (uint256 funding, uint256 principal, uint256 lossCarry, uint256 buybackBudget,) = vault.marketBalances(token);
        assertEq(funding, MARGIN);
        assertEq(principal, 0);
        assertEq(lossCarry, 0);
        assertEq(buybackBudget, 0);
        assertEq(quote.balanceOf(address(vault)), MARGIN);
        assertEq(quote.balanceOf(wallet), 0);
    }

    function _deployStrategy() private returns (CurveUsdcStrategyLaunchpad launchpad, CurveStrategyVault vault) {
        uint256 nonce = vm.getNonce(address(this));
        address expectedEscrow = vm.computeCreateAddress(address(this), nonce + 1);
        address expectedBuyback = vm.computeCreateAddress(address(this), nonce + 2);
        address expectedLaunchpad = vm.computeCreateAddress(address(this), nonce + 4);
        vault = new CurveStrategyVault(expectedLaunchpad, expectedEscrow, QUOTE, FACTORY, address(this));
        CurveStrategyFeeEscrow escrow = new CurveStrategyFeeEscrow(
            expectedLaunchpad, QUOTE, FACTORY, address(this), expectedBuyback, address(vault)
        );
        CurveUsdcBuybackTreasury buyback = new CurveUsdcBuybackTreasury(
            expectedLaunchpad, address(escrow), QUOTE, FACTORY, address(this), ORIGINAL_BUYBACK
        );
        CurveLpLocker locker = new CurveLpLocker(expectedLaunchpad, address(escrow));
        launchpad = new CurveUsdcStrategyLaunchpad(
            CurveUsdcLaunchpad.Config({
                owner: address(this),
                guardian: address(this),
                treasury: makeAddr("fork strategy treasury"),
                icarusFactory: FACTORY,
                escrow: address(escrow),
                locker: address(locker),
                walletCapBps: 500,
                graduationTarget: 5_815_252_696,
                fees: CurveUsdcLaunchpad.FeeDefaults(75, 5_000, 2_500, 50)
            })
        );
        assertEq(address(escrow), expectedEscrow);
        assertEq(address(buyback), expectedBuyback);
        assertEq(address(launchpad), expectedLaunchpad);
    }
}
