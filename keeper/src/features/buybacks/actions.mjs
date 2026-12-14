import { formatEther, parseEventLogs, zeroAddress } from "viem";
import { buybackAbi } from "../../../abi.mjs";
import { captureKeeperException } from "../../runtime/instrument.mjs";
import { FAILURE_RETRY_MS } from "../../runtime/retry.mjs";

const SKIP_REASONS = [
  "too few observations",
  "quote failed",
  "Icarus paused",
  "price outside the band",
];
const CURVE_BUYBACK_KEY = "curve-buyback";
const SKIPPED_BUYBACK_RETRY_MS = 3_600_000;
const MILLION_CURVE = 1_000_000n * 10n ** 18n;

export function createBuybackActions({
  publicClient,
  walletClient,
  constants,
  logger,
  now,
  send,
  retry,
  minConversionWeth,
  minConversionQuote = minConversionWeth,
  conversionCooldownMs,
  quoteKind = "weth",
  maxBuybackWethPerMillionCurve,
  buybackHistory,
}) {
  const quoteConversionKey = `quote-conversion:${constants.buybackTreasury.toLowerCase()}`;
  function treasuryEvents(logs) {
    return parseEventLogs({
      abi: buybackAbi,
      logs: logs.filter(({ address }) =>
        address.toLowerCase() === constants.buybackTreasury.toLowerCase()),
    });
  }

  function skipReason(events) {
    const skipped = events.find(({ eventName }) => eventName === "SwapSkipped");
    if (!skipped) return null;
    return SKIP_REASONS[skipped.args.reason] ?? `reason ${skipped.args.reason}`;
  }

  async function checkBuybackPrice(target) {
    const [block] = await publicClient.simulateBlocks({
      blocks: [{ calls: [{
        from: walletClient.account.address,
        to: constants.buybackTreasury,
        abi: buybackAbi,
        functionName: "buyback",
      }] }],
    });
    const [call] = block.calls;
    if (call.status !== "success") throw call.error ?? new Error("Buyback simulation failed.");
    const events = treasuryEvents(call.logs ?? []);
    const skipped = skipReason(events);
    if (skipped) return `Buyback skipped (${skipped} in simulation)`;
    const burn = events.find(({ eventName }) => eventName === "BuybackBurned")?.args;
    if (
      !burn || burn.token.toLowerCase() !== target.toLowerCase() ||
      burn.tokensBurned <= 0n || burn.quoteSpent <= 0n || burn.tokensBurned !== call.result
    ) {
      throw new Error("Buyback simulation did not confirm WETH spent and CURVE burned.");
    }
    const scaledSpend = burn.quoteSpent * MILLION_CURVE;
    const exceeds = (ceiling) => scaledSpend > ceiling * burn.tokensBurned;
    let ceiling = maxBuybackWethPerMillionCurve;
    if (buybackHistory) {
      let history;
      let unavailable;
      try {
        history = await buybackHistory.read(target);
        if (history.discountedMedian === undefined) {
          unavailable = `${history.samples}/${buybackHistory.days} completed trading days`;
        }
      } catch (error) {
        unavailable = error instanceof Error ? error.message : String(error);
      }
      if (unavailable) {
        if (buybackHistory.mode === "enforce") return `Buyback deferred (price history unavailable: ${unavailable})`;
        logger.info(`Buyback shadow for ${target}: ${unavailable}; fixed ceiling ${formatEther(ceiling)} WETH per 1M CURVE.`);
      } else {
        const dynamicCeiling = history.discountedMedian < ceiling ? history.discountedMedian : ceiling;
        const price = formatEther(scaledSpend / burn.tokensBurned);
        logger.info(
          `Buyback ${buybackHistory.mode} for ${target}: ${price} WETH per 1M CURVE; fixed ${formatEther(ceiling)} (${exceeds(ceiling) ? "defer" : "allow"}); dynamic ${formatEther(dynamicCeiling)} (${exceeds(dynamicCeiling) ? "defer" : "allow"}).`,
        );
        if (buybackHistory.mode === "enforce") ceiling = dynamicCeiling;
      }
    }
    if (exceeds(ceiling)) {
      return `Buyback deferred (simulated price exceeds ${formatEther(ceiling)} WETH per 1M CURVE)`;
    }
    return null;
  }

  async function convertMarket(key, token) {
    const receipt = await send(
      "convert",
      constants.buybackTreasury,
      buybackAbi,
      token,
      minConversionQuote,
    );
    if (!receipt) return;
    if (receipt.belowMinimum) {
      retry.coolDown(key, conversionCooldownMs);
      return;
    }
    const skipped = skipReason(treasuryEvents(receipt.logs));
    // A skipped conversion spends nothing, so retry after one hour.
    if (skipped)
      retry.backOff(
        key,
        token,
        `Buyback skipped (${skipped})`,
        SKIPPED_BUYBACK_RETRY_MS,
      );
    else retry.coolDown(key, conversionCooldownMs);
  }

  async function runCurveBuyback() {
    try {
      if (quoteKind === "usdc") {
        const quoteBudget = await publicClient.readContract({
          address: constants.buybackTreasury,
          abi: buybackAbi,
          functionName: "quoteBudget",
        });
        if (quoteBudget > 0n && retry.canAttempt(quoteConversionKey)) {
          const conversion = await send(
            "convertQuote",
            constants.buybackTreasury,
            buybackAbi,
            null,
            minConversionWeth,
          );
          if (conversion?.belowMinimum) {
            retry.coolDown(quoteConversionKey, conversionCooldownMs);
          } else if (conversion) {
            const skipped = skipReason(treasuryEvents(conversion.logs));
            if (skipped)
              retry.backOff(
                quoteConversionKey,
                "USDC.e",
                `Quote conversion skipped (${skipped})`,
                SKIPPED_BUYBACK_RETRY_MS,
              );
            else retry.coolDown(quoteConversionKey, conversionCooldownMs);
          }
        }
      }
      const [target, budget, last] = await Promise.all([
        publicClient.readContract({
          address: constants.buybackTreasury,
          abi: buybackAbi,
          functionName: "curveToken",
        }),
        publicClient.readContract({
          address: constants.buybackTreasury,
          abi: buybackAbi,
          functionName: quoteKind === "usdc" ? "wethBudget" : "quoteBudget",
        }),
        publicClient.readContract({
          address: constants.buybackTreasury,
          abi: buybackAbi,
          functionName: "lastBuyback",
        }),
      ]);
      const ownerCanTrigger =
        constants.buybackOwner?.toLowerCase() ===
        walletClient.account.address.toLowerCase();
      const ready =
        target !== zeroAddress &&
        budget > 0n &&
        (ownerCanTrigger ||
          BigInt(Math.floor(now() / 1_000)) >= last + constants.staleness);
      if (ready && retry.canAttempt(CURVE_BUYBACK_KEY)) {
        if (maxBuybackWethPerMillionCurve !== undefined) {
          const deferred = await checkBuybackPrice(target);
          if (deferred) {
            retry.backOff(CURVE_BUYBACK_KEY, target, deferred, SKIPPED_BUYBACK_RETRY_MS);
            return;
          }
        }
        const receipt = await send(
          "buyback",
          constants.buybackTreasury,
          buybackAbi,
          null,
          maxBuybackWethPerMillionCurve === undefined ? undefined : 1n,
        );
        if (receipt?.belowMinimum) {
          retry.coolDown(CURVE_BUYBACK_KEY, SKIPPED_BUYBACK_RETRY_MS);
          return;
        }
        if (receipt) {
          const events = treasuryEvents(receipt.logs);
          const skipped = skipReason(events);
          if (skipped)
            retry.backOff(
              CURVE_BUYBACK_KEY,
              target,
              `Buyback skipped (${skipped})`,
              SKIPPED_BUYBACK_RETRY_MS,
            );
          else {
            retry.clearBackOff(CURVE_BUYBACK_KEY);
            const burn = events.find(({ eventName }) => eventName === "BuybackBurned")?.args;
            if (burn) {
              logger.info(
                `Buyback confirmed: ${formatEther(burn.quoteSpent)} WETH spent, ${formatEther(burn.tokensBurned)} CURVE burned (${receipt.transactionHash}).`,
              );
            }
          }
        }
      }
    } catch (error) {
      captureKeeperException(error, "curve-buyback");
      logger.error(
        `CURVE buyback failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      retry.backOff(
        CURVE_BUYBACK_KEY,
        "CURVE",
        "Buyback failed",
        FAILURE_RETRY_MS,
      );
    }
  }

  return { convertMarket, runCurveBuyback };
}
