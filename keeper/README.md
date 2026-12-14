# Market keeper

A standalone Node.js worker for the configured Curveball launchpads. It discovers launches and, for each market, takes the one permissionless action it needs. It needs no HTTP server.

The worker is organized by responsibility:

| Path                                   | Purpose                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `main.mjs`                             | Configuration, clients, sweep coordination, polling cadence, and shutdown |
| `abi.mjs`                              | Exported launchpad, escrow, and buyback treasury contract ABIs            |
| `src/features/markets/catalog.mjs`     | Discover launches and track the scan cursor                               |
| `src/features/markets/constants.mjs`   | Read launchpad and treasury configuration                                 |
| `src/features/markets/status.mjs`      | Read a market's current state and token credit                            |
| `src/features/graduation/decision.mjs` | Choose the next market action                                             |
| `src/features/graduation/actions.mjs`  | Simulate graduation, graduate, or abort after timeout                     |
| `src/features/buybacks/actions.mjs`    | Convert market credits and run the shared CURVE buyback                   |
| `src/runtime/retry.mjs`                | Schedule and reset action retries                                         |
| `src/runtime/transactions.mjs`         | Send one wallet transaction at a time                                     |
| `src/runtime/instrument.mjs`           | Sentry initialization, error reporting, and sweep tracing                 |

All tests live under `test/`, grouped to match the feature and runtime modules. Shared mock-chain setup lives in `test/support/`; `test/keeper.test.mjs` checks sweep coordination. `main.mjs` can be imported without starting the worker.

| Market                                                       | Action                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Ready (sold out)                                             | `graduate`. Icarus's pause doesn't matter: graduation never checks it. |
| Ready past `GRADUATION_TIMEOUT`, and `graduate` would revert | `abortGraduation`, which reopens sells                                 |
| Aborted and sold out again                                   | `graduate`                                                             |
| Graduated, with market-token fee credit                      | `buybackTreasury.convert`                                              |

A swap that emits `SwapSkipped` (too few TWAP observations, Icarus paused, or the price outside the band) spends nothing, so the keeper backs off for one hour, then doubles up to six hours. Failed actions retry after a minute, doubling to the same cap.

Before converting a market's fee tokens, the keeper simulates the transaction and requires at least `KEEPER_MIN_CONVERSION_WETH` WETH for WETH markets (default `0.0025`) or `KEEPER_MIN_CONVERSION_USDC` USDC.e for USDC.e markets (default `1`). A successful conversion waits `KEEPER_CONVERSION_COOLDOWN_MS` before that market can convert again (default one hour). A below-minimum simulation also waits for that interval before checking again. Graduation and shared CURVE buybacks continue on their own schedules.

The keeper also runs each treasury's CURVE buyback when its WETH budget is funded and the target is set. For USDC.e markets it first calls `convertQuote()` to exchange the USDC.e budget for WETH, subject to the same WETH output minimum and cooldown. The treasury owner can trigger a burn immediately; a non-owner keeper waits until one day after the last successful buyback. The worker checks the configured launchpad's quote asset at startup.

Set `KEEPER_MAX_BUYBACK_WETH_PER_MILLION_CURVE` to a positive decimal to limit what the keeper will pay per million CURVE, measured in WETH across either treasury. The keeper uses `eth_simulateV1` on its configured RPC to obtain the treasury's simulated `BuybackBurned` event. A simulated skip or a price above the ceiling defers the transaction. A missing quote or an RPC failure prevents submission and uses the failure retry schedule. Confirmed burns log WETH spent and CURVE burned from the receipt. An empty setting runs with the treasury's existing onchain checks. The ceiling applies at preflight and the final price can change before inclusion. Anyone calling the treasury directly uses the contract's onchain checks.

For RISE mainnet, start with this keeper configuration in `deploy/keeper.env`. The API origin can be the Compose service `http://api:8787` when the keeper and API share a network.

```dotenv
KEEPER_MAX_BUYBACK_WETH_PER_MILLION_CURVE=0.042
KEEPER_BUYBACK_HISTORY_MODE=shadow
KEEPER_BUYBACK_HISTORY_API_URL=http://api:8787
KEEPER_BUYBACK_HISTORY_DAYS=14
KEEPER_BUYBACK_HISTORY_DISCOUNT_BPS=500
KEEPER_BUYBACK_HISTORY_START_UTC=2026-12-09
```

The dynamic ceiling is the lower of the fixed ceiling and the median daily close after the configured discount. Each UTC day in the lookback needs a completed candle with trades. The start date is the first full UTC day after CURVE graduated. Increase the lookback as more daily history becomes available. The keeper checks the window on buyback preflights and caches the candle result for up to ten minutes.

In `shadow` mode, the fixed ceiling governs submissions and the keeper logs the dynamic decision for comparison. Switch to `enforce` to apply the lower ceiling. In that mode, gaps in the current window or an unavailable price history API defer buybacks. Use `off` to run with the fixed ceiling alone.

## Run on a VPS

Install a Sentry-supported Node.js release (20.19+, 22.12+, or 23.2+), then from this directory:

```bash
npm ci --omit=dev
npm start
```

Set the `KEEPER_*` environment variables in `.env.example` through your process manager. `npm start` does not load an `.env` file itself. Use a dedicated private key with native ETH for transaction fees; the keeper never needs WETH. Run **one instance** for that wallet and configure automatic restart and log monitoring. The private key must stay on the server; never use a `VITE_` variable or put it in Vercel.

Set `SENTRY_DSN` to the **Curveball Keeper** project DSN in the same process manager or container environment. `npm start` and the Docker image preload Sentry before the keeper starts. Set `SENTRY_ENVIRONMENT=production` and `SENTRY_RELEASE` to `curveball-keeper@<deployed-commit-sha>` so keeper releases stay distinct from backend releases. Tracing samples 10% in production and 100% locally by default; `SENTRY_TRACES_SAMPLE_RATE` can override it. A missing DSN leaves Sentry disabled.

`KEEPER_LAUNCHPAD_ADDRESS` and `KEEPER_DEPLOYMENT_BLOCK` must match the `launchpad` and `deploymentBlock` in `deployments/<chainId>/curveball-oracle-v3.json`, and `KEEPER_CHAIN_ID` must be that chain. The worker scans from that block on every start so it can recover missed launches; there is no persisted cursor. Market reads run with bounded concurrency and wallet transactions run sequentially to preserve nonce order. The default interval is 10 seconds after each sweep finishes. Markets in states that change only slowly are polled at their own cadence instead of every sweep: a trading market every minute, and a graduated market with no token fee credit every ten minutes — so the read cost stays with the markets that can act.

After the USDC.e contracts are deployed and their record is reviewed, set `KEEPER_USDC_LAUNCHPAD_ADDRESS` and `KEEPER_USDC_DEPLOYMENT_BLOCK` together. The same worker then scans both launchpads and sends wallet transactions sequentially. Keep both values unset until that deployment exists. The new treasury's CURVE target must be selected by governance before its burn step can run.

The worker logs submitted transaction hashes, graduations, aborts, buyback skips with their reason, and failures. It has no HTTP health endpoint or built-in alerting. Monitor the process, logs, and keeper ETH balance.

Run `npm test` to check the decision table and the sweep's retry behaviour locally.
