export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export function address(value) {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value)) fail("Invalid address.");
  return value.toLowerCase();
}
export function raw(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,77})$/.test(value) || BigInt(value) >= 2n ** 256n) fail("Invalid raw amount.");
  return BigInt(value);
}
export function settleBalances(account, returnedRaw) {
  const principal = raw(account.deployed_principal_raw), returned = raw(returnedRaw);
  if (!principal) fail("No deployed principal to settle.", 409);
  let loss = raw(account.loss_carry_raw);
  const restored = returned < principal ? returned : principal;
  loss += principal - restored;
  const gain = returned - restored, recovery = gain < loss ? gain : loss;
  return { fundingRaw: (raw(account.funding_raw) + restored + recovery).toString(), lossCarryRaw: (loss - recovery).toString(), profitRaw: (gain - recovery).toString() };
}
export function publicStrategy(row, now = Date.now()) {
  const position = row.position;
  const age = row.observed_at ? now - new Date(row.observed_at).getTime() : Infinity;
  const dataHealth = age >= 0 && age <= 30_000 && !position?.error ? "fresh" : "stale";
  return {
    id: row.id, token: row.token, creator: row.creator, environment: row.environment, chainId: Number(row.chain_id), account: row.account,
    marketId: row.market_id, side: row.side, policyHash: row.policy_hash, status: row.status, lifecycle: row.status,
    newRiskPaused: row.new_risk_paused, custodyVerified: row.custody_verified,
    collateralCapRaw: row.collateral_cap_raw, notionalCapRaw: row.notional_cap_raw,
    positionState: dataHealth === "fresh" && position ? (/^-?0(?:\.0+)?$/.test(position.size) ? "flat" : "open") : "unknown", dataHealth,
    position, latestObservation: position ? { ...position, observedAt: row.observed_at } : null,
    balances: { fundingRaw: row.funding_raw, deployedPrincipalRaw: row.deployed_principal_raw, lossCarryRaw: row.loss_carry_raw, buybackAvailableRaw: row.buyback_available_raw, buybackReservedRaw: row.buyback_reserved_raw },
  };
}
