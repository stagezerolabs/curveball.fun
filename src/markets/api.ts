import { formatEther, formatUnits, getAddress, type Address, type Hash } from "viem";
import type {
  MarketCandle,
  MarketPriceChange,
  TradeActivity,
} from "../lib/marketChart";
import type { MarketPreviewStatsByToken } from "../lib/marketPreviewStats";
import { socialApiBaseUrl } from "../social/api";
import { launchpadAddress, usdcLaunchpadAddress } from "../lib/web3";
import { isHiddenMarketAddress } from "../lib/marketVisibility";
import type { Token } from "../types";
import type { MarketLifecycle } from "../sdk/sdk";

type CandleRow = {
  bucketStart: string;
  openPriceX18: string;
  highPriceX18: string;
  lowPriceX18: string;
  closePriceX18: string;
  grossQuoteVolume: string;
};

type TradeRow = {
  id: string;
  participantAddress: Address;
  participantRole: "trader" | "recipient";
  executionSenderAddress: Address | null;
  venueType: "curve" | "pool";
  venueAddress: Address;
  side: "buy" | "sell";
  walletQuoteAmount: string;
  virtualQuoteAfter: string | null;
  tokenAmount: string;
  transactionHash: Hash;
  blockNumber: string;
  logIndex: number;
  blockTimestamp: string;
  note: string | null;
  reactionCount: number;
  reacted: boolean;
  isFollowed: boolean;
  followerCount: number;
};

type MarketRow = {
  factoryAddress: Address;
  quoteSymbol?: string;
  quoteDecimals?: number;
  tokenAddress: Address;
  launchpadAddress: Address;
  creatorAddress: Address;
  name: string;
  symbol: string;
  slug: string;
  metadataUri: string;
  imageUrl: string | null;
  bio: string | null;
  description: string | null;
  website: string | null;
  xUrl: string | null;
  telegramUrl: string | null;
  discordUrl: string | null;
  socialsEdited: boolean;
  state: Exclude<MarketLifecycle, "none">;
  readyAt: string | null;
  isGraduated: boolean;
  poolAddress: Address | null;
  launchedAt: string;
  launchBlock: string;
  policy: {
    totalSupply: string | null;
    curveSupply: string | null;
    initialVirtualQuote: string | null;
    graduationTargetQuote: string | null;
    feeBps: number | null;
    creatorFeeShareBps: number | null;
    buybackFeeShareBps: number | null;
    creatorTaxBps: number | null;
  };
  metrics: {
    virtualQuote: string | null;
    virtualToken: string | null;
    sold: string;
    currentPriceX18: string | null;
  };
};

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!socialApiBaseUrl)
    throw new Error("Curveball data service is not configured.");
  const response = await fetch(`${socialApiBaseUrl}${path}`, {
    credentials: "include",
    signal,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : `Data request failed (${response.status}).`,
    );
  return payload as T;
}

export function tokenSupply(token: Token) {
  if (token.supply && /^\d+$/.test(token.supply))
    return Number(formatEther(BigInt(token.supply)));
  if (token.price && token.marketCap) return token.marketCap / token.price;
  return null;
}

async function marketRowToToken(row: MarketRow): Promise<Token> {
  const supply = row.policy.totalSupply ? BigInt(row.policy.totalSupply) : null;
  const curveSupply = row.policy.curveSupply
    ? BigInt(row.policy.curveSupply)
    : null;
  const quoteDecimals = row.quoteDecimals ?? 18;
  const sold = BigInt(row.metrics.sold || "0");
  const price = row.metrics.currentPriceX18
    ? Number(formatEther(BigInt(row.metrics.currentPriceX18)))
    : null;
  const supplyAmount = supply === null ? null : Number(formatEther(supply));
  const terminalVirtualToken =
    supply !== null && curveSupply !== null ? supply - curveSupply : null;
  const terminalVirtualQuote =
    row.policy.initialVirtualQuote && row.policy.graduationTargetQuote
      ? BigInt(row.policy.initialVirtualQuote) +
        BigInt(row.policy.graduationTargetQuote)
      : null;
  const targetPrice =
    terminalVirtualToken && terminalVirtualQuote
      ? Number(formatUnits(terminalVirtualQuote, quoteDecimals)) /
        Number(formatEther(terminalVirtualToken))
      : null;
  return {
    address: getAddress(row.tokenAddress),
    factory: getAddress(row.factoryAddress || launchpadAddress!),
    name: row.name,
    symbol: row.symbol,
    slug: row.slug,
    creator: getAddress(row.creatorAddress),
    graduated: row.isGraduated,
    lifecycle: row.state,
    pending: row.state === "ready",
    readyAt: row.readyAt ? Math.floor(Date.parse(row.readyAt) / 1_000) : null,
    feeBps: row.policy.feeBps,
    creatorTaxBps: row.policy.creatorTaxBps,
    creatorShareBps: row.policy.creatorFeeShareBps,
    buybackShareBps: row.policy.buybackFeeShareBps,
    createdBlock: row.launchBlock,
    createdAt: row.launchedAt,
    price,
    targetPrice,
    graduationTargetWeth: row.policy.graduationTargetQuote
      ? formatUnits(BigInt(row.policy.graduationTargetQuote), quoteDecimals)
      : null,
    initialVirtualQuote: row.policy.initialVirtualQuote,
    marketCap:
      price === null || supplyAmount === null ? null : price * supplyAmount,
    curveLiquidityWeth:
      row.isGraduated ||
      row.metrics.virtualQuote == null ||
      row.policy.initialVirtualQuote == null
        ? null
        : Number(
            formatUnits(
              BigInt(row.metrics.virtualQuote) >
                BigInt(row.policy.initialVirtualQuote)
                ? BigInt(row.metrics.virtualQuote) -
                    BigInt(row.policy.initialVirtualQuote)
                : 0n,
              quoteDecimals,
            ),
          ),
    progress:
      curveSupply && curveSupply > 0n
        ? Number((sold * 10_000n) / curveSupply) / 100
        : 0,
    supply: row.policy.totalSupply,
    curveSupply: row.policy.curveSupply,
    imageUrl: row.imageUrl,
    bio: row.bio,
    description: row.description,
    website: row.website,
    xUrl: row.xUrl,
    telegramUrl: row.telegramUrl,
    discordUrl: row.discordUrl,
    socialsEdited: row.socialsEdited,
    metadataUri: row.metadataUri || null,
    pool: row.poolAddress ? getAddress(row.poolAddress) : null,
    quoteSymbol: row.quoteSymbol ?? "WETH",
    quoteDecimals,
  };
}

async function fetchMarketsForQuote(quote: "weth" | "usdc", signal?: AbortSignal): Promise<Token[]> {
  const rows: MarketRow[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ tab: "all", limit: "50" });
    if (quote === "usdc") query.set("quote", quote);
    if (cursor) query.set("cursor", cursor);
    const page: { items: MarketRow[]; nextCursor: string | null } =
      await request(`/v1/markets?${query}`, signal);
    rows.push(
      ...page.items.filter((row) => !isHiddenMarketAddress(row.tokenAddress)),
    );
    cursor = page.nextCursor;
  } while (cursor);
  return Promise.all(rows.map(marketRowToToken));
}

export async function fetchMarkets(signal?: AbortSignal): Promise<Token[]> {
  const lists = await Promise.all([
    fetchMarketsForQuote("weth", signal),
    ...(usdcLaunchpadAddress ? [fetchMarketsForQuote("usdc", signal)] : []),
  ]);
  return lists.flat();
}

export async function fetchMarket(
  tokenAddress: Address,
  signal?: AbortSignal,
): Promise<Token | null> {
  if (isHiddenMarketAddress(tokenAddress)) return null;
  try {
    const row = await request<MarketRow>(`/v1/markets/${tokenAddress}`, signal);
    return marketRowToToken(row);
  } catch (error) {
    if (error instanceof Error && error.message === "Market not found.")
      return null;
    throw error;
  }
}

export async function resolveMarketSlug(slug: string): Promise<Address> {
  const result = await request<{ tokenAddress: Address }>(
    `/v1/markets/slug/${encodeURIComponent(slug)}`,
  );
  return getAddress(result.tokenAddress);
}

export async function fetchCreatorMarkets(
  creator: Address,
  signal?: AbortSignal,
): Promise<Token[]> {
  const tokens = await fetchMarkets(signal);
  return tokens.filter(
    (token) => token.creator.toLowerCase() === creator.toLowerCase(),
  );
}

export async function fetchMarketCandles(
  token: Token,
  interval: number,
  signal?: AbortSignal,
): Promise<MarketCandle[]> {
  const result = await request<{ items: CandleRow[] }>(
    `/v1/markets/${token.address}/candles?interval=${interval}&limit=2000`,
    signal,
  );
  return valuationCandles(token, result.items);
}

export async function fetchMarketFdvCandles(
  token: Token,
  interval: number,
  signal?: AbortSignal,
): Promise<MarketCandle[]> {
  const result = await request<{
    currency: "usd";
    items: CandleRow[];
  }>(`/v1/markets/${token.address}/candles?interval=${interval}&limit=2000&currency=usd`, signal);
  if (result.currency !== "usd") throw new Error("Historical USD prices are unavailable.");
  return valuationCandles(token, result.items);
}

function valuationCandles(token: Token, rows: CandleRow[]): MarketCandle[] {
  const supply = tokenSupply(token);
  if (!supply || !Number.isFinite(supply)) return [];
  return rows.map((row) => ({
    time: Math.floor(Date.parse(row.bucketStart) / 1_000),
    open: Number(formatEther(BigInt(row.openPriceX18))) * supply,
    high: Number(formatEther(BigInt(row.highPriceX18))) * supply,
    low: Number(formatEther(BigInt(row.lowPriceX18))) * supply,
    close: Number(formatEther(BigInt(row.closePriceX18))) * supply,
    volume: Number(formatUnits(BigInt(row.grossQuoteVolume), token.quoteDecimals ?? 18)),
  }));
}

export async function fetchMarketTrades(
  tokenAddress: Address,
  signal?: AbortSignal,
): Promise<{
  followingTraderCount: number;
  items: TradeActivity[];
}> {
  const result = await request<{
    followingTraderCount: number;
    items: TradeRow[];
  }>(`/v1/markets/${tokenAddress}/trades?limit=100`, signal);
  return {
    followingTraderCount: Number(result.followingTraderCount || 0),
    items: result.items.map((row) => ({
      id: row.id,
      trader: getAddress(row.participantAddress),
      participantRole: row.participantRole,
      venue: row.venueType,
      venueAddress: getAddress(row.venueAddress),
      executionSender: row.executionSenderAddress
        ? getAddress(row.executionSenderAddress)
        : undefined,
      isBuy: row.side === "buy",
      tokenAmount: BigInt(row.tokenAmount),
      quoteAmount: BigInt(row.walletQuoteAmount),
      ...(row.virtualQuoteAfter === null
        ? {}
        : { virtualQuoteAfter: BigInt(row.virtualQuoteAfter) }),
      timestamp: Math.floor(Date.parse(row.blockTimestamp) / 1_000),
      blockNumber: BigInt(row.blockNumber),
      logIndex: row.logIndex,
      transactionHash: row.transactionHash,
      note: row.note,
      reactionCount: row.reactionCount,
      reacted: row.reacted,
      isFollowed: row.isFollowed,
      followerCount: row.followerCount,
    })),
  };
}

export async function fetchMarketHolders(
  tokenAddress: Address,
  atBlock: bigint | null,
  signal?: AbortSignal,
): Promise<{
  atBlock: string | null;
  eligibleSupply: bigint;
  followedHolderCount: number;
  items: Array<{ address: Address; balance: bigint; isFollowed: boolean }>;
}> {
  const result = await request<{
    atBlock: string | null;
    eligibleSupply: string;
    followedHolderCount: number;
    items: Array<{ address: Address; balance: string; isFollowed: boolean }>;
  }>(
    `/v1/markets/${tokenAddress}/holders?atBlock=${atBlock === null ? "" : atBlock}&limit=50`,
    signal,
  );
  return {
    atBlock: result.atBlock,
    eligibleSupply: BigInt(result.eligibleSupply),
    followedHolderCount: Number(result.followedHolderCount || 0),
    items: result.items.map((holder) => ({
      address: getAddress(holder.address),
      balance: BigInt(holder.balance),
      isFollowed: Boolean(holder.isFollowed),
    })),
  };
}

export function fetchProtocolStats(signal?: AbortSignal) {
  return request<{
    markets: number;
    graduated: number;
    grossQuoteVolume: string;
    walletCashTurnover: string;
    traders: number;
    creatorFeesClaimed: string;
    buybackQuoteSpent: string;
    poolQuoteFees: string;
  }>("/v1/protocol/stats", signal);
}

export type MarketTapeStats = {
  tokenAddress: Address;
  netSoldWei: string;
  volume24hWei: string;
  bought24hWei: string;
  burnedTotalWei: string;
  asOf: string;
};

export function fetchMarketTapeStats(
  tokenAddress: Address,
  signal?: AbortSignal,
) {
  return request<MarketTapeStats>(`/v1/markets/${tokenAddress}/tape`, signal);
}

export function candlePriceChange(
  candles: readonly MarketCandle[],
  now = Date.now() / 1_000,
): MarketPriceChange | null {
  if (!candles.length) return null;
  const latest = candles[candles.length - 1];
  const prior = candles.findLast((candle) => candle.time <= now - 86_400);
  const baseline = prior ?? candles[0];
  if (!latest || !baseline || baseline.close <= 0) return null;
  const percent = (latest.close / baseline.close - 1) * 100;
  return Number.isFinite(percent)
    ? { percent, period: prior ? "24h" : "since first trade" }
    : null;
}

export async function fetchMarketPreviewStats(
  tokens: readonly Token[],
  signal?: AbortSignal,
): Promise<MarketPreviewStatsByToken> {
  type PreviewPage = {
    items: Array<{
      tokenAddress: Address;
      policy: { totalSupply: string | null };
      metrics: {
        tradeCount: number;
        uniqueTraderCount: number;
        recentGrossQuoteVolume: string;
        buyQuoteVolume24h?: string;
        sellQuoteVolume24h?: string;
        activeWallets24h?: number;
        latestTradeAt?: string | null;
        athPriceX18: string | null;
        change1hBps: number | null;
        change6hBps: number | null;
        change24hBps: number | null;
      };
    }>;
    nextCursor: string | null;
  };
  const items: PreviewPage["items"] = [];
  const quotes = new Set(tokens.map((token) => token.quoteSymbol === "USDC.e" ? "usdc" : "weth"));
  await Promise.all([...quotes].map(async (quote) => {
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ tab: "all", limit: "50", quote });
      if (cursor) query.set("cursor", cursor);
      const page: PreviewPage = await request(`/v1/markets?${query}`, signal);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
  }));
  const byAddress = new Map(
    items.map((item) => [item.tokenAddress.toLowerCase(), item]),
  );
  return Object.fromEntries(
    tokens.map((token) => {
      const address = token.address.toLowerCase();
      const item = byAddress.get(address);
      const supply = item?.policy.totalSupply
        ? Number(formatEther(BigInt(item.policy.totalSupply)))
        : tokenSupply(token);
      const athPrice = item?.metrics.athPriceX18
        ? Number(formatEther(BigInt(item.metrics.athPriceX18)))
        : null;
      const quoteNumber = (amount: string) =>
        Number(formatUnits(BigInt(amount), token.quoteDecimals ?? 18));
      return [
        address,
        {
          athMarketCap:
            supply && athPrice ? supply * athPrice : (token.marketCap ?? null),
          transactions: item?.metrics.tradeCount ?? 0,
          traders: item?.metrics.uniqueTraderCount ?? 0,
          volume24h: item
            ? quoteNumber(item.metrics.recentGrossQuoteVolume)
            : 0,
          buyVolume24h: item?.metrics.buyQuoteVolume24h == null
            ? undefined
            : quoteNumber(item.metrics.buyQuoteVolume24h),
          sellVolume24h: item?.metrics.sellQuoteVolume24h == null
            ? undefined
            : quoteNumber(item.metrics.sellQuoteVolume24h),
          activeWallets24h: item?.metrics.activeWallets24h,
          lastTradeAt: item?.metrics.latestTradeAt,
          change1h:
            item?.metrics.change1hBps == null
              ? null
              : item.metrics.change1hBps / 100,
          change6h:
            item?.metrics.change6hBps == null
              ? null
              : item.metrics.change6hBps / 100,
          change24h:
            item?.metrics.change24hBps == null
              ? null
              : item.metrics.change24hBps / 100,
        },
      ];
    }),
  );
}
