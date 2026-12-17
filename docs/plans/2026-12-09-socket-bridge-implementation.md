# Socket bridging implementation plan

Research date: 2026-12-09. Status: initial local implementation on `feat/socket-bridge`. Production access and funded settlement remain unverified.

## Intended behavior

Add a **Bridge** page at `/bridge`. A user connects an EVM wallet, selects Base or Arbitrum, and sends ETH to the same address on RISE mainnet. The page shows the expected ETH received, the minimum received, route provider, fees, source gas estimate, and estimated arrival time before confirmation.

After destination delivery, refresh the RISE balance and offer **Switch to RISE** and **Explore markets**. Buying a token remains a separate user action. Landing in native ETH funds gas and the existing ETH trading path.

These are proposed defaults. The first release supports Base `8453` and Arbitrum `42161` as sources, RISE `4153` as the fixed destination, native ETH on both sides, and the connected address as recipient. Enable each pair only while Socket returns eligible routes. Disable the bridge on testnet and local Anvil deployments.

## Research findings

### Use Socket Swap V3

Socket's migration guide directs legacy Bungee integrations to Swap V3. A quote includes the transaction to submit, and status is tracked by `quoteId`. New code should use this interface rather than the Bungee v1 or Socket v2 tutorials. See the [Bungee migration guide](https://docs.socket.tech/integrate/migration-guide).

The documented EVM flow is quote, optional ERC-20 approval, transaction submission, then status polling. Native ETH needs no ERC-20 approval. See the [API integration guide](https://docs.socket.tech/integrate/integration-guides/socket-api).

The API has a public prototyping endpoint, a domain-whitelisted frontend endpoint, and a dedicated backend endpoint. Production backend access uses `x-api-key` and `affiliate` headers. Keep the key server-side. See [API access](https://docs.socket.tech/integrate/get-api-access).

### RISE routes exist

Read-only requests to the [public supported-chains endpoint](https://public-backend.socket.tech/v3/swap/supported-chains) returned RISE `4153` with sending and receiving enabled. The documented [chain support table](https://docs.socket.tech/about/chain-support) also lists RISE contracts. Neither establishes availability for every token or amount.

Live quote requests returned HTTP 200 for both pairs below. Each used `userOps=tx`, native ETH input and output, `inputAmount=10000000000000000`, `slippage=0.5`, and the public placeholder address `0x000000000000000000000000000000000000dEaD` as sender and receiver. No transaction was signed or broadcast.

| Pair | Returned routes | Suggested route output for 0.01 ETH input |
| --- | --- | --- |
| Base to RISE | Kyo.ag and Socket Intents | 0.009982696560417597 ETH |
| Arbitrum to RISE | Kyo.ag and Socket Intents | 0.009982696560417597 ETH |

These are quote snapshots, not executed transfers or promises of future pricing. The wire response wraps routes under `success` and `result`; parse the actual response against the [OpenAPI schema](https://docs.socket.tech/openapi.json).

Both quote responses included `feeDetails.feeBps=20` without a Curveball fee parameter. Confirm the production affiliate's fee policy with Socket. Display quoted fees and net output. Do not describe the public endpoint as fee-free or add a Curveball surcharge in v1.

The response also reported an admin rule disabling OFT routes to RISE. Use currently returned routes instead of assuming every provider in the chain catalog is available.

### The current wallet setup needs source chains

`src/lib/web3.ts` configures Wagmi with `chains: [activeChain]` and a single transport. The existing stack is RainbowKit, Wagmi, Viem, and React Query. Bridge signing needs Base and Arbitrum chains and transports while the Curveball deployment remains on RISE.

`src/components/Navigation.tsx` treats a connected source-chain wallet as a wrong-network state. On the bridge page, that source chain is expected. Navigation must preserve access to the account and bridge progress without pushing the user back to RISE before signing.

The RISE Wallet connector exists in the local worktree. Its hosted services and mainnet transaction behavior remain unverified. See the [RISE Wallet local plan](2026-12-09-rise-wallet-local-integration.md). Do not infer Base or Arbitrum signing support from a Wagmi chain configuration.

## Architecture decision

| Shape | Ownership and tradeoff |
| --- | --- |
| Socket widget | Curveball supplies the existing wallet adapter. The widget owns route selection, execution, and history. Fastest embedded option, with broader UI and dependencies than the initial funding flow needs. |
| Custom page with Socket V3 | Curveball owns the narrow funding UI and execution state. A backend adapter owns provider access and response validation. More recovery code, but precise destination, fee, and wallet behavior. |

Choose the custom page for the proposed narrow scope. The [current widget](https://docs.socket.tech/integrate/socket-widget) remains a viable alternative if the desired product is a general swap and bridge screen. The published [`@socket.tech/widget` metadata](https://registry.npmjs.org/@socket.tech%2fwidget/latest) reported version `1.0.8`; its peer ranges include this app's React, Viem, and React Query versions. It also brings non-EVM dependencies. No widget package is needed for the chosen plan.

Keep state ownership explicit:

- Wagmi owns the connected wallet and selected wallet chain.
- Existing deployment configuration owns the RISE launchpad network.
- A bridge client owns the displayed quote and submitted transfer lifecycle.
- A backend Socket adapter owns credentials, upstream requests, and normalization.
- Versioned browser storage owns recoverable public transfer identifiers, scoped to wallet and chains.

No Solidity, keeper, indexer, or database changes are required for this scope.

## Implementation sequence

### 1. Validate access and route behavior

Obtain a production Socket affiliate ID and dedicated API key through [Socket API access](https://docs.socket.tech/integrate/get-api-access). Confirm localhost development access, the production fee policy, and supported RISE providers. Use the public endpoint for local quote development before credentials arrive.

Add a repeatable read-only route check under `scripts/`. Check the two source pairs, a few input sizes, output denomination, expiry, and source transaction shape. Summarize providers, fees, and rejected routes without dumping calldata or credentials. Quotes do not prove receipt or refunds.

Exit condition: both intended pairs return eligible quotes with the production affiliate configuration, or unsupported pairs are disabled explicitly.

### 2. Add the backend boundary

Add `services/backend/src/api/features/bridge/controller.mjs` and `socket.mjs`. Register the controller in the existing dispatcher in `services/backend/src/api/server.mjs`.

| Proposed endpoint | Responsibility |
| --- | --- |
| `GET /v1/bridge/config` | Return enabled state, permitted chains, and native token metadata. |
| `POST /v1/bridge/quote` | Validate source, address, decimal base-unit amount, and bounded slippage. Fix destination and output to RISE ETH. Set receiver to the sender. Request `userOps=tx` routes and normalize eligible results. |
| `GET /v1/bridge/status?quoteId=...` | Validate the identifier, query a fixed Socket status URL, and normalize lifecycle and available transaction hashes. |

Keep `SOCKET_API_KEY`, `SOCKET_AFFILIATE_ID`, and the upstream base URL in backend configuration. Wire them through local Compose runtime configuration as needed. Keep the key out of Vite variables and images. Fail closed when production bridge access is unconfigured.

Use fixed upstream URLs, request deadlines, bounded payloads, per-client rate limits, and short caching for status requests. Do not fetch client-supplied URLs or follow `statusCheck.endpoint` blindly. Record the upstream `server-req-id` for diagnostics.

Treat provider JSON as unknown until validated. Reject mismatched chains, addresses, amounts, unsupported transaction kinds, invalid expiry, and unrecognized execution targets. Establish reviewed per-chain target addresses from current provider documentation and live route data. Keep returned calldata intact after validation.

Bridge quotes should not require a Curveball social SIWE session. Register the bridge handler before `viewerFor` so obtaining a quote does not depend on social authentication. Wallet signatures authorize transfers.

### 3. Add source-chain wallet support

Extend `src/lib/web3.ts` with Base and Arbitrum definitions and transports for mainnet bridge use. Preserve `activeChain`, `activeChainId`, and the RISE SDK deployment as the authority for trading.

Review reads and writes that rely on Wagmi's selected chain. Pin trading, launch, profile balances, and deployment reads to RISE. Pin bridge balances, estimates, and sending to the selected origin. Verify WalletConnect advertises the added chains when configured.

Make the header network action aware of `/bridge`. A source-chain connection must allow bridge actions. Returning to a trading page must still enforce RISE before a trade. A rejected network switch leaves the quote available for retry and sends nothing.

Enable bridge sending only for connectors proven to sign on the source network. For an unsupported RISE Wallet connection, explain the need for a source-chain wallet. Support funding a separate RISE Wallet address in a later, explicit recipient flow.

### 4. Add the bridge client and page

Add `src/bridge/api.ts` for the normalized API contract and `src/bridge/useBridge.ts` for execution and recovery. Keep bridge transaction logic outside the launchpad SDK.

Add a lazy-loaded `src/pages/BridgePage.tsx`, route it through `src/app/routeTree.ts` and `src/app/App.tsx`, and link it from navigation and the account popover. Add an insufficient-ETH funding link in the trade panel without modifying purchase execution.

The initial UI needs source selection, amount, source balance, expected output, minimum output, fee breakdown, source gas estimate, recipient, provider, and expiry. Default to the suggested eligible route. Offer other returned routes with their net output and estimated duration. Treat estimates as estimates.

Use integer base units throughout. Reject invalid precision and reserve source ETH for gas, including chain-specific fee behavior. Recheck balance, sender, selected chain, and expiry before sending. Account, amount, token, or source changes invalidate an unsubmitted quote. Refresh expired quotes and obtain confirmation for changed terms.

Send only `evm_tx` routes using the requested source chain and current wallet address. Preserve the provider's `to`, `data`, and `value`. Never auto-send after a route refresh.

### 5. Implement durable progress and recovery

Model the lifecycle with a discriminated union. Distinguish quote loading, ready, awaiting signature, source submitted, bridging, completed, failed, expired, refund pending, refunded, manual review, and unknown status. Keep cancellation before broadcast separate from a failed submitted transfer.

Persist the quote ID and public transfer context before opening the transaction prompt. Save the source hash immediately after submission. Include account, source and destination chains, input amount, recipient, version, and creation time. Handle the interruption window where broadcasting succeeds before the browser saves its hash.

Poll Socket status at its suggested cadence through the backend. Track source receipts as well. A source receipt establishes source execution, not destination delivery. Refresh RISE balances after completion and expose source and destination explorer links when available.

A timeout or API outage leaves the transfer pending or unknown. Never resubmit automatically. Provide **Check status** after refresh and keep unresolved transfers visible. Ignore stale unsubmitted quotes during restoration, but retain submitted identifiers after quote expiry. Verify how Socket handles pending execution versus quote expiry before assigning a terminal UI state.

Handle refund and manual-review states explicitly when returned. Refund support and settlement guarantees depend on the selected provider. Do not offer a cancellation or refund button unless the provider documents an executable action.

### 6. Verify and deliver locally

Add focused backend tests for request constraints, production credential handling, actual response envelopes, expiry, upstream failure, and status normalization. Use captured quote fixtures with public identifiers only.

Add frontend tests for source switching, account changes during signing, gas reserves, stale quotes, rejected signatures, duplicate clicks, reload after broadcast, and delayed or unknown status. Verify route changes do not send a transaction or lose pending progress.

Run `bun run typecheck`, `bun run build`, affected Bun suites, and `bun run --cwd services/backend test`. Rebuild the local mainnet Docker stack and inspect the actual published port before giving the preview URL. The existing local wallet plan reports port `5174` because another project occupies `5173`.

Drive desktop and mobile flows with a source-chain wallet. Confirm source-chain operation does not break SIWE, profile balances, existing RISE trades, or the RISE Wallet connection flow. Cancel a quote before broadcast for routine local review.

A funded end-to-end mainnet transfer needs explicit authorization for the amount and route. Local hosting still targets real networks. Before production release, verify one authorized small transfer, destination receipt, balance refresh, and reload recovery. Test refund mappings with recorded or synthetic responses if no real refund case is available, and label that limitation.

## Deferred scope

Defer ERC-20 inputs, arbitrary recipients, separate source and destination wallets, bridge-out, exchange withdrawals, deposit addresses, non-EVM sources, session keys, sponsored gas, and bridge-plus-buy execution.

USDC input is a useful next increment. It requires source token allowlists, allowance checks, exact approvals, and renewed quotes after approval delays. RISE stablecoin output also needs verified token identity and destination gas funding.

Keep cross-chain funding and a launchpad purchase separate. The current launchpad applies ownership and wallet caps to its caller. A destination payload would require a separate design for caller identity, changing curve prices, failed purchases, and recovery.

## Completion and release conditions

The local increment is complete when the two supported source flows quote correctly, wallet signing targets the source chain, pending transfers survive reload, and existing RISE trading still works.

Production readiness additionally requires Socket access and fee confirmation, verified connector behavior, one authorized settled transfer, and a reviewed recovery flow. Release remains subject to explicit user authorization and `.codex/DEPLOYMENT.md`.

The implementation stays local. Production releases and funded verification transactions require separate authorization. Existing wallet and stablecoin work remains in the shared worktree.


## Local implementation and verification

The local preview is `http://localhost:5174/bridge`. The API is `http://localhost:8787/v1/bridge/config`. Both run in the rebuilt `curveball-mainnet` Docker stack. The keeper remains stopped.

Implemented the custom page, public quote and status endpoints, source-chain configuration, fee display, source gas checks, and recovery storage. Native ETH needs no token approvals. Bridge requests bypass social authentication. Existing trading reads remain pinned to the deployment network.

The backend defaults to `SOCKET_MODE=off`. Local Compose defaults to `public`. Set `SOCKET_MODE=dedicated`, `SOCKET_API_KEY`, and `SOCKET_AFFILIATE_ID` for production backend access. Credentials are runtime values. No dependencies were added for bridging.

The transfer flow stores a reference before a wallet prompt and the source hash after submission. It checks live source balances and estimated fees, including Base's L1 and operator fees, with a reserve. Web Locks prevent overlapping confirmations across tabs for the same wallet. A definite pre-send failure or wallet rejection clears the prepared record. An ambiguous broadcast result retains the record. Recovery never resubmits automatically.

Source receipts are tracked separately from destination delivery. Unknown, expired, refund-pending, refund-failed, and manual-review outcomes keep sending blocked. Completion, refund completion, provider failure, or a verified reverted source receipt permit explicit dismissal. Corrupt or unavailable browser storage also blocks sending. RISE Wallet source signing remains disabled.

Checks completed on 2026-12-09:

- `bun run typecheck` passes.
- `bun run build` and the local Docker production build pass. Vite reports large existing application chunks.
- `bun test src` passes 214 tests, including the 23 bridge execution and model checks.
- `bun run --cwd services/backend test` passes 140 tests. Nine existing database integration tests skip. The bridge boundary has 32 passing checks.
- `bun scripts/check-bridge-routes.mjs` returns eligible live routes for Base and Arbitrum at 0.001 and 0.01 ETH.
- A live status lookup for a fresh unsubmitted quote returns `PENDING` through the same backend normalization code.
- `git diff --check` passes.
- Chromium verifies desktop and mobile layouts, live quotes, cancelled confirmations on both source chains, reload recovery, an API outage without resubmission, refund-pending display, completion and dismissal, and the trading network guard. No uncaught page errors occur.

The repeatable browser check is `scripts/check-bridge-browser.mjs`. Run it with Node and an installed Playwright module. Set `PLAYWRIGHT_MODULE` to its module path if Playwright is outside this repository. Set `BRIDGE_PREVIEW_URL` when the local preview uses another port. The check uses a synthetic wallet, signs only the local login challenge, and rejects transaction submissions. It uses live backend quotes and synthetic source balances and fee responses. Recovery scenarios use synthetic status responses. No mainnet transfer has been broadcast or verified.

Production affiliate pricing, funded source estimation, destination settlement, real refunds, and RISE Wallet funding from a separate source address remain outside the verified local result. An unresolved expired transfer requires checking wallet activity and provider support. The app deliberately offers no automatic retry or invented refund action.


## Bridge interface revision

The pay and receive panels sit in the center of the available page space. The page has no introductory heading. It shows one primary action and a small **Bridge details** control.

A successful quote opens the review dialog. The dialog contains amounts, source and destination networks, route selection, minimum output, fees, gas estimates, expiry, and confirmation. Pending transfers have a compact status control that opens a separate progress dialog. General explanations are available through **Bridge details**.

The footer uses the official Bungee wordmark, copied unchanged from Bungee's [dark-background asset](https://www.bungee.exchange/assets/bungee-logo-without-tag-Y1Qz_-R6.svg) and [light-background asset](https://www.bungee.exchange/assets/bungee-logo-without-tag-light-D0TcP8f8.svg). These files are stored in `public/bungee-wordmark.svg` and `public/bungee-wordmark-light.svg`.

## December 17 restoration

Restored the in-app Bungee page from `67e9a7f`, removed the RISE portal redirect
and its handoff styles, and added Bridge to the desktop and mobile navigation.
The retained backend supports ETH and USDC from Base, Arbitrum, and Ethereum to
RISE, and from RISE to Ethereum. RISE USDC is displayed as USDC.e. Actual route
availability depends on the provider, asset, and amount.

Dedicated Swap V3 access still uses `https://dedicated-backend.socket.tech` with
`x-api-key` and `affiliate` headers, as confirmed in the current
[Socket access documentation](https://docs.socket.tech/integrate/get-api-access).
Configure the ignored root `.env` with `SOCKET_MODE=dedicated`,
`SOCKET_API_KEY`, and `SOCKET_AFFILIATE_ID`. These values are already passed to
the backend at runtime by Compose. Both credentials are required; incomplete
dedicated configuration disables bridging. Keys are excluded from image build
contexts and are never returned by the bridge configuration endpoint.

After updating credentials, run `make docker-mainnet-rebuild` for the local
stack. The review URL is `http://localhost:5173/bridge`. Check
`http://localhost:5173/v1/bridge/config` for `enabled: true` and `mode: dedicated`.
Use `bun scripts/check-bridge-routes.mjs` for read-only live quote verification;
the script never signs or broadcasts a transaction.

The browser check now matches the restored asset labels and includes destination
chain IDs in recovery requests and responses. Run it with
`BRIDGE_PREVIEW_URL=http://localhost:5173 node scripts/check-bridge-browser.mjs`.
Set `PLAYWRIGHT_MODULE` if Playwright is installed outside the repository. The
default uses live backend quotes and a synthetic wallet that rejects sends.
Set `BRIDGE_MOCK_QUOTES=1` to use synthetic quotes and configuration while API
credentials are unavailable. This mode verifies the interface and recovery
behavior, not provider access or destination settlement.

December 17 checks: TypeScript passed; the frontend suite passed 257 tests before
the USDC route-label correction; the final targeted run passed 67 tests covering
bridge execution, provider boundaries, and ETH/USDC route display. The rebuilt
local Docker stack passed its frontend production build. Live public-endpoint
quotes returned eligible routes for Base and Arbitrum at 0.001 and 0.01 ETH.
The browser check passed with live quotes on desktop and mobile, two rejected
synthetic wallet sends, recovery after reload, a status outage, refund handling,
completion and dismissal, and the trading network guard. No transactions were
broadcast and no page errors were reported. Dedicated credentials and funded
settlement are still unverified. Nothing has been released to production.

### Dedicated access verification

After the credentials were added to the ignored root `.env`, recreated only the
local API container to load them. The running backend reports `enabled: true`
and `mode: dedicated`. Dedicated live quote requests returned eligible Kyo.ag
routes for ETH and USDC from Ethereum, Base, and Arbitrum to RISE, and for both
assets from RISE to Ethereum. ETH was checked at 0.01 ETH on all directions and
also 0.001 ETH on Base and Arbitrum; USDC was checked at 10 USDC on all directions.

The complete browser check also passed against the dedicated backend with live
Base and Arbitrum quotes, desktop and mobile layouts, rejected synthetic wallet
sends, recovery and status handling, and the trading network guard. It reported
zero page errors and zero broadcast transactions. Dedicated API access is now
verified locally. Funded settlement remains unverified; production is unchanged.
