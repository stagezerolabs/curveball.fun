import { encodeAbiParameters, getAddress } from "viem";
import { buildStablecoinBuyCalls } from "../../src/sdk/stablecoinBuy";

const [
  asset,
  weth,
  factory,
  router,
  launchpad,
  account,
  token,
  minimumTokens,
  deadline,
] = process.argv.slice(2);
const calls = buildStablecoinBuyCalls(
  {
    chainId: 31337,
    asset: getAddress(asset),
    weth: getAddress(weth),
    factory: getAddress(factory),
    router: getAddress(router),
    symbol: "USDC",
    decimals: 6,
    routerCodeHash: `0x${"00".repeat(32)}`,
  },
  {
    chainId: 31337,
    paymentAsset: getAddress(asset),
    launchpad: getAddress(launchpad),
    account: getAddress(account),
    token: getAddress(token),
    amountIn: 100_000_000n,
    quotedWeth: 1_000_000_000_000_000n,
    wethBudget: 995_000_000_000_000n,
    quotedTokens: BigInt(minimumTokens),
    quotedWethSpent: 995_000_000_000_000n,
    quotedWethRemainder: 5_000_000_000_000n,
    minimumTokens: BigInt(minimumTokens),
    deadline: BigInt(deadline),
  },
);
process.stdout.write(
  encodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "to", type: "address" },
          { name: "data", type: "bytes" },
        ],
      },
    ],
    [calls],
  ),
);
