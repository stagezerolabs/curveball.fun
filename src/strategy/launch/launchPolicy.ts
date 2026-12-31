export const STRATEGY_MIN_CURVE_BPS = 1_000;
const BPS = 10_000n;
const OPENING_TAX_BPS = 9_900;
const ceilDiv = (value: bigint, divisor: bigint) => (value + divisor - 1n) / divisor;

export type OpeningCurvePolicy = {
  graduationTarget: bigint;
  tokenSupply: bigint;
  curveSupply: bigint;
  feeBps: number;
  creatorTaxBps: number;
};

function rate(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 10_000) throw new RangeError("Invalid fee policy.");
  return BigInt(value);
}

function openingReserves(policy: OpeningCurvePolicy) {
  const { graduationTarget, tokenSupply, curveSupply } = policy;
  if (graduationTarget <= 0n || curveSupply <= 0n || curveSupply >= tokenSupply) throw new RangeError("Invalid curve policy.");
  const scaled = graduationTarget * (tokenSupply - curveSupply);
  if (scaled % curveSupply !== 0n) throw new RangeError("Invalid initial virtual quote.");
  return { virtualQuote: scaled / curveSupply, totalRate: BPS + rate(policy.feeBps) + rate(policy.creatorTaxBps) + BigInt(OPENING_TAX_BPS) };
}

// Preview of a new strategy launch policy. This does not alter the deployed wallet cap.
export function minimumStrategyInitialBuy(policy: OpeningCurvePolicy) {
  const { virtualQuote, totalRate } = openingReserves(policy);
  const tokens = ceilDiv(policy.curveSupply * BigInt(STRATEGY_MIN_CURVE_BPS), BPS);
  const quote = ceilDiv(policy.tokenSupply * virtualQuote, policy.tokenSupply - tokens) - virtualQuote;
  // quoteBuy first floors maxSpend * BPS / totalRate; round its inverse upward.
  return { tokens, spend: ceilDiv(quote * totalRate, BPS) };
}

export function strategyInitialBuyTokens(policy: OpeningCurvePolicy, spend: bigint) {
  return strategyInitialBuyQuote(policy, spend).tokensOut;
}

export function strategyInitialBuyQuote(policy: OpeningCurvePolicy, spend: bigint) {
  if (spend < 0n) throw new RangeError("Invalid initial buy.");
  const { virtualQuote, totalRate } = openingReserves(policy);
  const budget = spend * BPS / totalRate;
  const k = policy.tokenSupply * virtualQuote;
  const uncappedTokens = policy.tokenSupply - ceilDiv(k, virtualQuote + budget);
  const tokensOut = uncappedTokens > policy.curveSupply ? policy.curveSupply : uncappedTokens;
  const curveQuote = uncappedTokens > policy.curveSupply ? ceilDiv(k, policy.tokenSupply - tokensOut) - virtualQuote : budget;
  const tradingFee = curveQuote * rate(policy.feeBps) / BPS;
  const creatorTax = curveQuote * rate(policy.creatorTaxBps) / BPS;
  const openingTax = curveQuote * BigInt(OPENING_TAX_BPS) / BPS;
  const spent = curveQuote + tradingFee + creatorTax + openingTax;
  return { tokensOut, curveQuote, tradingFee, creatorTax, openingTax, spent, unused: spend - spent };
}

export type StrategyInitialBuyQuote = ReturnType<typeof strategyInitialBuyQuote>;

export type StrategyFeePolicy = {
  feeBps: number;
  creatorShareBps: number;
  buybackShareBps: number;
  creatorTaxBps: number;
};

// All four buckets use the same total-fee basis, including creator tax.
export function strategyFeeBreakdown(totalFees: bigint, allocationBps: number, policy: StrategyFeePolicy) {
  const baseRate = rate(policy.feeBps);
  const taxRate = rate(policy.creatorTaxBps);
  const creatorRate = rate(policy.creatorShareBps);
  const buybackRate = rate(policy.buybackShareBps);
  const allocation = rate(allocationBps);
  if (totalFees < 0n || baseRate + taxRate === 0n || creatorRate + buybackRate > BPS || allocation > 5_000n) throw new RangeError("Invalid fee split.");
  const baseFee = totalFees * baseRate / (baseRate + taxRate);
  const creatorProceeds = baseFee * creatorRate / BPS + totalFees - baseFee;
  const perp = creatorProceeds * allocation / BPS;
  const creator = creatorProceeds - perp;
  const curve = baseFee * buybackRate / BPS;
  const protocol = totalFees - creatorProceeds - curve;
  return { perp, creator, curve, protocol };
}
