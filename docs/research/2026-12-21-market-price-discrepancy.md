# Market card pricing discrepancy investigation

Investigated 2026-12-21 using the public production API, deployed frontend bundle, repository source, and RISE transaction receipts. No application or production changes were made.

## Confirmed cause

The card and header use different definitions of price. This reproduces the reported approximately $58K versus $64K discrepancy without requiring an indexer delay.

- `src/components/MarketList.tsx`: card FDV renders `token.marketCap`.
- `src/markets/api.ts`, `marketRowToToken`: computes that FDV from API `metrics.currentPriceX18` times total supply.
- `services/backend/src/indexing/indexer.mjs`, `indexVenueSwaps` and `rebuildMarketStats`: records a pool swap's quote amount divided by token amount, then uses the latest swap's execution price as `current_price_x18`.
- `src/components/MarketHeader.tsx`: graduated-market FDV instead uses `poolPrice * supply`.
- `src/lib/useGraduatedPoolStats.ts`: reads current pool reserves every 15 seconds and derives their ratio.

Average execution price and the spot price after a trade differ because the trade moves the pool price. Faster polling alone cannot reconcile those definitions.

## Historical reproduction matching the screenshots

Market: `0x65014edd6ea4a53152780742360fb4685abab689` (CURVE).

Pool: `0x79d88ddf6b20424cb735886405fe17852995b620`.

Transaction: [0xbb93828bf966aee390d92a844c62a005449d7ff900ab9d463d2a32cf86744033](https://explorer.risechain.com/tx/0xbb93828bf966aee390d92a844c62a005449d7ff900ab9d463d2a32cf86744033).

This 0.529 WETH buy occurred at 2026-12-21 11:10:43 UTC, block 30245684. That is 12:10:43 Lagos time, consistent with the screenshot's 12:23 clock and “Last trade 12m ago.” There are 20 newer trades in the captured API response, whose total trade count is 1,617, also consistent with the screenshot's 1,597.

Decoded the pool's `Sync(uint256,uint256)` event from this receipt and compared its reserve ratio to the swap's quote/token execution ratio. Repeated the comparison twice with identical results:

| Value | Execution price used by card | Post-trade spot price used by header |
| --- | ---: | ---: |
| WETH per CURVE | 0.00000003894367496544 | 0.00000004292121435842 |
| FDV for 1 billion tokens, WETH | 38.94367496544 | 42.92121435842 |
| Approximate USD FDV at $1,490/ETH | $58,026 | $63,952 |

Spot FDV is **10.21357% higher**. The illustrative $1,490 ETH rate matches the screenshot's approximate dollar values; it is not a separately verified historical exchange-rate observation.

The reproduction asserted that the two FDVs differ by no more than 1%, and failed on both runs with the measured 10.21357% discrepancy. The receipt fixes both prices to the same transaction, eliminating request timing or indexing lag as explanations for this difference.

The chart also derives candles from indexed trade prices. Its FDV readout uses the selected/latest candle close, with historical USD conversion when available. It therefore need not match the header's current spot FDV; a selected historical candle is another valid reason for a difference.

## Confirmed freshness issues

`src/pages/MarketsPage.tsx` loads market data on mount, focus, and visibility changes. Its 15-second periodic reload runs only when at least one token is awaiting graduation. Otherwise an open, continuously visible directory has no regular price refresh. The store's 30-second TTL only gates subsequent calls; it does not schedule them.

Preview statistics refresh independently every 60 seconds via `useMarketPreviewStats`. This fetches the market list again but only returns activity statistics to the caller; it does not update the store's token prices. Consequently percentage changes and volume can refresh while card FDV stays old.

The graduated token page also bypasses the 10-second token reload effect. Its header remains fresher because its separate pool reserve query polls every 15 seconds.

## Latency observations and limits

Sampled the public API around 21:12 UTC, with at most three concurrent requests:

| Endpoint | Elapsed | Response bytes |
| --- | ---: | ---: |
| Health | 608 ms | 629 |
| Market directory, 46 WETH markets | 1,021 ms | 80,967 |
| CURVE detail | 618 ms | 1,815 |
| CURVE trades, limit 100 | 1,156 ms | 95,675 |
| CURVE candles, 1 minute, limit 2000 | 1,755 ms | 353,201 |
| CURVE USD candles, same interval/limit | 1,335 ms | 231,541 |

An earlier individual detail request took 3,445 ms. These are small end-to-end samples from the investigation machine, not latency percentiles or server-only timings. They establish noticeable network wait, not the cause of mobile rendering lag.

The health response showed progressing indexer cursors, including the venue stream, around the observed chain head. No evidence of a prolonged indexer stall was captured during this investigation. A later live comparison showed only a 0.162% difference between indexed execution price and current reserves, illustrating that the mismatch varies with trade size and direction.

The chart requests up to 2,000 ordinary candles every 10 seconds and historical USD candles every 60 seconds. Preview statistics refetch the full directory even when requested for one token. These are concrete opportunities to reduce payload and redundant work; their contribution to mobile frame drops has not been profiled. No directly available browser profiler was used, so scrolling/input lag remains unverified.

## Recommended implementation

1. Define one current valuation for cards, header, sorting, and other current FDV displays: curve spot price before graduation, pool reserve spot price afterward. Preserve execution prices for fills and historical trade charts. Give current valuation and last execution price separate fields and timestamps.
2. Refresh the visible directory on a bounded interval or market events, including graduated markets. Merge current valuations and activity statistics into shared state so a background stats fetch cannot leave FDV stale. Share the quote-to-USD rate.
3. Remove duplicate directory reads for preview statistics; request only required markets. Update chart data incrementally and fetch older candles on demand. Distinguish selected candle FDV from current spot FDV in the chart label.
4. Verify with a large-buy regression based on the transaction above, a directory left open through external trades, and a mobile browser performance trace. Preserve existing data during background refreshes.

No fix, release, or production restart was performed as part of this investigation.

## Subsequent local fix

Implemented after authorization to work on the fix:

- API current valuation uses curve virtual reserves or graduated pool reserves. Graduated last execution price is returned separately. No schema, contract, or indexer changes are required.
- Pool reads use a fixed block, share in-flight work across directory/detail requests, and cache spot valuations for 10 seconds. RPC failures retain a previously valid spot price for at most 60 seconds; an unavailable valuation does not fall back to execution price. Cold pool reads can add RPC latency, with each RPC round bounded by a 2.5-second transport timeout and no retries.
- Cards, sorting, tape, and the backend-enabled token header use the API's current valuation. Market detail and directory refresh every 15 seconds while visible, including graduated markets, and refresh when focus/visibility returns.
- Preview statistics arrive with each token snapshot, removing the separate full-directory request for statistics.
- The chart labels its historical readout “Candle FDV.” USD history refreshes every 15 seconds; the unused quote-candle feed stops polling once USD history is available.

Validation: TypeScript passed; the frontend/API test suite passed (399 tests, 4 database-dependent skips). The local Docker frontend build passed and its API is healthy. `scripts/check-market-pricing-browser.mjs` passed in headless Chromium at a 390-pixel mobile viewport using fixture prices: consistent card/header FDV, combined price/activity updates, automatic graduated-market refresh, hidden-directory pause and resume, USD chart refresh without repeated quote-candle requests, viewport fit, and no page errors. Screenshots were inspected.

An actual local API sample returned the same CURVE spot price and valuation block in directory and detail responses. The directory took 875 ms including pool refreshes; subsequent cached detail responses took 9 ms and 6 ms. These are local samples, not production performance estimates. Physical-device frame-time profiling remains outstanding.

Local review: `http://127.0.0.1:5173/markets` and `http://127.0.0.1:5173/markets/curve`. Only the existing local API container was rebuilt; database migrations and the keeper were not run. Production has not been changed.

## Isolated release verification

The release was prepared directly on production `main` at `0f9aa73626bf29049be7e2baef4f36a6a9a33bf5`. The backed-by-perps branch, its commits, and its unrelated working changes were excluded. The MarketPage strategy import and position panel were also excluded.

The isolated release passes TypeScript, the frontend build, and all backend tests (172 passed, 12 skipped). Frontend tests report 256 passed and one pre-existing source-style failure: a Unicode arrow in `src/components/TradePanel.tsx:668`. Both that file and the enforcing test are unchanged from production `main`. The release leaves them untouched. The pricing browser regression also passes against the isolated release build at a mobile viewport.
