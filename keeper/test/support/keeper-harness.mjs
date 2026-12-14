import {
  ContractFunctionRevertedError,
  encodeAbiParameters,
  encodeEventTopics,
  parseAbi,
  zeroAddress,
} from "viem";
import { createGraduationKeeper } from "../../main.mjs";
import { buybackAbi } from "../../abi.mjs";

export const token = "0x0000000000000000000000000000000000000001";
const launchpad = "0x0000000000000000000000000000000000000004";
const escrow = "0x0000000000000000000000000000000000000006";
const buybackTreasury = "0x0000000000000000000000000000000000000007";
export const DAY = 86_400n;
export const TIMEOUT = 7n * DAY;
export const NOW = 1_000n * DAY;
const SUPPLY = 1_000_000n * 10n ** 18n;
const CURVE_SUPPLY = 800_000n * 10n ** 18n;
export const idleBuyback = { balance: 0n, last: 0n };

const escrowEvents = parseAbi([
  "event SwapSkipped(address indexed token,uint8 reason)",
]);

/** A launchpad and escrow on one market; `market` and `buyback` are mutable so writes can change them. */
export function harness({
  market,
  buyback = { ...idleBuyback },
  graduationReverts = false,
  graduationError,
  buybackSkips = false,
  quoteBudget = 0n,
  curveTarget = zeroAddress,
  conversionQuote = 2_500_000_000_000_000n,
  quoteKind = "weth",
  wethBudget = 0n,
  maxBuybackWethPerMillionCurve,
  buybackHistory,
  simulateBuyback,
}) {
  const writes = [];
  const marketStruct = () => ({
    creator: token,
    feeBps: 75,
    creatorShareBps: 5_000,
    buybackShareBps: 2_500,
    taxBps: 0,
    state: ["none", "trading", "ready", "graduated", "aborted"].indexOf(
      market.state,
    ),
    virtualToken: market.soldOut ? SUPPLY - CURVE_SUPPLY : SUPPLY,
    virtualQuote: 1n,
    initialVirtualQuote: 1n,
    realQuote: 0n,
    readyAt: Number(market.readyAt ?? 0n),
    pool: zeroAddress,
  });
  const reads = {
    escrow,
    buybackTreasury,
    curveToken: curveTarget,
    quoteBudget,
    wethBudget,
    quoteToken: quoteKind === "usdc"
      ? "0xe436820ba0C69702c1d3E601d421c0eF38262739"
      : "0x4200000000000000000000000000000000000006",
    GRADUATION_TIMEOUT: TIMEOUT,
    SUPPLY,
    CURVE_SUPPLY,
    STALENESS: DAY,
    owner: "0x0000000000000000000000000000000000000008",
    market: marketStruct,
    tokenBudget: () => buyback.balance,
    lastBuyback: () => buyback.last,
  };
  const publicClient = {
    getBlockNumber: async () => 12n,
    getContractEvents: async () => [{ args: { token } }],
    readContract: async ({ functionName }) => {
      const value = reads[functionName];
      if (value === undefined)
        throw new Error(`Unexpected read ${functionName}`);
      return typeof value === "function" ? value() : value;
    },
    getTransactionCount: async () => 0,
    async simulateBlocks() {
      const burn = simulateBuyback();
      return [{ calls: [{
        status: "success",
        result: burn?.tokensBurned ?? 0n,
        logs: burn ? [{
          address: buybackTreasury,
          topics: encodeEventTopics({ abi: buybackAbi, eventName: "BuybackBurned", args: { token } }),
          data: encodeAbiParameters(
            [{ type: "uint256" }, { type: "uint256" }],
            [burn.quoteSpent, burn.tokensBurned],
          ),
        }] : [],
      }] }];
    },
    simulateContract: async ({ functionName }) => {
      if (functionName === "graduate" && graduationError) throw graduationError;
      if (functionName === "graduate" && graduationReverts)
        throw new ContractFunctionRevertedError({
          abi: parseAbi(["function graduate(address token)"]),
          functionName: "graduate",
          message: "graduate reverts",
        });
      if (functionName === "buyback") {
        return { request: { functionName }, result: simulateBuyback?.()?.tokensBurned ?? 1n };
      }
      return { request: { functionName }, result: ["convert", "convertQuote"].includes(functionName) ? conversionQuote : undefined };
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs:
        writes.at(-1) === "convert" && buybackSkips
          ? [
              {
                address: buybackTreasury,
                topics: encodeEventTopics({
                  abi: escrowEvents,
                  eventName: "SwapSkipped",
                  args: { token },
                }),
                data: encodeAbiParameters([{ type: "uint8" }], [3]),
              },
            ]
          : [],
    }),
  };
  const walletClient = {
    account: { address: "0x0000000000000000000000000000000000000005" },
    writeContract: async ({ functionName }) => {
      writes.push(functionName);
      if (functionName === "graduate") market.state = "graduated";
      if (functionName === "abortGraduation") market.state = "aborted";
      if (functionName === "convert" && !buybackSkips) buyback.balance = 0n;
      if (functionName === "convertQuote" && !buybackSkips) {
        reads.quoteBudget = 0n;
        reads.wethBudget += conversionQuote;
      }
      if (functionName === "buyback" && !buybackSkips) buyback.last = NOW;
      return "0x01";
    },
  };
  const logs = [];
  const historyLogs = [];
  let clock = Number(NOW) * 1_000;
  const keeper = createGraduationKeeper({
    publicClient,
    walletClient,
    launchpad,
    deploymentBlock: 10n,
    quoteKind,
    maxBuybackWethPerMillionCurve,
    buybackHistory,
    minConversionQuote: quoteKind === "usdc" ? 1_000_000n : undefined,
    now: () => clock,
    logger: {
      info: (message) => historyLogs.push(message),
      warn: (message) => logs.push(message),
      error: (message) => logs.push(message),
    },
  });
  return {
    keeper,
    writes,
    logs,
    historyLogs,
    advance: (ms) => {
      clock += ms;
    },
  };
}
