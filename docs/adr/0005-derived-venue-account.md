# A strategy's RISEx account is an HMAC-derived EOA, one per token

**Status:** Proposed, 2026-12-24. Accepting it unblocks M2 (see
[the parity alignment plan](../plans/2026-12-24-perpshood-parity-alignment.md)). It replaces the
contract-wallet assumption in
[the custody feasibility findings](../research/2026-12-18-risex-custody-feasibility.md) and in
[the testnet rehearsal runbook](../operations/risex-testnet-custody-rehearsal.md); the contract
wallet stays as a fixture and as the documented reversal path.

## Context

`CurveStrategyVault` already binds one `venueAccount` per token at `PolicyLocked` and refuses
account reuse across its own markets. The account itself is the open question: the December 18
custody research could not show that RISEx accepts a contract account (`CurveStrategyVault` even
rejects `venueAccount == address(this)`), and the December 21–23 notes recorded the withdrawal
path and account enrolment as unknown. M2 has been waiting on that proof, not on anything else.

Two facts changed on 2026-12-24:

1. The canonical RISEx ABIs publish the missing on-chain surface
   ([contract surface](../research/2026-12-24-risex-contract-surface.md)):
   `AccountRegistry.getOrRegister(account)` registers an account,
   `RISExAuthorization.registerSenderSigner(...)` lets an account register its own trading signer
   in one transaction, and `CollateralManager.deposit/withdraw` (with a pending→release
   withdrawal) are contract calls, not REST endpoints. `updateIsolatedPositionMarginBalance`
   exists as a venue primitive for top-ups. `RISExAuthorization` exposes a permission enum
   including `MoveFund` and an ERC-1271 witness verifier, but nothing published shows a contract
   account enrolling or withdrawing.
2. PerpsHood runs this exact shape in production on Robinhood Chain: a per-coin account derived
   by HMAC from a master secret, whose own key registers a randomly minted venue signer, with the
   venue account created as a consequence of the first deposit. It has never needed a contract
   wallet.

## Decision

**A strategy's RISEx account is an EOA derived from a Curveball master secret, one account per
token, bound at launch and never recycled.**

```
privateKey = HMAC-SHA256(key = STRATEGY_VENUE_MASTER_SECRET,
                         msg = "curveball-strategy-venue-v1:" + chainId + ":" + lower(tokenAddress))
venueAccount = privateKeyToAccount(privateKey).address
```

The domain string `"curveball-strategy-venue-v1"` is **load-bearing and frozen**. It is
byte-identical everywhere it is used (worker, registration CLI, tests), must never be "cleaned
up" or re-versioned, and carries the token address and chain id so an account can never be
reused for a different token or across environments. The chain id separates mainnet (4153) and
testnet (11155931). A second purpose (for example the session-key encryption key below) gets its
own distinct domain string.

Implementation encoding (2026-12-24): `STRATEGY_VENUE_MASTER_SECRET` is exactly 32 random bytes,
supplied as `0x`-prefixed 64-character hex and **decoded to bytes** before HMAC. The message is
UTF-8, with decimal chain ID and lowercase `0x`-prefixed token address. Recovery tools must use
the same encoding. An independent synthetic test vector pins this representation in
`services/backend/tests/strategy/custodyKeyring.test.mjs`.

Operational rules that make the decision work:

- **`Policy.venueAccount` is the derived address.** The launch path computes it and
  `launchWithStrategy` locks it into the policy hash. The registration CLI recomputes it from the
  master secret and refuses any strategy whose `Policy.venueAccount` differs. The vault is not
  changed.
- **Computing the address is server-side.** The browser never holds the master secret, so the app
  backend computes the derived address and the launch flow carries it as `Policy.venueAccount`.
  The address is public (it is in the policy); it is the private key that is secret. The
  registration CLI re-derives and refuses a mismatch, so a tampered client cannot bind a
  different account to the policy.
- **The master secret lives only in the strategy worker's environment**
  (`STRATEGY_VENUE_MASTER_SECRET`). It is never in the database, the browser, the app API,
  logs, error messages, or the repository. The preflight and registration commands read it from
  the environment at invocation; they never print it.
- **The account owner key is derived, not stored.** The worker re-derives it on demand. Losing
  the worker's memory loses no key: the account is recoverable from the master secret.
- **Enroll through signer registration from the derived account.** Simulating
  `RISExAuthorization.registerSenderSigner(sessionKey, anchor, bitmap, expiry)` from a testnet
  EOA succeeded. Direct `AccountRegistry.getOrRegister` from that EOA reverted with
  `AccessManagedUnauthorized`. The first approved rehearsal transaction must confirm both
  signer registration and a persisted user ID. Provision native gas for the derived account.
- **One session key per account, restricted and rotated.** The trading signer is a random key,
  registered via `registerSenderSigner`, narrowed to the perps permission (registration defaults
  to `Permission.All`, so the worker explicitly disables what it does not need) and rotated
  before its expiry (the venue documents expiry on registration; the worker records the exact
  value the venue returns). The session key private key is stored only as AES-256-GCM
  ciphertext under `HMAC-SHA256(master, "curveball-strategy-session-v1:" + tokenAddress)`. If a
  ciphertext is missing or fails its tag, the worker mints a fresh key and re-registers — the
  owner key is the root, so this is always recoverable.
- **Owner actions and trading actions are separate code paths.** Owner key: enrolment, signer
  registration and revocation, withdrawal, gas. Session key: orders, cancels, margin and
  leverage changes. No trading function takes the owner key as an argument.
- **Custody evidence gates the flag.** `strategy_accounts.custody_verified` flips only through a
  reviewed operator step after the rehearsal trace exists in
  [the rehearsal runbook](../operations/risex-testnet-custody-rehearsal.md). Nobody edits that
  column by hand; the SQL overrides in isolated test schemas remain test fixtures.
- **Withdrawal returns to the derived account and settles through the existing vault path.**
  `CollateralManager.withdraw` → the derived account holds the returned USDC.e → it approves the
  vault → `settleExit` pulls it with `_receiveQuote`. Do not withdraw straight to the vault: the
  vault's `_receiveQuote` requires `transferFrom`, so a direct transfer would not settle and the
  prototypes' accounting would disagree with the balance.

## Trust model this leaves — publish it

- **Per-token isolation is real at the venue and in the vault.** Each strategy has its own
  account, collateral and position; a compromise of one strategy's session key affects one
  account and cannot move another token's funds or the vault's balances.
- **Venue-enforced restrictions are limited** to what the venue enforces: the account allowlist,
  the permission enum (`MoveFund` off for the session key), expiry, and isolated margin. There is
  no published market-, size- or recipient-specific signer policy. Direction, market, caps and
  leverage ceilings remain **operator-attested and vault-enforced** — the same trust the
  prototype already declared in `CurveStrategyVault`'s header.
- **The worker holds the root of every strategy account.** The master secret is a single point
  of compromise for all strategies, exactly as PerpsHood's is for its coins. Mitigations:
  the secret exists only in the worker's environment; the worker has no other credentials it
  does not need; the session key is per-account and expiring so a leaked session key is bounded;
  and a master rotation (new master → new accounts → `PerpsManager.migrateAccount` or a new
  policy version) is a documented future runbook, not a pilot requirement.
- **Recovery is deterministic.** Re-derive the owner key from the master, re-register a session
  key, read positions and balances, close or settle. No backup of per-token key material is
  required.

## What this decision does not establish

Each of these is a rehearsal item on the derived account, not a design question. Until they are
demonstrated, M2 is not complete:

1. Signer registration creates a persisted user ID and the newly enrolled account can deposit,
   trade and withdraw under the venue's allowlists.
2. `registerSenderSigner` accepted expiry range, anchor/bitmap freshness, replacement behaviour
   and whether it shares the permit nonce domain.
3. That a perps-only session key is actually rejected by the venue on `MoveFund`/withdrawal
   paths, and enabled on the order path (`hasPermission` enforcement).
4. Deposit credit and the two-step withdrawal: who may call `withdraw` and
   `releasePendingWithdrawal`, the cooldown, and whether the recipient can differ from the
   account.
5. Signer revocation rejection (a revoked session key cannot open new exposure) and
   re-registration recovery with a fresh session key using only the derived owner key.

## Alternatives considered and rejected

| Option | Why rejected now |
| --- | --- |
| **A. Contract wallet with ERC-1271** (the December 18–23 assumption) | Whether RISEx accepts a contract account for enrolment, deposit, trading and withdrawal is unproven; the withdrawal path was unknown until 2026-12-24; the vault rejects itself as the account and has no venue-call interface. Choosing it is what has held M2. |
| **B. Random EOA key per token, generated at launch and stored** | Same custody properties as the decision but requires safekeeping of N random keys, gives up deterministic recovery from the master, and invites a key-file secret store the repo does not have. |
| **C. One shared operator EOA for every strategy** | Violates the one-account-per-token invariant the vault already enforces (`accountMarket`), cross-contaminates collateral, and makes every token liable for every other token's losses. |

## Reversal condition

If RISEx demonstrates that a contract account can be enrolled, funded, trade and withdraw under
an enforceable recipient and signer policy (the ERC-1271 witness path is a lead, not proof), the
production pilot should revisit option A — the vault would then own the account and the owner
key would no longer sit in the worker. Until that proof exists, this decision stands and M2
proceeds on the derived account.

## What accepting this does not authorise

No testnet or mainnet deployment, account enrolment, signer registration, deposit, order,
transfer, withdrawal, database migration or release. Those remain separately authorised steps
under [the rehearsal runbook](../operations/risex-testnet-custody-rehearsal.md) and
[the production checklist](../plans/risex-production-checklist.md).
