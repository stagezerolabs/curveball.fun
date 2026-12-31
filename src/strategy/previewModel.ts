import { formatUnits, parseUnits } from "viem";

const USDC_DECIMALS = 6;
const BPS = 10_000n;
export const STRATEGY_REVIEW_LIMITS = {
  defaultAllocationBps: 2_500,
  maxAllocationBps: 5_000,
  maxCreatorTaxBps: 50,
  maxMargin: "100",
  maxNotional: "200",
  maxLeverage: 2,
  buybackChunkBps: 2_500,
  maxPoolImpactBps: 25,
} as const;

export const strategyPreviewMarkets = [
  { id: "1", label: "BTC/USDC" },
  { id: "2", label: "ETH/USDC" },
  { id: "4", label: "SOL/USDC" },
  { id: "5", label: "HYPE/USDC" },
  { id: "8", label: "ZEC/USDC" },
  { id: "54", label: "1000PEPE/USDC" },
  { id: "23", label: "PUMP/USDC" },
] as const;

export const strategyPreviewLeverages = [2, 3, 5] as const;

export type StrategyPreviewDraft = {
  leverage?: (typeof strategyPreviewLeverages)[number];
  market: string;
  marketLabel?: string;
  side: "long" | "short";
  feeBps: number;
  seed: string;
  name: string;
  symbol: string;
  spotBuy?: string;
  taxBps?: number;
};

const defaultDraft: StrategyPreviewDraft = {
  market: "1",
  side: "long",
  feeBps: STRATEGY_REVIEW_LIMITS.defaultAllocationBps,
  seed: "0",
  name: "",
  symbol: "",
  spotBuy: "0",
  taxBps: 0,
};

export function strategyMarketLabel(draft: StrategyPreviewDraft) {
  return strategyPreviewMarkets.find(({ id }) => id === draft.market)?.label ?? draft.marketLabel ?? `RISEx market ${draft.market}`;
}

function boundedBps(raw: string | null, fallback: number, max: number) {
  if (raw === null || !/^\d{1,4}$/.test(raw)) return fallback;
  const value = Number(raw);
  return value <= max ? value : fallback;
}

function boundedAmount(raw: string | null, fallback: string, maximum: string) {
  if (raw === null || !/^\d{1,12}(?:\.\d{1,6})?$/.test(raw)) return fallback;
  return parseUnits(raw, USDC_DECIMALS) <= parseUnits(maximum, USDC_DECIMALS)
    ? raw
    : fallback;
}

export function readStrategyPreviewDraft(search: string): StrategyPreviewDraft {
  const params = new URLSearchParams(search);
  const marketId = /^[1-9]\d{0,4}$/.test(params.get("market") ?? "") && Number(params.get("market")) <= 65535 ? params.get("market")! : defaultDraft.market;
  const market = strategyPreviewMarkets.find(({ id }) => id === marketId);
  return {
    leverage: strategyPreviewLeverages.find((value) => String(value) === params.get("leverage")) ?? 2,
    market: marketId,
    marketLabel: market?.label ?? (/^[A-Za-z0-9._-]{1,30}\/USDC$/.test(params.get("marketLabel") ?? "") ? params.get("marketLabel")! : undefined),
    side: params.get("side") === "short" ? "short" : "long",
    feeBps: boundedBps(params.get("feeBps"), defaultDraft.feeBps, STRATEGY_REVIEW_LIMITS.maxAllocationBps),
    seed: boundedAmount(params.get("seed"), defaultDraft.seed, STRATEGY_REVIEW_LIMITS.maxMargin),
    name: params.get("name")?.trim().slice(0, 64) || defaultDraft.name,
    symbol: params.get("symbol")?.trim().toUpperCase().slice(0, 12) || defaultDraft.symbol,
    spotBuy: boundedAmount(params.get("spotBuy"), "0", "1000000000"),
    taxBps: boundedBps(params.get("taxBps"), 0, STRATEGY_REVIEW_LIMITS.maxCreatorTaxBps),
  };
}

export function strategyPreviewHref(draft: StrategyPreviewDraft, edit = false) {
  const params = new URLSearchParams({
    leverage: String(draft.leverage ?? 2),
    market: draft.market,
    side: draft.side,
    feeBps: String(draft.feeBps),
    seed: draft.seed,
    name: draft.name,
    symbol: draft.symbol,
    spotBuy: draft.spotBuy ?? "0",
    taxBps: String(draft.taxBps ?? 0),
  });
  if (draft.marketLabel) params.set("marketLabel", draft.marketLabel);
  if (edit) params.set("type", "strategy");
  return `${edit ? "/launch" : "/strategy-preview"}?${params}`;
}

export function strategyFeeExample(volumeUnits: bigint, feeBps: number, taxBps = 0) {
  if (
    volumeUnits < 0n ||
    !Number.isInteger(feeBps) || feeBps < 0 || feeBps > STRATEGY_REVIEW_LIMITS.maxAllocationBps ||
    !Number.isInteger(taxBps) || taxBps < 0 || taxBps > STRATEGY_REVIEW_LIMITS.maxCreatorTaxBps
  ) {
    throw new RangeError("Fee example inputs are outside the review policy.");
  }
  const baseFee = volumeUnits * 75n / BPS;
  const tax = volumeUnits * BigInt(taxBps) / BPS;
  const eligibleCreator = baseFee * 5_000n / BPS + tax;
  const sharedBuyback = baseFee * 2_500n / BPS;
  const strategy = eligibleCreator * BigInt(feeBps) / BPS;
  return {
    baseFee,
    tax,
    eligibleCreator,
    creator: eligibleCreator - strategy,
    sharedBuyback,
    protocol: baseFee + tax - eligibleCreator - sharedBuyback,
    strategy,
  };
}

type ScenarioEvent = { title: string; description: string };

export type StrategyPreviewScenario = {
  id: string;
  label: string;
  phase: string;
  description: string;
  spotStatus: string;
  accountStatus: string;
  settlementStatus: string;
  position: {
    market: string;
    side: "Long" | "Short";
    notional: string;
    margin: string;
    profit: string;
    updatedAt: string;
  } | null;
  balances: {
    seed: string;
    contributedFees: string;
    heldMargin: string;
    returnedPrincipal: string;
    returnedProfit: string;
    buybackBudget: string;
    burnedTokens: string;
  };
  history: ScenarioEvent[];
};

function usdc(amount: bigint) {
  return `${formatUnits(amount, USDC_DECIMALS)} USDC.e`;
}

export function strategyPreviewScenarios(draft: StrategyPreviewDraft): StrategyPreviewScenario[] {
  const market = strategyMarketLabel(draft);
  const seed = parseUnits(draft.seed, USDC_DECIMALS);
  const fees = strategyFeeExample(25_000_000_000n, draft.feeBps, draft.taxBps).strategy;
  const cap = parseUnits(STRATEGY_REVIEW_LIMITS.maxMargin, USDC_DECIMALS);
  const funding = seed + fees < cap ? seed + fees : cap;
  const profit = funding / 5n;
  const firstBuybackChunk = profit * BigInt(STRATEGY_REVIEW_LIMITS.buybackChunkBps) / BPS;
  const loss = funding / 2n;
  const afterLoss = funding - loss;
  const launch = { title: "Spot token launched", description: "The sample token is trading on Curveball’s USDC.e curve." };
  const deposit = {
    title: "Dedicated account credited",
    description: `${usdc(seed)} of creator seed and ${usdc(fees)} of allocation from a 25,000 USDC.e fee-basis example are available. The policy credits at most ${usdc(funding)} to trading margin. Any excess stays in the funding balance.`,
  };
  const order = { title: "Bounded opening order submitted", description: "The order has an ID and the account awaits a fill and isolated position confirmation." };
  const fill = { title: "Fill and position reconciled", description: `The sample ${market} ${draft.side} is confirmed in isolated mode. Its size and margin now appear in the position panel.` };
  const returned = { title: "Close and withdrawal reconciled", description: `${usdc(funding)} came back as principal. The example has ${usdc(profit)} in eligible returned net profit after fees, funding and prior losses.` };
  const graduate = { title: "Canonical Icarus pool verified", description: "The spot token graduated, and the sample pool now meets observation, depth and quote freshness requirements." };
  const spent = { title: "Same-token buyback and burn confirmed", description: `The sample spends ${usdc(firstBuybackChunk)} in its first bounded chunk and burns the units it acquired. ${usdc(profit - firstBuybackChunk)} remains eligible for later chunks.` };
  const emptyBalances = {
    seed: usdc(0n), contributedFees: usdc(0n), heldMargin: usdc(0n),
    returnedPrincipal: usdc(0n), returnedProfit: usdc(0n), buybackBudget: usdc(0n), burnedTokens: "0",
  };
  const fundedBalances = { ...emptyBalances, seed: usdc(seed), contributedFees: usdc(fees), heldMargin: usdc(funding) };
  const returnedBalances = {
    ...fundedBalances, heldMargin: usdc(0n), returnedPrincipal: usdc(funding),
    returnedProfit: usdc(profit), buybackBudget: usdc(profit),
  };
  const position = {
    market,
    side: draft.side === "long" ? "Long" as const : "Short" as const,
    notional: usdc(funding * BigInt(draft.leverage ?? 2) < parseUnits(STRATEGY_REVIEW_LIMITS.maxNotional, USDC_DECIMALS) ? funding * BigInt(draft.leverage ?? 2) : parseUnits(STRATEGY_REVIEW_LIMITS.maxNotional, USDC_DECIMALS)), margin: usdc(funding),
    profit: usdc(profit), updatedAt: "10:02:00 UTC (simulated)",
  };
  const waiting: StrategyPreviewScenario = {
    id: "awaiting-funding", label: "Awaiting funding", phase: "Awaiting funding",
    description: "The launch has a published policy and a dedicated account. Spot trading can begin while the account waits for enough confirmed funding to meet venue filters.",
    spotStatus: "Trading on the curve", accountStatus: "Awaiting funding", settlementStatus: "No profit received",
    position: null, balances: emptyBalances, history: [launch],
  };
  if (funding < parseUnits("1", USDC_DECIMALS)) return [waiting];
  const opening: StrategyPreviewScenario = {
    ...waiting, id: "opening", label: "Opening", phase: "Opening",
    description: "The sample account has credited margin and submitted an order. Opening remains pending until a fill and the resulting isolated position agree.",
    accountStatus: "Order sent, awaiting fill", balances: fundedBalances, history: [launch, deposit, order],
  };
  const live: StrategyPreviewScenario = {
    ...opening, id: "live", label: "Live", phase: "Live confirmed",
    description: "A fill and the resulting isolated position are reconciled. Open P&L is informational. Settlement starts with a close and a confirmed collateral return.",
    accountStatus: "Confirmed isolated position", position, history: [...opening.history, fill],
  };
  const closed: StrategyPreviewScenario = {
    ...live, id: "closed", label: "Closed", phase: "Closed · awaiting graduation",
    description: "The position is closed and its withdrawal is reconciled. Eligible returned profit waits for Icarus pool graduation and liquidity checks.",
    accountStatus: "Closed and reconciled", settlementStatus: "Held until pool is eligible", position: null,
    balances: returnedBalances, history: [...live.history, returned],
  };
  const eligible: StrategyPreviewScenario = {
    ...closed, id: "buyback-ready", label: "Buyback ready", phase: "Pool eligible",
    description: "The sample pool is canonical and its liquidity checks pass. Each settlement is capped at 25% of the remaining budget and 0.25% of the pool’s quote reserves, with a minimum output and deadline.",
    spotStatus: "Graduated to Icarus", settlementStatus: "Buyback eligible", history: [...closed.history, graduate],
  };
  return [
    waiting, opening, live,
    {
      ...live, id: "stale", label: "Stale", phase: "Venue data stale",
      description: "Venue updates missed the freshness window. The last confirmed position remains visible with its timestamp and new risk is blocked until reconciliation recovers.",
      accountStatus: "Last confirmed snapshot · stale",
      history: [...live.history, { title: "Updates became stale", description: "New exposure is paused while the keeper reconciles fresh venue evidence." }],
    },
    {
      ...live, id: "paused", label: "Paused", phase: "New risk paused",
      description: "An operator pause blocks position opens and increases. Cancellation and reduce-only recovery remain available when the venue permits them.",
      accountStatus: "Position open · new risk paused",
      history: [...live.history, { title: "New risk paused", description: "The existing position remains visible and the operator can follow the reduction and recovery path." }],
    },
    closed, eligible,
    {
      ...eligible, id: "burn-confirmed", label: "Burn confirmed", phase: "Burn confirmed",
      description: "The first bounded buyback and burn is confirmed. The remaining settlement balance can fund later chunks. Returned principal remains in its own balance.",
      settlementStatus: "Same-token burn confirmed",
      balances: {
        ...returnedBalances,
        buybackBudget: usdc(profit - firstBuybackChunk),
        burnedTokens: formatUnits(firstBuybackChunk * 1_000n, USDC_DECIMALS),
      },
      history: [...eligible.history, spent],
    },
    {
      ...live, id: "partially-liquidated", label: "Partial liquidation", phase: "Partial liquidation",
      description: "A liquidation reduced the position and strategy collateral. Residual exposure is visible while new risk is blocked. The spot market remains available.",
      accountStatus: "Residual isolated position · new risk blocked", settlementStatus: "Loss booked · no profit available",
      position: { ...position, notional: usdc(afterLoss * 2n), margin: usdc(afterLoss), profit: usdc(0n) },
      balances: { ...fundedBalances, heldMargin: usdc(afterLoss) },
      history: [...live.history, { title: "Partial liquidation reconciled", description: `${usdc(loss)} was lost in this illustrative scenario. The remaining exposure stays in the isolated account pending reduction or exit.` }],
    },
  ];
}
