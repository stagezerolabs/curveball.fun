# RISE Wallet local integration plan

Add RISE Wallet to Curveball's existing RainbowKit picker. Keep Wagmi as the owner of the active wallet and the existing SIWE backend as the owner of the app session.

## Implementation

1. Pin the published `rise-wallet` SDK to `0.3.5`.
2. Add `src/lib/riseWallet.ts` to wrap the SDK connector with RainbowKit metadata.
3. Register the wallet in `src/lib/web3.ts` on RISE networks, including when WalletConnect is not configured.
4. Use the chain and transport from Curveball's Wagmi config. Do not adopt the SDK's default testnet chain list.
5. Reuse `WalletProvider.tsx`, `walletSession.ts`, and the backend `/v1/auth` endpoints for signed login.
6. Run typecheck, build, and affected tests. Rebuild the local mainnet Docker stack.
7. Check the wallet picker on desktop and mobile. Attempt the real RISE connection and record the result.

The alternative is a separate RISE button with its own connection and authentication state. The RainbowKit wrapper keeps one connection flow and lets existing account, balance, and transaction consumers use Wagmi without wallet-specific branches.

## External dependencies

The published SDK uses these services:

- Wallet dialog: `https://wallet.risechain.com/dialog`
- Relay: `https://relay.wallet.risechain.com`

On 2026-12-09, both hosts failed local DNS resolution. Google's public DNS also returned no A records. The official repository still references these endpoints. Dot selected the published SDK for the local integration despite this blocker.

The SDK accepts the app's chain configuration, but hosted wallet and relay support for mainnet remains unverified. Supplying chain ID `4153` does not establish service support.

## Local trial

The local app targets RISE mainnet. Local hosting does not make transactions testnet transactions. Connecting and signing in do not require a purchase.

1. Open `http://localhost:5174`. Another project occupies port `5173`.
2. Click **Connect wallet**.
3. Select **RISE Wallet**.
4. When RISE's services are reachable, create or unlock a passkey wallet in the RISE dialog.
5. Sign **Sign in to Curveball** in the existing RainbowKit authentication flow.
6. Open the profile and confirm that Curveball recognizes the connected address.
7. Refresh, disconnect, and reconnect. Cancel connection and signing separately.

Before opening a new connection, Curveball checks whether the published wallet and relay hosts are reachable. Each check has a five-second deadline. If either request fails, the picker stops spinning, offers **Retry**, and displays an availability error. You can select another wallet. Cross-origin opaque responses establish reachability only, not mainnet support or service health.

While RISE's services are unavailable, the wallet picker can be tested, but passkey creation, signed login, and RISE transactions cannot be verified.

## Checks before a production release

- Verify a fresh passkey account's signature through the actual backend before its first transaction.
- Verify an existing RISE Wallet and restoration after refresh.
- Check account changes, expired sessions, logout, and interrupted social login requests.
- Verify WETH-funded buys, ETH wrapping, approvals, sells, launches, and graduated-market trades.
- Confirm that transaction hashes and receipts work with the existing SDK.
- Establish mainnet support and sponsorship eligibility with RISE.
- Change gas reserves and funding copy only after sponsorship is confirmed for the relevant calls.

Session keys, automatic trading permissions, transaction batching, and custom bridging are outside this local trial. Existing gas reserves remain in place.

## Delivery

This task is local-only. Do not push or deploy it to the VPS. Keep the database volume and unrelated containers intact.

Rebuild with `make docker-mainnet-rebuild`. Verify the app at `http://localhost:5174` and API health at `http://localhost:8787/health`.

## Local verification results

Verified on 2026-12-09:

- `bun run typecheck` passes.
- `bun run build` passes.
- The targeted Bun suite passes all 35 tests. Run `bun test src/lib/walletQr.test.js src/sdk/sdk.test.ts src/social/socialAuthPolicy.test.ts src/pages/profileAuthGate.test.ts services/backend/tests/api/auth/walletAuth.test.mjs`.
- The real connector provider reports chain ID `4153` or `11155931` when configured for that chain, without a WalletConnect project ID.
- `make docker-mainnet-rebuild` succeeds. Postgres and the API container are healthy. The keeper stays stopped.
- The app, API health endpoint, and wallet icon return HTTP 200.
- Chromium displays one RISE Wallet option on desktop and mobile. The icon loads, and both pages have no uncaught JavaScript errors.
- The initial connection reached the SDK dialog but waited indefinitely after `net::ERR_NAME_NOT_RESOLVED`. The connector now checks host availability before starting that connection.
- Browser regression checks confirm DNS failure and stalled requests both stop loading, show an availability error, and offer **Retry**. No app authentication session is issued.
- After a failed RISE connection, an injected test wallet can complete signed login, restore its session on refresh, and disconnect without uncaught page errors.
- An injected test wallet completes the existing signed login through the local backend. Refresh restores the session without another signature, and disconnect clears the session. This verifies the existing wallet flow, not a RISE passkey signature.

RISE passkey authentication, mainnet relay support, sponsorship, and RISE transactions remain unverified until the hosted services are reachable.

## References

- [RISE Wagmi integration](https://docs.risechain.com/docs/rise-wallet/wagmi)
- [RISE Viem integration](https://docs.risechain.com/docs/rise-wallet/viem)
- [Published SDK metadata](https://registry.npmjs.org/rise-wallet/0.3.5)
- [RISE Wallet source](https://github.com/risechain/porto-rise)
