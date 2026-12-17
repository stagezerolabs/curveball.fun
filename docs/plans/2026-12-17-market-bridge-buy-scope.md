# Integrated market funding and buying

Status: implemented locally for review following the user's implementation request. Production is unchanged.

## Outcome

Users buy a market token from its existing buy/sell panel using ETH or USDC held
on RISE, Base, Arbitrum, or Ethereum. The panel owns source selection, funding,
conversion when necessary, purchase review, execution, and recovery. No separate
bridge page is needed. The bridge is a step in buying rather than another
destination in the product.

The amount entered means the amount spent from the selected asset and chain.
It never changes silently from a source-chain budget to a destination amount.
The token amount shown before bridging is an estimate. There is a fresh purchase
quote after funds arrive, and the user approves that purchase on RISE.

## Execution boundary

The deployed curve contracts buy for `msg.sender`, including wallet-cap accounting
and token ownership. Neither curve launchpad accepts a separate buy recipient.
A generic bridge executor cannot be inserted as the buyer without changing who
owns and is credited for the position. Existing pre-graduation token restrictions
must also be reviewed before any executor-and-forward design is considered.

Socket supports destination payload execution through an executor contract, but
that facility alone does not solve this market contract boundary. Provider
support for ordinary RISE transfers also does not establish payload execution
support for RISE routes. See
[Socket destination payload documentation](https://docs.socket.tech/integrate/integration-guides/additional-guides/destination-payload).

Recommended first release: one continuous interface, with a bridge transaction
and a separately confirmed destination purchase. Wallet approvals, ETH wrapping,
and conversions may require additional confirmations. Reuse wallet batching where
the current SDK already verifies it; do not promise one signature or cross-chain
atomicity. A future single-source-signature purchase is a separate contract and
wallet architecture project.

## Market panel

- Keep Buy and Sell as the primary modes.
- Buy has one amount input and a combined asset/network selector, such as
  `USDC · Base` or `ETH · RISE`.
- The selector shows balances on each supported chain, with native source gas
  considered separately. RISE WETH remains usable for local WETH-market buys.
- Default to a funded RISE option when available; otherwise suggest a funded
  source. Never switch wallets, spend assets, or change sources automatically.
- Show estimated market tokens received, total route costs, destination purchase
  costs, expected bridge time, and an expandable route review. Label estimated
  token output clearly before bridging.
- Presets and Max use the selected source balance and leave required native gas.
- Local payment uses `Buy TOKEN`. Remote payment uses `Bridge & buy TOKEN`.
- While running, the same panel becomes a progress and recovery view. Selecting
  Sell or visiting another market does not cancel a submitted transfer.

Example: enter `50 USDC` on Base, review funding and the estimated token output,
confirm the source transaction, watch delivery, then confirm the refreshed market
purchase on RISE. The user stays on the market throughout.

Use `USDC` on supported source chains and `USDC.e` on RISE. USD is a valuation
display, not the name of the asset being transferred. This scope does not include
fiat funding or a fiat payment provider.

## Payment coverage

| Market quote asset | User pays | Proposed path |
| --- | --- | --- |
| WETH | ETH | Bridge native ETH when remote; wrap the required amount on RISE and buy through the existing SDK. |
| WETH | USDC | For remote funding, prefer a verified Bungee USDC-to-native-ETH route, then wrap and buy. For RISE funds, reuse the existing USDC.e-to-WETH purchase flow. |
| USDC.e | USDC | Bridge USDC to RISE USDC.e when remote, then use the existing USDC market purchase flow. |
| USDC.e | ETH | Add and verify an ETH-to-USDC.e route, cross-chain or same-chain as appropriate, then buy. |

The current bridge API only accepts matching input/output assets and specific
bridge directions. Supporting both payment currencies on both market types
requires expanding the provider adapter and validating the conversion routes.
Same-chain RISE conversions need explicit support as well. The UI must only
offer combinations that have a verified executable route; unsupported routes
must not silently change the payment asset.

Prefer obtaining the market's required funding asset in the funding route to
avoid unnecessary destination swaps. Confirm route availability, transaction
targets, token addresses, recipient, input/output amounts, and fees for every new
asset pair. ETH is wrapped by the existing wallet flow rather than assuming a
Bungee WETH output route exists.

The first release uses one source asset on one chain per purchase. Combining
partial balances across chains, or automatically bridging only a calculated
shortfall, is outside this release. Spend only the reviewed funding budget;
never consume the user's entire refreshed destination balance.

## Lifecycle and price protection

1. Select market, source chain, payment asset, and source spend amount.
2. Check market availability, wallet capacity, provider route, source funds and
   gas, destination gas, and unresolved operations for this wallet.
3. Review the bridge/conversion quote and estimated purchase, including separate
   bridge and trade slippage. Do not add the two slippage percentages together.
4. Obtain any required source approval and submit the funding transaction once.
5. Track source confirmation and destination delivery as separate events.
6. Verify received funds on RISE, refresh balances and market state, and switch
   the wallet to RISE for the purchase.
7. Quote using the usable delivered budget and obtain a fresh purchase
   confirmation with current token output, minimum output, fees, and deadline.
8. Execute required wrapping, approvals/conversion, and the trade through the
   existing SDK. Track the purchase receipt separately from the bridge status.
9. Report purchase completion only after the purchase is confirmed; refresh the
   position and remaining balance. Display any unspent funding balance.

The market may move, pause, hit a wallet cap, sell out, or graduate while funding
is in flight. Re-read it after delivery. If graduation changes the execution
venue, re-quote through the supported pool adapter and require a fresh review.
Never reuse the pre-bridge token quote or submit a stale deadline.

## Gas

Before funding, account for source-chain approvals and bridge gas, plus RISE gas
for approvals, wrapping, conversions, and buying. Native ETH funding must retain
enough usable ETH for the destination steps. Do not reserve gas twice from both
the quote and the spending budget.

USDC-only wallets with no RISE ETH need a solution before their route is enabled.
Verify whether the actual provider route can deliver a native gas top-up and
include its cost in the review. Otherwise require an ETH funding step within
the same interface before starting USDC funding. Do not assume USDC pays RISE
transaction fees or that all wallets provide gas sponsorship.

## Recovery

Persist a versioned operation tied to wallet, deployment, market address and
factory, source/destination assets, source budget, bridge reference, source and
destination hashes, actual funding received, and purchase stage/hash or batch
reference. Preserve existing saved transfers when migrating storage.

| Event | Required behavior |
| --- | --- |
| Source signature rejected | Return to review; no bridge is considered submitted. |
| Source broadcast result unknown | Preserve the operation and reconcile; do not send again. |
| Bridge pending, status unavailable, or refund pending | Keep tracking with a check-status action; never resubmit automatically. |
| Funds arrive; user declines purchase | Show funds available on RISE and allow a later purchase or keeping the funds. |
| Market becomes unavailable or purchase fails | Preserve delivered funds and the funded intent; re-quote only after the issue is resolved. |
| Purchase broadcast result unknown | Reconcile its hash or wallet batch before another purchase is enabled. |
| Wallet changes | Pause actions and ask for the operation's original wallet to reconnect. |
| Reload or route change | Restore tracking and link back to the original market; never submit a purchase on page load. |
| Refund completes | Show the refund outcome distinctly from a completed purchase. |

Keep app-wide pending-operation visibility after removing the bridge page: a
small wallet/activity entry links back to the market. Legacy standalone transfers
remain viewable in a reusable funding/status sheet. `/bridge` can internally
redirect to markets and expose pending recovery without sending users externally.
Remove the Bridge navigation item and replace existing bridge links with the
inline funding action. Keep transfer recovery available even if the original
market page can no longer trade.

Use wallet-scoped submission locks across market views and tabs. Funding and
purchase state must survive panel unmounts. RISE market reads stay pinned to
RISE while the signing wallet is on the source network; the global network
warning must allow an active funding step without weakening ordinary trading
network checks.

## Implementation boundaries

- Extract reusable funding selectors, quote review, and status UI from BridgePage.
- Add a market purchase coordinator above the panel lifecycle. Compose bridge and
  trade services, and persist the overall intent rather than embedding market
  behavior into the generic bridge hook.
- Give source spend, funding output, purchase budget, and token output distinct
  fields; the current global trade amount must not represent all four.
- Extend the backend's supported asset-pair validation for the required
  conversions. API credentials remain backend-only.
- Reuse existing curve/pool SDK execution, USDC market logic, stablecoin purchase
  support, approvals, and receipt reconciliation.
- Migrate saved operations and navigation only once recovery is reachable from
  the market and the app-wide activity entry.

## Sell scope

Preserve ordinary selling to the market's quote asset on RISE in the first
release. A later `Sell & withdraw` flow can sell first, unwrap WETH or convert
when needed, then bridge the actual proceeds to a selected destination chain.
That operation has its own quote expiry, gas budget, and recovery states; it
should not be implied by the `Bridge & buy` label. Its UI can reuse the same
asset/network selector and operation coordinator.

## Delivery and acceptance

First produce a local review of the panel's idle, source selection, combined
review, progress, funded-but-unpurchased, error, and completed states on desktop
and mobile. Then wire matching-asset funding and the existing purchase paths,
add and verify conversion coverage and gas handling, and finally remove the
standalone bridge page once recovery and navigation have migrated.

Acceptance covers both market quote assets, supported source chains and payment
currencies, curve and graduated markets, source-chain gas, zero RISE ETH,
slippage/expiry, wallet caps, market changes during delivery, rejected signatures,
ambiguous broadcasts, duplicate tabs, refresh/navigation, refunds, legacy saved
transfers, and correct token ownership after purchase. Unsupported combinations
must explain the actual missing route rather than displaying an executable CTA.
Funded end-to-end settlement still needs a separately authorized small transfer;
read-only quotes and synthetic wallet checks cannot prove settlement.

Production remains unchanged during design and local iteration.

## Local implementation

The market Buy panel now includes a combined ETH/USDC and source-network selector.
RISE funds use the existing purchase paths; remote funds use an inline Bungee
review, progress view, and explicit transition into a fresh local purchase quote.
Source amounts and purchase budgets are separate. The purchase uses a conservative
budget based on the funding route's minimum output, with ETH reserved for RISE
fees; surplus delivered funds stay in the wallet. Max is bounded by that budget.

The provider adapter validates separate input/output assets and supports ETH to
USDC.e conversion on RISE through DEX routes. Live read-only checks verified
Base USDC to RISE ETH, Base ETH to RISE USDC.e, and RISE ETH to USDC.e quotes.
RISE USDC.e payments into WETH markets continue to use the existing stablecoin
purchase SDK. If a USDC-funded market purchase lacks RISE ETH, the panel offers a
separate gas-funding step before the purchase funding. Source signing with RISE
Wallet remains unavailable until verified; wallets supporting the source chain
can sign the funding transaction.

An app-level funding provider owns bridge tracking and versioned market purchase
records. It persists the purchase stage before the destination wallet prompt and
the transaction hash before receipt confirmation. Interrupted purchases without
a known hash stay blocked for wallet-activity review; known hashes are reconciled
against RISE receipts. Final curve purchases enforce the minimum from the quote
reviewed after funding, including if price changes during wrapping or approval.

The standalone bridge page and navigation links are removed. `/bridge` internally
redirects to markets. Funding activity remains available across pages, with a
link back to the original market and details for legacy standalone transfers.
Ordinary selling remains on RISE; cross-chain withdrawal after a sale is outside
this implementation.

Local review: `http://localhost:5173/markets/riserbot`. Open Buy, then Pay with to
select an asset and network. The automated browser check is
`scripts/check-market-funding-browser.mjs`; the previous
`scripts/check-bridge-browser.mjs` entrypoint forwards to it. Browser checks use a
synthetic wallet that rejects transactions and never broadcasts. Live quote
checks and synthetic recovery do not establish funded destination settlement.

Validation: TypeScript, the local Docker production build, and 306 frontend/bridge
checks pass. The browser check passes with live dedicated Base ETH and USDC-to-ETH
quotes, cancelled source and destination wallet signatures, desktop/mobile review,
reload recovery, activity navigation, status outages, refund handling, a fresh
destination purchase quote, Max bounded by the funding budget, keeping funds
without buying, and an ambiguous purchase blocking automatic retry. It reports
zero page errors and zero broadcast transactions. The browser check also caught
and now covers an unchanged-amount setter invalidating an otherwise usable quote;
selecting the same amount preserves that quote.
