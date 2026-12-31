# Protected signing for the Backed by Perp keeper

The current pilot uses the approved RISEx wallet for collateral custody and separate Curveball
creator and vault operator roles. A protected signer would let the keeper execute preapproved
owner and operator calls. The RISEx trading key stays scoped to perps.

| Candidate | What to verify with RISE |
| --- | --- |
| **Turnkey** | First evaluation. Turnkey documents EVM transaction signing on arbitrary chains, policies over decoded contract arguments, and passkey approval. Request a signature for chain 4153 and broadcast with Curveball’s RISE RPC. Treat managed broadcasting and gas sponsorship as unverified on RISE. [EVM support](https://docs.turnkey.com/features/networks/ethereum) · [Contract policies](https://docs.turnkey.com/features/policies/smart-contract-interfaces) · [Passkey approvals](https://docs.turnkey.com/support/dashboard/approve-pending-activity) |
| **Privy** | Verify chain 4153 transaction signing and broadcasting through our RPC. Privy documents encrypted key import, calldata policies, and dashboard approvals. [Signing API](https://docs.privy.io/api-reference/wallets/ethereum/eth-sign-transaction) · [Policies](https://docs.privy.io/api-reference/policies/rules/create) · [Approvals](https://docs.privy.io/controls/dashboard/overview) |
| **Fordefi** | Verify custom-chain operations and the policy model. Fordefi can attach to a supported programmable HSM/KMS if the venue wallet key already lives there. That integration needs enablement and does not provide typed-data signing through the HSM vault. [Custom networks](https://docs.fordefi.com/user-guide/manage-chains/add-custom-chain) · [Policy conditions](https://docs.fordefi.com/user-guide/policies/policy-rules-conditions-and-actions) · [External HSM/KMS](https://docs.fordefi.com/developers/hsm-integration) |

To preserve the approved venue address, the signer must control its existing key. An encrypted
import depends on the wallet allowing export. Existing copies can still sign independently after
import. A nonexportable wallet that requires a human confirmation remains suitable for the
operator workspace. A new managed wallet would need RISEx approval and must be selected before
deployment locks the account. [Turnkey import](https://docs.turnkey.com/features/wallets/import-wallets)

Start with a disposable account. Verify sender and chain ID, a bounded deposit and withdrawal,
an exact allowance to the approved vault, rejection of an unauthorized spender or amount, human
approval for an exception, and revocation. Give the automated identity access only to the
specific wallet, contracts, functions, recipient accounts, and amounts needed for the pilot.
