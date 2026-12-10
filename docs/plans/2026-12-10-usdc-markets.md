# USDC.e market contracts

## Scope

The `feature/usdc-backed-markets` branch adds a separate contract system for USDC.e-denominated markets on RISE mainnet. Existing WETH markets retain their deployed contracts and reserves.

The quote asset is hard-coded to `0xe436820ba0C69702c1d3E601d421c0eF38262739`, the six-decimal USDC.e in `deployments/4153/stablecoin-route.json`. Reserve accounting, buy budgets, sell proceeds, fees and graduation liquidity use micro-USDC units. Launch tokens retain eighteen decimals.

A USDC.e quote describes the market's trading asset. It does not establish a separate fixed redemption floor or a US dollar guarantee.

## Contract structure

A wrapper around the WETH launchpad would still collect WETH reserves and pay sellers WETH. A separate USDC.e launchpad makes the curve reserves and graduation pool use USDC.e directly. The separate launchpad also avoids changing the original implementation's source or constructor policy.

`CurveUsdcLaunchpad` retains the original supply, state machine, fees, opening tax, wallet cap, pause scope, reserve protection and graduation math. It removes the ETH price oracle and charges a fixed 1 USDC.e launch fee. Its constructor requires six decimals at the pinned quote address.

The deployment uses fresh instances of the existing `CurveFeeEscrow`, `CurveLpLocker` and `CurveIcarusSwapAdapter` implementations. The escrow already accepts both quote-token and market-token fees. Its calls to the buyback treasury use the same ABI. The original deployed escrow cannot authorize an additional launchpad or change its quote asset.

`CurveUsdcBuybackTreasury` holds separate budgets for market tokens, USDC.e and WETH. Its operations are:

1. `convert(market)` converts market-token LP fees to USDC.e in the market's graduated pool.
2. `convertQuote()` converts USDC.e to WETH in the factory's existing volatile USDC.e/WETH pool.
3. `buyback()` buys and burns the original launchpad's CURVE token with the WETH budget.

Each swap uses the original treasury's chunk size, reserve impact limit, TWAP comparison and factory pause checks. Observation boundaries start at market graduation, treasury deployment or target selection, as appropriate. Transfers to the treasury do not create spendable budgets without an authorized, backed credit. There is no owner withdrawal function.

The new treasury's owner can select CURVE only once. The selected address must match `curveToken()` on the pinned original buyback treasury and its pool must match the factory's WETH pair. New USDC.e tokens cannot replace CURVE.

## Deployment policy

`CurveUsdcDeploy.sol` predicts and checks the circular singleton addresses. It verifies the quote assets, owners, factory addresses, original treasury and all deployment pointers, including the new swap adapter.

`DeployUsdc.s.sol` pins the original mainnet launchpad and buyback treasury, existing timelock, guardian, protocol treasury and Icarus factory. It checks the existing authorities and requires a timelock delay of at least two days. Production wallet capacity stays at 5% of curve supply.

The script requires `USDC_GRADUATION_TARGET` in micro-USDC. No economic target is selected by this change. The tests use 8,000 USDC.e as a fixture value. The contract's 4 USDC.e minimum is a technical lower bound. The target must divide by four in base units, as required by the existing curve math. Owner updates affect future markets only.

At block 29,255,943, the original buyback treasury reported no selected CURVE token. The activation schedule records `0x65014eDD6ea4A53152780742360Fb4685Abab689`, but a scheduled operation does not prove execution. Both the original activation and the new treasury's target selection must complete before the new treasury can burn CURVE. Fees remain accounted for while activation is pending.

This branch does not broadcast transactions or modify production deployment records. A release also needs reviewed deployment records, ABI exports and timelock operations.

## App integration remaining

The contract layer is independently testable. The app, backend indexer and keeper still use the WETH launchpad configuration. They have not been switched to the new contracts.

Serving both systems requires deployment-specific quote metadata and ABIs throughout the app, separate indexing progress for each launchpad, and quote-aware prices and analytics. The current indexer rejects databases containing another launchpad. That check must be replaced with support for both deployments, without resetting production market data. The new launchpad has no Stork getters, and `quoteLaunchFee()` returns a single six-decimal amount.

The keeper needs a separate USDC.e deployment configuration and the `convertQuote()` step before buybacks. User trades must approve the selected market's quote asset and launchpad. Graduated USDC.e markets use their new swap adapter. The existing USDC.e-to-WETH payment flow belongs to WETH markets and must not route USDC.e-market buys.

## Verification

`make -C contracts test-usdc` runs the USDC.e unit and fuzz tests. `make -C contracts test` also checks the existing non-fork suite and contract sizes.

`RISE_MAINNET_RPC_URL=https://evm.stupidtech.net/v1/4153 make -C contracts test-usdc-fork` exercises the real USDC.e token, Icarus pool minting, swaps, LP fee claims and the two-stage CURVE buyback. The default pinned block is 29,255,943. `FORK_BLOCK` overrides it.

The fork test simulates the original timelock's CURVE activation in local fork state if it has not executed. It sends no transactions to mainnet. All test prices and graduation targets are fixture inputs.

The local verification run passed 194 non-fork tests, including 27 USDC.e tests and the existing invariant suite. One existing optional SDK test was skipped. All three USDC.e mainnet-fork tests passed. The contract size check passed.

The production deployment script also completed a dry run at block 29,255,943, with the pinned deployer and the fixture target of 8,000 USDC.e. That run verified the existing governance checks and the full deployment order. It did not broadcast transactions or select a production graduation target.
