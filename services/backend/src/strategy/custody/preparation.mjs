const MAINNET_CHAIN_ID = 4153;

export function prepareStrategyCustody({ keyring, token }) {
  const chainId = MAINNET_CHAIN_ID;
  const account = keyring.account({ chainId, token });
  return {
    schemaVersion: 2,
    mode: "dry_run",
    environment: "mainnet",
    chainId,
    token: token.toLowerCase(),
    account,
    custodyVerified: false,
    executionEnabled: false,
    ceilings: { leverageBps: 20000, marginRaw: "100000000", notionalRaw: "200000000" },
    requiredDecisions: ["fixed_side", "funding_budget", "creator_funding_share"],
    stages: [
      { id: "preflight", signer: null, evidence: ["reviewed_runtime_manifest", "pinned_chain_reads", "account_gas"] },
      { id: "register_session", signer: "owner", evidence: ["registration_receipt", "exact_expiry", "trading_permission", "move_fund_denied"] },
      { id: "enroll_account", signer: null, evidence: ["user_id", "registry_reverse_lookup", "contract_allowlists"] },
      { id: "deposit", signer: "owner", evidence: ["approval_receipt", "deposit_receipt", "credited_principal"] },
      { id: "configure_risk", signer: "session", evidence: ["isolated_mode", "bounded_leverage"] },
      { id: "open", signer: "session", evidence: ["fills", "fees", "bounded_position"] },
      { id: "cancel_remainder", signer: "session", evidence: ["cancellation", "empty_open_orders"] },
      { id: "close", signer: "session", evidence: ["reduce_only_fills", "zero_exposure", "zero_orders", "funding_reconciliation"] },
      { id: "withdraw_and_settle", signer: "owner", evidence: ["withdrawal_request", "withdrawal_release", "wallet_credit", "vault_approval", "exit_settled", "cash_reconciliation"] },
      { id: "rotate_session", signer: "owner", evidence: ["revocation", "revoked_key_rejected", "replacement_registration", "replacement_permissions"] },
    ],
  };
}
