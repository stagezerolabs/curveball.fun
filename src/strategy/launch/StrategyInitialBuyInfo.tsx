import type { OpeningCurvePolicy, StrategyInitialBuyQuote } from "./launchPolicy";
import { strategyQuoteAmount, strategySupplyShare, strategyTokenAmount } from "./initialBuyFormatting";

export function StrategyInitialBuyInfo({ quote, curve, minimumTokens, walletCapBps, launchFee, symbol }: {
  quote?: StrategyInitialBuyQuote;
  curve?: OpeningCurvePolicy;
  minimumTokens?: bigint;
  walletCapBps?: number;
  launchFee?: bigint;
  symbol: string;
}) {
  const ticker = symbol.trim().toUpperCase() || "TOKEN";
  const capTokens = curve && walletCapBps !== undefined ? curve.curveSupply * BigInt(walletCapBps) / 10_000n : undefined;
  const openingTaxShare = quote && quote.curveQuote > 0n
    ? Math.round(Number(quote.openingTax * 10_000n / quote.curveQuote) / 100)
    : null;
  const totalRequired = quote && launchFee !== undefined ? quote.spent + quote.unused + launchFee : undefined;
  return (
    <section className="strategy-initial-estimate" aria-label="Initial buy estimate">
      <div className="strategy-receive-heading"><span>You receive <small>preview estimate</small></span><strong aria-live="polite">{strategyTokenAmount(quote?.tokensOut)} <span>${ticker}</span></strong></div>
      <p className="strategy-receive-share">{strategySupplyShare(quote?.tokensOut, curve?.tokenSupply)} of total supply · {strategySupplyShare(quote?.tokensOut, curve?.curveSupply)} of the curve</p>
      {quote ? (
        <dl className="strategy-buy-breakdown">
          <div><dt>Curve funding</dt><dd>{strategyQuoteAmount(quote.curveQuote)}</dd></div>
          <div><dt>Trading fee</dt><dd>{strategyQuoteAmount(quote.tradingFee)}</dd></div>
          <div><dt>Creator tax</dt><dd>{strategyQuoteAmount(quote.creatorTax)}</dd></div>
          <div><dt>Opening tax</dt><dd>{strategyQuoteAmount(quote.openingTax)}{openingTaxShare !== null && <span className="strategy-preview-secondary">{openingTaxShare}% of curve funding</span>}</dd></div>
          <div className="strategy-buy-total"><dt>Total buy</dt><dd>{strategyQuoteAmount(quote.spent)}</dd></div>
          {quote.unused > 0n && <div><dt>Unused</dt><dd>{strategyQuoteAmount(quote.unused)}</dd></div>}
          <div><dt>Launch fee</dt><dd>{strategyQuoteAmount(launchFee)}</dd></div>
          <div className="strategy-buy-total strategy-buy-grand"><dt>Total required</dt><dd>{strategyQuoteAmount(totalRequired)}</dd></div>
        </dl>
      ) : (
        <p className="strategy-buy-policy">Enter a buy amount to see the estimate.</p>
      )}
      <p className="strategy-buy-policy">Minimum allocation: {strategyTokenAmount(minimumTokens)} tokens · network gas extra.</p>
      {walletCapBps !== undefined && walletCapBps < 1000 && <p className="strategy-buy-policy">This estimates the planned strategy policy. The current launchpad caps wallets at {strategyTokenAmount(capTokens)} tokens ({walletCapBps / 100}% of the curve).</p>}
    </section>
  );
}
