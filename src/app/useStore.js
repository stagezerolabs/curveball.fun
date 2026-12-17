import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { formatEther, formatUnits } from "viem";
import {
  discoverAllTokens,
  discoverCreatorTokens,
  discoverToken,
} from "../creatorTokens";
import {
  activeChainId,
  launchpadAddress,
  requireCurveballSdk,
  usdcLaunchpadAddress,
} from "../lib/web3";
import { readableError } from "../lib/errors";
import { formatTradeAmount } from "../lib/format.js";
import { PendingTransactionError } from "../sdk/sdk";
import { hasPublishedArtwork, USDC_LAUNCH_ENABLED } from "../lib/launchForm";
import { tradeQuoteKey, tradeVenueForMarket } from "../lib/marketState";
import { isHiddenMarketAddress } from "../lib/marketVisibility";
import { isUsdcFactory, sdkForMarket } from "../lib/marketFactories";
import {
  parsePaymentAmount,
  stablecoinSdkForMarket,
  stablecoinStepsForMarket,
} from "../lib/stablecoinTrading";
import {
  readStablecoinStepFlow,
  saveStablecoinStepFlow,
} from "../lib/stablecoinStepStorage";
import {
  readPendingStablecoinBuy,
  savePendingStablecoinBuy,
} from "../lib/pendingStablecoinBuy";
import { RevertedStablecoinBuyError } from "../sdk/stablecoinBuy";
import {
  fetchCreatorMarkets,
  fetchMarket as fetchIndexedMarket,
  fetchMarkets as fetchIndexedMarkets,
} from "../markets/api";
import { socialApiBaseUrl } from "../social/api";

const MARKET_CACHE_TTL_MS = 30_000;
let marketsRequest = null;
const tokenRequests = new Map();
const creatorRequests = new Map();
let quoteRequestId = 0;

// The market cache can hold hundreds of tokens; zustand serializes and writes it
// synchronously on every set(), and polling updates tokenLoading/tokenFetchedAt
// a dozen times a minute. Batching writes into one commit every few seconds (and
// flushing when the tab hides) removes that main-thread jank on the market pages.
function createDebouncedLocalStorage(delayMs = 3_000) {
  let pending = null;
  let timer = null;
  let flushBound = false;

  const commit = () => {
    timer = null;
    if (!pending) return;
    const { name, value } = pending;
    pending = null;
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Quota or blocked storage: the in-memory store keeps working regardless.
    }
  };

  const flush = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    commit();
  };

  const schedule = () => {
    if (timer !== null) return;
    if (
      !flushBound &&
      typeof window !== "undefined" &&
      typeof document !== "undefined"
    ) {
      flushBound = true;
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
    }
    timer = window.setTimeout(commit, delayMs);
  };

  return {
    getItem: (name) => {
      try {
        return window.localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending = { name, value };
      schedule();
    },
    removeItem: (name) => {
      if (pending?.name === name) pending = null;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      try {
        window.localStorage.removeItem(name);
      } catch {
        // Ignore storage errors; the in-memory store is unaffected.
      }
    },
  };
}

const cacheKey = (address) => address.toLowerCase();
const isFresh = (fetchedAt) =>
  Boolean(fetchedAt) && Date.now() - fetchedAt < MARKET_CACHE_TTL_MS;

function cacheTokens(current, discovered, fetchedAt = Date.now()) {
  const tokenCache = { ...current.tokenCache };
  const tokenFetchedAt = { ...current.tokenFetchedAt };
  for (const token of discovered) {
    if (isHiddenMarketAddress(token.address)) continue;
    const key = cacheKey(token.address);
    tokenCache[key] = token;
    tokenFetchedAt[key] = fetchedAt;
  }
  return { tokenCache, tokenFetchedAt };
}

function mergeTokenLists(current, discovered) {
  const merged = new Map(
    discovered
      .filter((token) => !isHiddenMarketAddress(token.address))
      .map((token) => [token.address.toLowerCase(), token]),
  );
  for (const token of current) {
    if (isHiddenMarketAddress(token.address)) continue;
    if (!merged.has(token.address.toLowerCase())) {
      merged.set(token.address.toLowerCase(), token);
    }
  }
  return [...merged.values()];
}

export function rehydrateMarketCache(persisted, current) {
  const configured = (token) =>
    token?.factory?.toLowerCase() === launchpadAddress?.toLowerCase() &&
    !isHiddenMarketAddress(token?.address);
  const tokens = validCachedTokens(persisted?.tokens).filter(configured);
  const tokenCache = Object.fromEntries(
    Object.entries(persisted?.tokenCache ?? {}).filter(([, token]) =>
      configured(token),
    ),
  );
  const creatorTokens = Object.fromEntries(
    Object.entries(persisted?.creatorTokens ?? {}).map(([creator, entries]) => [
      creator,
      validCachedTokens(entries).filter(configured),
    ]),
  );
  const tokenFetchedAt = Object.fromEntries(
    Object.entries(persisted?.tokenFetchedAt ?? {}).filter(
      ([address]) => !isHiddenMarketAddress(address),
    ),
  );
  return {
    ...current,
    ...persisted,
    tokens,
    tokenCache,
    tokenFetchedAt,
    creatorTokens,
    marketsFetchedAt: 0,
  };
}

const validCachedTokens = (tokens) =>
  Array.isArray(tokens)
    ? tokens.filter((item) => typeof item?.address === "string")
    : [];

export function createdTokenCacheUpdate(state, token) {
  if (isHiddenMarketAddress(token.address)) return {};
  const tokenKey = cacheKey(token.address);
  const creatorKey = cacheKey(token.creator);
  const creatorTokens =
    state.creatorTokens && typeof state.creatorTokens === "object"
      ? state.creatorTokens
      : {};
  const creatorWasLoaded = Object.prototype.hasOwnProperty.call(
    creatorTokens,
    creatorKey,
  );
  return {
    tokenCache: { ...state.tokenCache, [tokenKey]: token },
    tokenFetchedAt: { ...state.tokenFetchedAt, [tokenKey]: 0 },
    tokens: state.marketsFetchedAt
      ? [
          token,
          ...validCachedTokens(state.tokens).filter(
            (item) => cacheKey(item.address) !== tokenKey,
          ),
        ]
      : state.tokens,
    creatorTokens: creatorWasLoaded
      ? {
          ...creatorTokens,
          [creatorKey]: [
            token,
            ...validCachedTokens(creatorTokens[creatorKey]).filter(
              (item) => cacheKey(item.address) !== tokenKey,
            ),
          ],
        }
      : creatorTokens,
    creatorFetchedAt: { ...state.creatorFetchedAt, [creatorKey]: 0 },
  };
}

function cachedBigInt(value) {
  try {
    return typeof value === "string" ? BigInt(value) : null;
  } catch {
    return null;
  }
}

export function confirmedTradeCacheUpdate(
  state,
  token,
  marketState,
  fetchedAt = Date.now(),
) {
  if (isHiddenMarketAddress(token.address)) return {};
  const tokenKey = cacheKey(token.address);
  const creatorKey = cacheKey(token.creator);
  const invalidated = {
    marketsFetchedAt: 0,
    creatorFetchedAt: { ...state.creatorFetchedAt, [creatorKey]: 0 },
  };

  if (!marketState) {
    return {
      ...invalidated,
      tokenFetchedAt: { ...state.tokenFetchedAt, [tokenKey]: 0 },
    };
  }

  const curveSupply = cachedBigInt(token.curveSupply);
  const supply = cachedBigInt(token.supply);
  const initialVirtualQuote = cachedBigInt(token.initialVirtualQuote);
  const price =
    marketState.virtualToken === 0n
      ? null
      : Number(formatUnits(marketState.virtualQuote, token.quoteDecimals ?? 18)) /
        Number(formatEther(marketState.virtualToken));
  const impliedSupply =
    token.price && token.marketCap != null
      ? token.marketCap / token.price
      : null;
  const supplyAmount =
    supply === null ? impliedSupply : Number(formatEther(supply));
  const marketUpdate = {
    price,
    marketCap:
      price === null || supplyAmount === null
        ? token.marketCap
        : price * supplyAmount,
    progress:
      curveSupply === null || curveSupply === 0n
        ? token.progress
        : Number((marketState.sold * 10_000n) / curveSupply) / 100,
    curveLiquidityWeth:
      initialVirtualQuote === null
        ? token.curveLiquidityWeth
        : Number(
            formatUnits(
              marketState.virtualQuote > initialVirtualQuote
                ? marketState.virtualQuote - initialVirtualQuote
                : 0n,
              token.quoteDecimals ?? 18,
            ),
          ),
    pending:
      curveSupply === null ? token.pending : marketState.sold >= curveSupply,
  };
  const updateToken = (cached) =>
    cacheKey(cached.address) === tokenKey
      ? { ...cached, ...marketUpdate }
      : cached;
  const cachedToken = state.tokenCache[tokenKey] ?? token;
  const creatorTokensByCreator =
    state.creatorTokens && typeof state.creatorTokens === "object"
      ? state.creatorTokens
      : {};
  const creatorTokens = Object.fromEntries(
    Object.entries(creatorTokensByCreator).map(([key, tokens]) => [
      key,
      validCachedTokens(tokens).map(updateToken),
    ]),
  );

  return {
    ...invalidated,
    tokens: validCachedTokens(state.tokens).map(updateToken),
    tokenCache: { ...state.tokenCache, [tokenKey]: updateToken(cachedToken) },
    tokenFetchedAt: { ...state.tokenFetchedAt, [tokenKey]: fetchedAt },
    creatorTokens,
  };
}

// A WETH amount is meaningless as a token amount, so switching sides clears it.
export function sideChangeUpdate(state, side) {
  return {
    side,
    amount: state.side === side ? state.amount : "0",
    quotePreview: null,
    quoteContext: null,
    quoteError: null,
    quoting: false,
  };
}

export function confirmedTradeStateUpdate(state, side, token, result) {
  const received = `${formatTradeAmount(
    Number(formatUnits(result.quotedOutput, side === "sell" ? token.quoteDecimals ?? 18 : 18)),
  )} ${side === "buy" ? token.symbol : (token.quoteSymbol ?? "WETH")}`;
  return {
    ...confirmedTradeCacheUpdate(state, token, result.marketState),
    // The input follows the user: a finished trade starts the next one fresh.
    amount: "0",
    tradeMessage: `${side === "buy" ? "Bought" : "Sold"} ${received}`,
    quotePreview: null,
    quoteContext: null,
    quoteError: null,
  };
}

export const useStore = create(
  persist(
    (set, get) => ({
      tokens: [],
      loading: false,
      marketsFetchedAt: 0,
      marketError: "",
      tokenCache: {},
      tokenFetchedAt: {},
      tokenLoading: {},
      tokenErrors: {},
      creatorTokens: {},
      creatorFetchedAt: {},
      creatorLoading: {},
      creatorErrors: {},
      actionError: "",
      tradeMessage: "",
      tradeProgress: null,
      pendingStablecoinBuy: readPendingStablecoinBuy(),
      stablecoinStepFlow: readStablecoinStepFlow(),
      amount: "0",
      side: "buy",
      isPending: false,
      quotePreview: null,
      quoteContext: null,
      quoteError: null,
      quoting: false,
      lastCreatedToken: null,
      launchProgress: null,

      setAmount: (amount) => {
        if (amount === get().amount) return;
        quoteRequestId += 1;
        set({
          amount,
          quotePreview: null,
          quoteContext: null,
          quoteError: null,
          quoting: false,
        });
      },
      setSide: (side) => {
        quoteRequestId += 1;
        set((state) => sideChangeUpdate(state, side));
      },
      setActionError: (actionError) => set({ actionError }),
      clearTradeMessage: () => set({ tradeMessage: "" }),
      clearLaunchProgress: () => set({ launchProgress: null }),
      mergeTokens: (discovered) =>
        set((state) => {
          return {
            tokens: mergeTokenLists(state.tokens, discovered),
            ...cacheTokens(state, discovered),
            marketError: "",
          };
        }),

      loadMarkets: async (client, { force = false } = {}) => {
        const backendEnabled = Boolean(socialApiBaseUrl);
        if (!client && !backendEnabled) {
          set({ loading: false });
          return get().tokens;
        }

        const state = get();
        if (!force && isFresh(state.marketsFetchedAt)) return state.tokens;
        if (marketsRequest) return marketsRequest;

        set({ loading: true, marketError: "" });
        marketsRequest = (
          backendEnabled
            ? fetchIndexedMarkets()
            : discoverAllTokens(client, (discovered) => {
                if (!discovered.length) return;
                set((current) => ({
                  tokens: mergeTokenLists(current.tokens, discovered),
                  ...cacheTokens(current, discovered),
                }));
              })
        )
          .then((discovered) => {
            const fetchedAt = Date.now();
            set((current) => ({
              tokens: backendEnabled
                ? mergeTokenLists(
                    current.tokens.filter((token) => token.indexing),
                    discovered,
                  )
                : discovered.filter(
                    (token) => !isHiddenMarketAddress(token.address),
                  ),
              ...cacheTokens(current, discovered, fetchedAt),
              loading: false,
              marketsFetchedAt: fetchedAt,
              marketError: "",
            }));
            return get().tokens;
          })
          .catch((cause) => {
            set((current) => ({
              loading: false,
              marketError: readableError(
                cause,
                current.tokens.length
                  ? "Could not refresh markets. Showing saved data; try again."
                  : "Could not read markets from the configured network.",
              ),
            }));
            throw cause;
          })
          .finally(() => {
            marketsRequest = null;
          });

        return marketsRequest;
      },

      loadToken: async (client, address, { force = false } = {}) => {
        const backendEnabled = Boolean(socialApiBaseUrl);
        if (
          (!client && !backendEnabled) ||
          !address ||
          isHiddenMarketAddress(address)
        )
          return null;
        const key = cacheKey(address);
        const state = get();
        if (!force && isFresh(state.tokenFetchedAt[key])) {
          return state.tokenCache[key] ?? null;
        }
        if (tokenRequests.has(key)) return tokenRequests.get(key);

        set((current) => ({
          tokenLoading: { ...current.tokenLoading, [key]: true },
          tokenErrors: { ...current.tokenErrors, [key]: "" },
        }));
        const request = (
          backendEnabled
            ? fetchIndexedMarket(address)
            : discoverToken(client, address)
        )
          .then((token) => {
            const visibleToken =
              token && !isHiddenMarketAddress(token.address) ? token : null;
            const fetchedAt = Date.now();
            set((current) => ({
              tokenCache: { ...current.tokenCache, [key]: visibleToken },
              tokenFetchedAt: { ...current.tokenFetchedAt, [key]: fetchedAt },
              tokenLoading: { ...current.tokenLoading, [key]: false },
              tokenErrors: { ...current.tokenErrors, [key]: "" },
              tokens:
                visibleToken && current.marketsFetchedAt
                  ? mergeTokenLists(current.tokens, [visibleToken])
                  : current.tokens,
            }));
            return visibleToken;
          })
          .catch((cause) => {
            set((current) => ({
              tokenLoading: { ...current.tokenLoading, [key]: false },
              tokenErrors: {
                ...current.tokenErrors,
                [key]: readableError(
                  cause,
                  "Could not read this market from the configured network.",
                ),
              },
            }));
            throw cause;
          })
          .finally(() => tokenRequests.delete(key));
        tokenRequests.set(key, request);
        return request;
      },

      loadCreatorTokens: async (client, creator, { force = false } = {}) => {
        const backendEnabled = Boolean(socialApiBaseUrl);
        if ((!client && !backendEnabled) || !creator) return [];
        const key = cacheKey(creator);
        const state = get();
        if (!force && isFresh(state.creatorFetchedAt[key])) {
          return state.creatorTokens[key] ?? [];
        }
        if (creatorRequests.has(key)) return creatorRequests.get(key);

        set((current) => ({
          creatorLoading: { ...current.creatorLoading, [key]: true },
          creatorErrors: { ...current.creatorErrors, [key]: "" },
        }));
        const request = (
          backendEnabled
            ? fetchCreatorMarkets(creator)
            : discoverCreatorTokens(client, creator)
        )
          .then((tokens) => {
            const visibleTokens = tokens.filter(
              (token) => !isHiddenMarketAddress(token.address),
            );
            const fetchedAt = Date.now();
            set((current) => ({
              creatorTokens: { ...current.creatorTokens, [key]: visibleTokens },
              creatorFetchedAt: {
                ...current.creatorFetchedAt,
                [key]: fetchedAt,
              },
              creatorLoading: { ...current.creatorLoading, [key]: false },
              creatorErrors: { ...current.creatorErrors, [key]: "" },
              ...cacheTokens(current, visibleTokens, fetchedAt),
            }));
            return visibleTokens;
          })
          .catch((cause) => {
            set((current) => ({
              creatorLoading: { ...current.creatorLoading, [key]: false },
              creatorErrors: {
                ...current.creatorErrors,
                [key]: readableError(
                  cause,
                  "Could not read this wallet's launches from the configured network.",
                ),
              },
            }));
            throw cause;
          })
          .finally(() => creatorRequests.delete(key));
        creatorRequests.set(key, request);
        return request;
      },

      invalidateMarkets: () => set({ marketsFetchedAt: 0 }),

      fetchQuote: async (token) => {
        const { amount, side } = get();
        const key = token ? tradeQuoteKey(token, side, amount) : null;
        if (get().quoting && get().quoteContext === key) return;
        const requestId = ++quoteRequestId;
        const value = Number(amount);
        const venue = token ? tradeVenueForMarket(token) : null;
        if (
          !token ||
          !amount ||
          !Number.isFinite(value) ||
          value <= 0 ||
          venue === "pool-pending"
        ) {
          set({
            quotePreview: null,
            quoteContext: null,
            quoteError: null,
            quoting: false,
          });
          return;
        }
        set({
          quotePreview: null,
          quoteContext: key,
          quoteError: null,
          quoting: true,
        });
        try {
          const input = parsePaymentAmount(amount, side === "buy" && isUsdcFactory(token.factory) ? 6 : 18);
          const sdk = sdkForMarket(token.factory);
          const out =
            venue === "pool"
              ? await sdk.quotePoolTrade(side, token.address, token.pool, input)
              : await sdk.quoteTrade(side, token.address, input);
          if (requestId !== quoteRequestId) return;
          set({
            quotePreview: out,
            quoteContext: key,
            quoting: false,
          });
        } catch {
          if (requestId === quoteRequestId)
            set({
              quotePreview: null,
              quoteContext: null,
              quoteError: key,
              quoting: false,
            });
        }
      },

      createToken: async (event) => {
        event.preventDefault();
        const submittedForm = event.currentTarget;
        const form = new FormData(submittedForm);
        const maxLaunchFeeRaw = String(form.get("maxLaunchFeeWei") ?? "");
        const input = {
          name: String(form.get("name") ?? ""),
          symbol: String(form.get("symbol") ?? ""),
          uri: String(form.get("uri") ?? ""),
          creatorTaxBps: Number(form.get("creatorTaxBps") ?? 0),
          ...(/^\d+$/.test(maxLaunchFeeRaw)
            ? { maxLaunchFeeWei: BigInt(maxLaunchFeeRaw) }
            : {}),
        };
        // The launchpad rejects an empty metadata URI, and metadata is published with the artwork.
        if (!hasPublishedArtwork(input.uri)) {
          set({
            launchProgress: {
              phase: "error",
              hash: null,
              error:
                "Add artwork and wait for it to finish publishing before launching.",
            },
          });
          return;
        }
        const { startAction, endAction, handleActionError } = get();
        startAction();
        set({ launchProgress: { phase: "preparing", hash: null, error: "" } });

        try {
          const initialBuy = String(form.get("initialBuy") ?? "").trim();
          const usesUsdc = form.get("launchQuote") === "usdc";
          if (usesUsdc && !USDC_LAUNCH_ENABLED)
            throw Error("Only WETH launches are currently available.");
          const factory = usesUsdc ? usdcLaunchpadAddress : launchpadAddress;
          if (!factory) throw Error("This launchpad is unavailable.");
          const sdk = sdkForMarket(factory);
          const onProgress = (phase, hash = null) =>
            set({ launchProgress: { phase, hash, error: "" } });
          const result =
            initialBuy && Number(initialBuy) > 0
              ? await sdk.launchAndBuy(
                  input,
                  parsePaymentAmount(initialBuy, usesUsdc ? 6 : 18),
                  onProgress,
                )
              : await sdk.createToken(input, onProgress);

          try {
            const token = {
              address: result.token,
              factory,
              quoteSymbol: usesUsdc ? "USDC.e" : "WETH",
              quoteDecimals: usesUsdc ? 6 : 18,
              name: input.name.trim(),
              symbol: input.symbol.trim(),
              creator: result.creator,
              graduated: false,
              createdAt: new Date().toISOString(),
              metadataUri: input.uri || null,
              indexing: true,
            };
            set((state) => ({
              ...createdTokenCacheUpdate(state, token),
              tradeMessage: `Token created at ${result.token}.`,
              lastCreatedToken: result.token,
              marketsFetchedAt: 0,
            }));
            submittedForm.reset();
          } catch {
            // A confirmed transaction cannot be undone by a stale browser cache.
            set({ lastCreatedToken: result.token, marketsFetchedAt: 0 });
          }
          set({
            launchProgress: {
              phase: "success",
              hash: result.hash ?? null,
              error: "",
            },
          });
        } catch (error) {
          handleActionError(error);
          set((state) => ({
            launchProgress: {
              phase:
                error instanceof PendingTransactionError ? "pending" : "error",
              hash: state.launchProgress?.hash ?? null,
              error: readableError(error, "Token launch failed."),
            },
          }));
        } finally {
          endAction();
        }
      },

      trade: async (side, token, lifecycle = {}) => {
        const {
          amount,
          quotePreview,
          quoteContext,
          startAction,
          endAction,
          handleActionError,
        } = get();
        startAction();
        set({ tradeProgress: { side, phase: "preparing" } });

        try {
          if (!token)
            throw Error("Select a market and configure the launchpad.");
          const value = Number(amount);
          if (!amount || !Number.isFinite(value) || value <= 0)
            throw Error("Enter an amount greater than zero.");

          const input = parsePaymentAmount(amount, side === "buy" && isUsdcFactory(token.factory) ? 6 : 18);
          const venue = tradeVenueForMarket(token);
          if (lifecycle.requireDisplayedQuote && (quotePreview === null || quoteContext !== tradeQuoteKey(token, side, amount)))
            throw Error("Wait for a fresh purchase quote before confirming.");
          if (venue === "pool-pending")
            throw Error("This market's Icarus pool is not available yet.");
          const onProgress = (phase, hash) => {
            lifecycle.onProgress?.(phase, hash);
            set({ tradeProgress: { side, phase } });
          };
          const sdk = sdkForMarket(token.factory);
          let result;
          if (venue === "pool") {
            if (
              quotePreview === null ||
              quoteContext !== tradeQuoteKey(token, side, amount)
            )
              throw Error(
                "Wait for a current Icarus pool quote before trading.",
              );
            result = await sdk.tradePool(
              side,
              token.address,
              token.pool,
              input,
              onProgress,
              quotePreview,
            );
          } else {
            result = await sdk.trade(side, token.address, input, onProgress, lifecycle.requireDisplayedQuote ? quotePreview : undefined);
          }

          lifecycle.onConfirmed?.(result);
          quoteRequestId += 1;
          set((state) =>
            confirmedTradeStateUpdate(
              state,
              side,
              token,
              venue === "pool" ? { ...result, marketState: null } : result,
            ),
          );
          if (venue === "pool") void get().fetchQuote(token);
        } catch (error) {
          lifecycle.onError?.(error);
          handleActionError(error);
        } finally {
          endAction();
        }
      },

      buyWithStablecoin: async (token, quote) => {
        if (
          get().isPending ||
          get().pendingStablecoinBuy ||
          get().stablecoinStepFlow
        )
          return;
        get().startAction();
        try {
          const sdk = stablecoinSdkForMarket(token.factory);
          if (
            tradeVenueForMarket(token) !== (quote.venue === "pool" ? "pool" : "curve") ||
            quote.token.toLowerCase() !== token.address.toLowerCase() ||
            quote.amountIn !==
              parsePaymentAmount(get().amount, sdk.route.decimals)
          ) {
            throw Error("Refresh the USDC.e quote before buying.");
          }
          const result = await sdk.buy(quote, {
            onProgress: (phase) =>
              set({ tradeProgress: { side: "buy", phase } }),
            onSubmitted: (batchId) => {
              const pending = {
                batchId,
                chainId: quote.chainId,
                launchpad: quote.launchpad,
                account: quote.account,
                token: quote.token,
                venue: quote.venue,
              };
              savePendingStablecoinBuy(pending);
              set({ pendingStablecoinBuy: pending });
            },
          });
          savePendingStablecoinBuy(null);
          quoteRequestId += 1;
          set((state) => ({
            ...confirmedTradeStateUpdate(state, "buy", token, {
              quotedOutput: result.trade.tokenAmount,
              marketState: null,
            }),
            pendingStablecoinBuy: null,
          }));
          return { ...result, quote };
        } catch (error) {
          if (error instanceof RevertedStablecoinBuyError) {
            savePendingStablecoinBuy(null);
            set({ pendingStablecoinBuy: null });
          }
          get().handleActionError(error);
        } finally {
          get().endAction();
        }
      },

      buyWithStablecoinSteps: async (token, quote) => {
        if (get().isPending || get().pendingStablecoinBuy) return false;
        const existing = get().stablecoinStepFlow;
        if (
          existing &&
          existing.quote.token.toLowerCase() !== token.address.toLowerCase()
        ) {
          get().setActionError(
            "Finish the purchase already in progress before starting another.",
          );
          return false;
        }
        get().startAction();
        try {
          const sdk = stablecoinStepsForMarket(token.factory);
          if (tradeVenueForMarket(token) !== (quote.venue === "pool" ? "pool" : "curve") && !existing?.pendingHash)
            throw Error("This market is no longer open for buys.");
          if (quote.token.toLowerCase() !== token.address.toLowerCase())
            throw Error("Select the original market to continue.");
          const flow = existing ?? {
            quote,
            stage: "approve-stable",
            pendingHash: null,
          };
          const result = await sdk.run(
            flow,
            (next) => {
              saveStablecoinStepFlow(next);
              set({ stablecoinStepFlow: next });
            },
            (phase) => set({ tradeProgress: { side: "buy", phase } }),
          );
          saveStablecoinStepFlow(null);
          quoteRequestId += 1;
          set((state) => ({
            ...confirmedTradeStateUpdate(state, "buy", token, {
              quotedOutput: result.trade.tokenAmount,
              marketState: null,
            }),
            stablecoinStepFlow: null,
          }));
          return result;
        } catch (error) {
          get().handleActionError(error);
          return false;
        } finally {
          get().endAction();
        }
      },

      refreshStablecoinSteps: async (token) => {
        const flow = get().stablecoinStepFlow;
        if (
          !flow ||
          get().isPending ||
          flow.quote.token.toLowerCase() !== token.address.toLowerCase()
        )
          return;
        get().startAction();
        try {
          const updated = await stablecoinStepsForMarket(token.factory).refresh(
            flow,
          );
          saveStablecoinStepFlow(updated);
          set({ stablecoinStepFlow: updated });
        } catch (error) {
          get().handleActionError(error);
        } finally {
          get().endAction();
        }
      },

      cancelStablecoinSteps: () => {
        if (get().isPending || get().stablecoinStepFlow?.pendingHash) return;
        saveStablecoinStepFlow(null);
        set({ stablecoinStepFlow: null, actionError: "", amount: "0" });
      },

      checkStablecoinBuy: async (token) => {
        const pending = get().pendingStablecoinBuy;
        if (
          !pending ||
          get().isPending ||
          pending.token.toLowerCase() !== token.address.toLowerCase()
        )
          return;
        get().startAction();
        set({ tradeProgress: { side: "buy", phase: "tradeConfirming" } });
        try {
          const result = await stablecoinSdkForMarket(token.factory).confirmBuy(
            pending,
            pending.batchId,
          );
          savePendingStablecoinBuy(null);
          quoteRequestId += 1;
          set((state) => ({
            ...confirmedTradeStateUpdate(state, "buy", token, {
              quotedOutput: result.trade.tokenAmount,
              marketState: null,
            }),
            pendingStablecoinBuy: null,
          }));
        } catch (error) {
          if (error instanceof RevertedStablecoinBuyError) {
            savePendingStablecoinBuy(null);
            set({ pendingStablecoinBuy: null });
          }
          get().handleActionError(error);
        } finally {
          get().endAction();
        }
      },

      // Permissionless market actions: the caller pays gas, and nothing is routed to whoever clicks.
      // CurveLpLocker.claim sends LP fees to the escrow for the market's split; buyback spends one paced
      // chunk of the shared CURVE budget and burns CURVE; graduate seeds a sold-out pool.
      claimPoolFees: (pool, factory) =>
        get().runMarketAction(
          factory,
          (sdk) => {
            if (!pool) throw Error("This market has no pool yet.");
            return sdk.claimPoolFees(pool);
          },
          "Claiming pool fees…",
          "Claimed pool fees",
        ),

      runBuyback: (token, factory) =>
        get().runMarketAction(
          factory,
          (sdk) => sdk.buyback(),
          "Running the buyback…",
          "Buyback submitted. It skips without spending when the pool price is unsafe.",
        ),

      graduateMarket: (token, factory) =>
        get().runMarketAction(
          factory,
          (sdk) => sdk.graduate(token),
          "Graduating the market…",
          "Market graduated into its pool.",
        ),

      // Escrow claims pay creator fees to the connected wallet.
      // `label` names what was claimed, e.g. "0.0123 WETH", for the toast.
      claimEscrow: (asset, factory, label) =>
        get().runMarketAction(
          factory,
          (sdk) => sdk.claimEscrow(asset),
          "Claiming fees…",
          label ? `Claimed ${label} fees` : "Claimed your fees",
        ),

      runMarketAction: async (
        factory,
        action,
        progressMessage,
        doneMessage,
      ) => {
        const { startAction, endAction, handleActionError } = get();
        startAction();
        try {
          set({ tradeMessage: progressMessage });
          await action(sdkForMarket(factory));
          set({ tradeMessage: doneMessage, marketsFetchedAt: 0 });
        } catch (error) {
          handleActionError(error);
        } finally {
          endAction();
        }
      },

      startAction: () =>
        set({
          isPending: true,
          actionError: "",
          tradeMessage: "",
          tradeProgress: null,
        }),
      endAction: () => set({ isPending: false, tradeProgress: null }),
      handleActionError: (error) =>
        set({
          actionError: readableError(
            error,
            "Transaction failed. Please try again.",
          ),
          isPending: false,
          tradeMessage: "",
        }),
    }),
    {
      name: `curveball-chain-cache:${activeChainId}:${launchpadAddress ?? "unconfigured"}:current`,
      version: 5,
      storage: createJSONStorage(() => createDebouncedLocalStorage()),
      partialize: (state) => ({
        tokens: state.tokens,
        marketsFetchedAt: state.marketsFetchedAt,
        tokenCache: state.tokenCache,
        tokenFetchedAt: state.tokenFetchedAt,
        creatorTokens: state.creatorTokens,
        creatorFetchedAt: state.creatorFetchedAt,
      }),
      merge: rehydrateMarketCache,
    },
  ),
);
