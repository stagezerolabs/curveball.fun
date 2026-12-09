# Stablecoin curve buys

## Intended behavior

A buyer chooses a stablecoin amount and reviews the USDC.e-to-WETH and WETH-to-token rates in a popup before confirming. The wallet swaps the stablecoin through Icarus and buys from the existing launchpad. Sells continue to return WETH.

Smart wallets can combine the calls atomically. Regular wallets approve and confirm each transaction separately. The popup explains which path will run before submission. RISE session permissions remain future work.

## Execution design

The launchpad credits the caller in `held` and applies wallet caps to that address. Both paths execute from the user's own address. A shared router would become the buyer and would require changes to the launchpad's ownership model.

`src/sdk/stablecoinBuy.ts` owns quotes, route verification, batch construction, and receipt verification. `src/sdk/stablecoinRoutes.ts` exports the recorded mainnet USDC.e route. `src/lib/useStablecoinQuote.ts` owns the debounced stablecoin quote and wallet capability query. The trade store submits the displayed quote and updates the existing market caches after confirmation.

The batch resets the stablecoin allowance, approves the exact input, swaps to the buyer's wallet, and clears the allowance. It then resets the WETH allowance, approves the capped WETH budget, buys, and clears the WETH allowance. Existing allowances to these two spenders are replaced and cleared by the batch.

The router checks its minimum WETH output. The launchpad checks its minimum token output. Atomic calls share a deadline of at most 60 seconds. Regular-wallet transactions use a fresh deployment-configured deadline for each step while retaining the reviewed output minimums. With the existing 300 bps setting, the conversion reserves 50 bps and the curve buy reserves 250 bps. The quoted token amount uses the guaranteed WETH budget after the conversion reserve. The two onchain minimums are the enforceable limits.

A static call batch cannot feed the swap's variable return value into the buy. The buy therefore spends at most the guaranteed WETH output. Extra output stays in the user's wallet. A curve wallet cap or remaining curve supply can also leave WETH unspent. Quotes expose the expected WETH spend and remainder. The UI must show this behavior before submitting a buy.

The SDK requires advertised atomic support or an atomic-ready wallet and uses Viem's `forceAtomic: true` with sequential fallback disabled. An atomic-ready wallet must obtain the user's approval to upgrade before submitting. Confirmation requires one atomic batch receipt and a matching launchpad `Trade` event for the buyer and token. A timeout preserves the batch ID in `PendingStablecoinBuyError`. The SDK never automatically resubmits a timed-out batch.

The input offers WETH and USDC.e on configured RISE mainnet curves. Changing payment currency clears the amount. USDC.e balance presets use six decimals, and excess precision is rejected. The summary shows the minimum token output and expected unspent WETH. Sells and graduated pool trades retain their existing payment behavior.

`src/sdk/stablecoinSteps.ts` owns the regular-wallet flow. Its states are stablecoin approval, swap, WETH approval, and curve buy. Each submitted hash is saved before confirmation. A pending transaction is checked before any retry. Confirmed swap output is decoded from WETH transfers, and the curve budget never exceeds that output. The flow does not wrap ETH or swap a second time after a confirmed conversion.

The step flow checks the curve's availability and reviewed token minimum before submitting the swap. A price change can still stop the buy after the swap because these are separate transactions. The WETH remains in the wallet. The popup offers purchase continuation, or **Keep WETH** to end the flow. Reopening an unfinished purchase updates its rates before confirmation. A post-swap quote update changes only the remaining buy. There is no separate refresh control. Approvals are bounded to the stablecoin input and WETH budget. Any unused WETH allowance to the launchpad can remain after a partial fill.

Session storage retains the step, quote, submitted hash, and confirmed swap output across refreshes. It contains public transaction data and amounts, with no wallet secrets. A purchase awaiting confirmation blocks a second USDC.e flow until it is resumed or explicitly ended.

The app saves submitted batch identities in session storage before waiting for confirmation. Pending buys survive page refreshes. The panel offers **Check buy status** and blocks another USDC.e submission until the first batch is confirmed or verified as reverted. Recovery checks the original batch and never sends another purchase. Storage contains the batch ID, chain, and public account and contract addresses.

## Verified route

The first candidate is bridged USDC.e on RISE mainnet, with six decimals. This is not a claim of support for USDT, native USDC, USDR, or stablecoins on other chains.

The route record is `deployments/4153/stablecoin-route.json`. The router address and token appeared in Icarus's published frontend. Blockscout reports a verified, non-proxy router. Its verified ABI includes `getAmountsOut` and `swapExactTokensForTokens` with factory-qualified route tuples.

Live reads at block 29203562 confirmed the router bytecode hash, default factory, WETH address, token metadata, pool, unpaused factory, and a positive quote. The configured launchpad uses the same factory and WETH. These are read-only checks, not proof of a real wallet purchase.

Sources:

- [Icarus frontend](https://icarus.finance/)
- [Verified router](https://explorer.risechain.com/address/0x4015CF08a5b5d325C2F7989Af2Ac591625668A4C?tab=contract)
- [RISE wallet integration](https://docs.risechain.com/docs/rise-wallet/wagmi)

## Verification commands

- `bun test src/sdk/stablecoinBuy.test.ts` checks quotes, encoded calls, account changes, atomic support, and confirmation failures.
- `bun test src/lib/stablecoinTrading.test.ts` checks payment precision and pending-batch restoration.
- `bun test src/sdk/stablecoinSteps.test.ts` checks regular-wallet execution, cancelled buys, transaction timeouts, wallet changes, persistence, and explicit post-swap rate refresh.
- `make -C contracts test-stablecoin-sdk` invokes the TypeScript batch builder and executes its calldata against the real local launchpad. The wallet and swap router are test contracts. The test proves caller accounting, preservation of existing WETH, allowance cleanup, and rollback after swap or buy failure.
- `bun contracts/scripts/check-stablecoin-route.ts` repeats the live route checks at one block through the ad-hoc research RPC. It never broadcasts.

The contract SDK tests require Foundry FFI and Bun. They skip in the ordinary contract suite. The dedicated Make target explicitly enables them. No production contract changes are required for this increment.

## Remaining work

1. Add explicit RISE session grant, inspection, expiry, and revocation. Verify spend-limit semantics across the stablecoin swap, WETH spend, and approval calls before granting permissions. Avoid wildcard targets or selectors.
2. Fork-test the batch against the actual Icarus router and USDC.e token. Complete a real RISE Wallet purchase when its services are reachable.

The published RISE wallet and relay hosts still fail local DNS resolution in this session. Passkey signing, relay support on mainnet, sponsorship, and session-key execution remain unverified. See the separate RISE Wallet integration plan for the existing local trial.

This work stays on `feat/stablecoin-curve-buys`. The local preview exposes the new route. The local Docker stack targets RISE mainnet, not a development chain. Browser verification uses a synthetic wallet and balances with live route quotes. It verifies review before submission, approvals and swap, a cancelled buy, restored progress after refresh, and a successful resumed buy without another swap. Transaction execution and receipts are simulated. No production release or onchain transaction is part of this increment.
