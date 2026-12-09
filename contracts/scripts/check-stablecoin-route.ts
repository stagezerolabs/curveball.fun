import { createPublicClient, getAddress, http, isHex, keccak256 } from "viem";
import route from "../../deployments/4153/stablecoin-route.json";
import deployment from "../../deployments/4153/curveball-oracle-v3.json";
import { stablecoinRouterAbi } from "../../src/sdk/stablecoinBuy";
import {
  curveLaunchpadAbi,
  erc20Abi,
  icarusFactoryAbi,
} from "../../src/sdk/contracts";

// Read-only research endpoint. This does not change the app's configured RPC.
const client = createPublicClient({
  transport: http("https://evm.stupidtech.net/v1/4153"),
});
if ((await client.getChainId()) !== route.chainId)
  throw new Error("Wrong RPC chain.");
const blockNumber = await client.getBlockNumber();
const router = getAddress(route.router);
const factory = getAddress(route.factory);
const weth = getAddress(route.weth);
const asset = getAddress(route.asset);
const launchpad = getAddress(deployment.launchpad);
const [
  code,
  routerFactory,
  routerWeth,
  quoteToken,
  launchpadFactory,
  pool,
  paused,
  decimals,
  symbol,
  amounts,
] = await Promise.all([
  client.getCode({ address: router, blockNumber }),
  client.readContract({
    address: router,
    abi: stablecoinRouterAbi,
    functionName: "defaultFactory",
    blockNumber,
  }),
  client.readContract({
    address: router,
    abi: stablecoinRouterAbi,
    functionName: "weth",
    blockNumber,
  }),
  client.readContract({
    address: launchpad,
    abi: curveLaunchpadAbi,
    functionName: "quoteToken",
    blockNumber,
  }),
  client.readContract({
    address: launchpad,
    abi: curveLaunchpadAbi,
    functionName: "icarusFactory",
    blockNumber,
  }),
  client.readContract({
    address: factory,
    abi: icarusFactoryAbi,
    functionName: "getPool",
    args: [asset, weth, false],
    blockNumber,
  }),
  client.readContract({
    address: factory,
    abi: icarusFactoryAbi,
    functionName: "isPaused",
    blockNumber,
  }),
  client.readContract({
    address: asset,
    abi: erc20Abi,
    functionName: "decimals",
    blockNumber,
  }),
  client.readContract({
    address: asset,
    abi: erc20Abi,
    functionName: "symbol",
    blockNumber,
  }),
  client.readContract({
    address: router,
    abi: stablecoinRouterAbi,
    functionName: "getAmountsOut",
    args: [
      10n ** BigInt(route.decimals),
      [{ from: asset, to: weth, stable: false, factory }],
    ],
    blockNumber,
  }),
]);
if (
  !code ||
  !isHex(route.routerCodeHash) ||
  keccak256(code) !== route.routerCodeHash
)
  throw new Error("Router bytecode changed.");
if (
  getAddress(routerFactory) !== factory ||
  getAddress(launchpadFactory) !== factory ||
  getAddress(routerWeth) !== weth ||
  getAddress(quoteToken) !== weth
)
  throw new Error("Route does not match the launchpad.");
if (
  getAddress(pool) !== getAddress(route.pool) ||
  decimals !== route.decimals ||
  symbol !== route.symbol ||
  paused ||
  amounts.length !== 2 ||
  amounts[1] <= 0n
)
  throw new Error("Pool or stablecoin verification failed.");
console.log(
  JSON.stringify(
    {
      chainId: route.chainId,
      block: blockNumber.toString(),
      asset,
      symbol,
      decimals,
      router,
      pool,
      routerCodeHash: keccak256(code),
      oneStablecoinIn: amounts[0].toString(),
      wethOut: amounts[1].toString(),
      status: "verified",
    },
    null,
    2,
  ),
);
