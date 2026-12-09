# Stablecoin curve buys

## Intended behavior

A buyer chooses a stablecoin amount and receives curve tokens through one atomic transaction from their smart wallet. The wallet swaps the stablecoin to WETH and calls the existing launchpad. Sells continue to return WETH.

RISE session keys should remove repeat wallet prompts after the user grants limited trading permissions. A wallet without an active session should request confirmation for the atomic batch. Neither path should silently run separate transactions.

## Execution design

The launchpad credits the caller in `held` and applies wallet caps to that address. Executing all calls from the user's smart wallet preserves that accounting. A shared router would become the buyer and would require changes to the launchpad's ownership model. The smart wallet batch is the chosen design.

`src/sdk/stablecoinBuy.ts` owns quotes, route verification, batch construction, and receipt verification. `src/sdk/stablecoinRoutes.ts` exports the recorded mainnet USDC.e route. The existing WETH SDK and trade store do not change in this first increment.

The batch resets the stablecoin allowance, approves the exact input, swaps to the buyer's wallet, and clears the allowance. It then resets the WETH allowance, approves the capped WETH budget, buys, and clears the WETH allowance. Existing allowances to these two spenders are replaced and cleared by the batch.

The router checks its minimum WETH output. The launchpad checks its minimum token output. Both calls share a deadline of at most 60 seconds. With the existing 300 bps setting, the conversion reserves 50 bps and the curve buy reserves 250 bps. The quoted token amount uses the guaranteed WETH budget after the conversion reserve. This split compounds to less than 300 bps under proportional prices. The two onchain minimums are the enforceable limits.

A static call batch cannot feed the swap's variable return value into the buy. The buy therefore spends at most the guaranteed WETH output. Extra output stays in the user's wallet. A curve wallet cap or remaining curve supply can also leave WETH unspent. Quotes expose the expected WETH spend and remainder. The UI must show this behavior before submitting a buy.

The SDK requires advertised atomic support and uses Viem's `forceAtomic: true` with sequential fallback disabled. Confirmation requires one atomic batch receipt and a matching launchpad `Trade` event for the buyer and token. A timeout preserves the batch ID in `PendingStablecoinBuyError`. The SDK never automatically resubmits a timed-out batch.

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
- `make -C contracts test-stablecoin-sdk` invokes the TypeScript batch builder and executes its calldata against the real local launchpad. The wallet and swap router are test contracts. The test proves caller accounting, preservation of existing WETH, allowance cleanup, and rollback after swap or buy failure.
- `bun contracts/scripts/check-stablecoin-route.ts` repeats the live route checks at one block through the ad-hoc research RPC. It never broadcasts.

The contract SDK tests require Foundry FFI and Bun. They skip in the ordinary contract suite. The dedicated Make target explicitly enables them. No production contract changes are required for this increment.

## Remaining work

1. Add a payment selector, six-decimal balance and amount handling, and quote invalidation to the trade flow. Keep stablecoin buys limited to open curves initially.
2. Show guaranteed token output, stablecoin input, unspent WETH, conversion fees, and network fees. Do not assume gas sponsorship.
3. Add explicit RISE session grant, inspection, expiry, and revocation. Verify spend-limit semantics across the stablecoin swap, WETH spend, and approval calls before granting permissions. Avoid wildcard targets or selectors.
4. Add recovery UI for a pending batch ID and inspect its status before retrying.
5. Fork-test the batch against the actual Icarus router and USDC.e token. Complete a real RISE Wallet purchase when its services are reachable.

The published RISE wallet and relay hosts still fail local DNS resolution in this session. Passkey signing, relay support on mainnet, sponsorship, and session-key execution remain unverified. See the separate RISE Wallet integration plan for the existing local trial.

This work stays on `feat/stablecoin-curve-buys`. The app does not expose the new route yet. No production release or onchain transaction is part of this increment.
