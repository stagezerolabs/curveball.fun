export type StrategyAction = "pause" | "resume" | "close" | "restart";
export type Strategy = {
  id: string;
  token: string;
  creator: string;
  account: string;
  environment: "mainnet";
  marketId: string;
  side: string;
  lifecycle: string;
  positionState: string;
  newRiskPaused: boolean;
  dataHealth: string;
  custodyVerified: boolean;
  currentEpoch: { sequence?: number | string } | null;
  latestObservation: {
    size?: string | null;
    entryPrice?: string | null;
    markPrice?: string | null;
    liquidationPrice?: string | null;
    margin?: string | null;
    effectiveLeverage?: string | null;
    unsettledFunding?: string | null;
    observedAt?: string | null;
  } | null;
  balances: {
    fundingRaw: string;
    deployedPrincipalRaw: string;
    lossCarryRaw: string;
    buybackAvailableRaw: string;
    buybackReservedRaw: string;
  };
};

export function quoteAmount(raw: string | null | undefined): string {
  if (!raw || !/^-?\d+$/.test(raw)) return "Unavailable";
  const value = BigInt(raw);
  const absolute = value < 0n ? -value : value;
  const whole = (absolute / 1_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${value < 0n ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""} USDC`;
}

export function decimal(value: string | null | undefined): string {
  return value && /^-?\d+(\.\d+)?$/.test(value) ? value : "Unavailable";
}

export function observationFresh(strategy: Strategy, now = Date.now()): boolean {
  const time = Date.parse(strategy.latestObservation?.observedAt || "");
  return strategy.dataHealth === "fresh" && Number.isFinite(time) && now >= time && now - time <= 30_000;
}

export function actionAvailable(strategy: Strategy, action: StrategyAction, now = Date.now()): boolean {
  if (action === "pause") return !strategy.newRiskPaused;
  if (action === "close") return strategy.positionState !== "flat";
  if (!strategy.custodyVerified || !observationFresh(strategy, now)) return false;
  if (action === "resume") return strategy.newRiskPaused;
  return strategy.positionState === "flat" && strategy.currentEpoch === null;
}
