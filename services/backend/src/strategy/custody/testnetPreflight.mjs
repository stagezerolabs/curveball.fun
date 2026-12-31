import { createPublicClient, http, parseAbi } from "viem";
import { address, createRisexTestnetClient } from "../venue/risex/client.mjs";
import { accountRegistryAbi, authorizationAbi } from "../venue/risex/mainnet.mjs";

const chainId = 11155931;
const rpcUrl = "https://evm.stupidtech.net/v1/11155931";
const collateralAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
]);
const registryAbi = [...accountRegistryAbi, ...parseAbi(["error AccountNotRegistered(address account)"])];

export async function preflightRisexTestnet(walletAddresses, {
  venue = createRisexTestnetClient(),
  chain = createPublicClient({ transport: http(rpcUrl, { timeout: 10_000, retryCount: 0 }) }),
} = {}) {
  const wallets = walletAddresses.map((wallet) => address(wallet, "wallet"));
  if (wallets.length !== 2 || new Set(wallets).size !== 2) throw new Error("Supply two distinct testnet wallet addresses.");
  const [runtime, catalog, rpcChainId] = await Promise.all([
    venue.runtimeConfiguration(),
    venue.markets(),
    chain.getChainId(),
  ]);
  if (runtime.domain.chainId !== chainId || rpcChainId !== chainId) throw new Error("Expected RISE testnet on both RISEx and the RPC.");
  const block = await chain.getBlock({ blockTag: "latest" });
  const blockNumber = block.number;
  const read = (contract, abi, functionName, args = []) => chain.readContract({ address: contract, abi, functionName, args, blockNumber });
  const contracts = { ...runtime.contracts, router: runtime.router, collateral: runtime.collateral };
  const [registry, decimals] = await Promise.all([
    read(contracts.authorization, authorizationAbi, "getAccountRegistry"),
    read(contracts.collateral, collateralAbi, "decimals"),
  ]);
  contracts.accountRegistry = address(registry, "account registry");
  for (const [name, contract] of Object.entries(contracts)) {
    const code = await chain.getBytecode({ address: contract, blockNumber });
    if (!code || code === "0x") throw new Error(`Missing testnet bytecode for ${name}.`);
  }

  const accounts = [];
  for (const wallet of wallets) {
    const [gasWei, collateralRaw, userId] = await Promise.all([
      chain.getBalance({ address: wallet, blockNumber }),
      read(contracts.collateral, collateralAbi, "balanceOf", [wallet]),
      read(contracts.accountRegistry, registryAbi, "getUserId", [wallet]).catch((error) => {
        if (error.walk?.((cause) => cause.data?.errorName === "AccountNotRegistered")) return 0;
        throw error;
      }),
    ]);
    if (userId !== 0) {
      const registered = await read(contracts.accountRegistry, registryAbi, "getAddress", [userId]);
      if (address(registered) !== wallet) throw new Error("RISEx account registry returned a mismatched wallet.");
    }
    accounts.push({ wallet, gasWei: gasWei.toString(), walletCollateralRaw: collateralRaw.toString(), venueUserId: userId || null });
  }

  const market = catalog.markets.find((row) => row.config?.name === "BTC/USDC");
  if (!market) throw new Error("BTC/USDC is missing from the RISEx testnet catalog.");
  if (address(market.config.quote) !== contracts.collateral) throw new Error("BTC/USDC collateral differs from the RISEx testnet configuration.");
  return {
    environment: "testnet",
    chainId,
    blockNumber: blockNumber.toString(),
    blockHash: block.hash,
    observedAt: runtime.receivedAt,
    venueMaintenance: runtime.maintenance,
    contracts,
    collateralDecimals: decimals,
    market: {
      id: market.market_id,
      symbol: market.config.name,
      active: market.active,
      unlocked: market.config?.unlocked,
      postOnly: market.post_only,
      reduceOnly: market.reduce_only,
      minimumSize: market.config?.min_order_size,
      sizeStep: market.config?.step_size,
      priceTick: market.config?.step_price,
    },
    accounts,
  };
}
