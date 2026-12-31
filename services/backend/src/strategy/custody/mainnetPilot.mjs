import { encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, parseEventLogs, zeroAddress } from "viem";
import { address, raw } from "../lifecycle/domain.mjs";
import { accountRegistryAbi, authorizationAbi, collateralAbi } from "../venue/risex/mainnet.mjs";

const CHAIN_ID = 4153;
const TEAM_MAX_MARGIN = 100_000_000n;
const TEAM_MAX_LEVERAGE = 5;
const POLICY_ABI = parseAbiParameters("uint256, uint256, address, address, (address venueAccount, uint16 marketId, bool isShort, uint16 creatorAllocationBps, uint16 maxLeverageBps, uint64 collateralCap, uint64 notionalCap)");
const launchpadAbi = parseAbi([
  "function owner() view returns (address)",
  "function treasury() view returns (address)",
  "function quoteToken() view returns (address)",
  "function icarusFactory() view returns (address)",
  "function escrow() view returns (address)",
  "function strategyVault() view returns (address)",
  "function pilotCreator() view returns (address)",
  "function pilotVenueAccount() view returns (address)",
  "function pilotInviteHash() view returns (bytes32)",
  "function MAX_PILOT_MARGIN() view returns (uint64)",
  "function pilotToken() view returns (address)",
  "function predictToken(address creator) view returns (address)",
  "function quoteLaunchFee() view returns (uint256)",
  "function feePolicy(address token) view returns (address creator, uint16 creatorShareBps, uint16 buybackShareBps)",
  "event LaunchCreated(address indexed token, address indexed creator, string name, string symbol, string uri, uint16 feeBps, uint16 creatorShareBps, uint16 buybackShareBps, uint16 taxBps)",
]);
const teamPilotAbi = parseAbi([
  "function pilotCreators(address creator) view returns (address venueAccount, bytes32 inviteHash, address token)",
  "function MAX_PILOT_LEVERAGE() view returns (uint8)",
  "event PilotLaunched(address indexed creator, address indexed token, address indexed venueAccount, uint16 marketId, bool isShort, uint8 leverage, uint64 marginCap)",
]);
const vaultAbi = parseAbi([
  "function launchpad() view returns (address)",
  "function quoteToken() view returns (address)",
  "function factory() view returns (address)",
  "function escrow() view returns (address)",
  "function operator() view returns (address)",
  "function accountMarket(address account) view returns (address)",
  "function policyHash(address token) view returns (bytes32)",
  "function policies(address token) view returns (address venueAccount, uint16 marketId, bool isShort, uint16 creatorAllocationBps, uint16 maxLeverageBps, uint64 collateralCap, uint64 notionalCap)",
  "event PolicyLocked(address indexed token, address indexed creator, address indexed venueAccount, bytes32 hash)",
]);
const marketAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function isPaused() view returns (bool)",
  "function getPool(address tokenA, address tokenB, bool stable) view returns (address)",
  "function totalSupply() view returns (uint256)",
  "function quoteToken() view returns (address)",
]);

const sameAddress = (actual, expected) => address(actual) === address(expected);

export function createMainnetPilot({ chain, venue, existing, confirmations = 2n }) {
  const read = (address, abi, functionName, args = [], blockNumber) => chain.readContract({ address, abi, functionName, args, blockNumber });

  async function check() {
    const [chainId, runtime, catalog] = await Promise.all([chain.getChainId(), venue.runtimeConfiguration(), venue.markets()]);
    if (chainId !== CHAIN_ID || runtime.domain.chainId !== CHAIN_ID || runtime.maintenance) throw new Error("RISE mainnet and an active RISEx venue are required.");
    const market = catalog.markets.find(row => row.market_id === "1");
    if (!sameAddress(runtime.collateral, existing.quoteToken) || market?.config?.name !== "BTC/USDC" ||
        !sameAddress(market.config.quote, existing.quoteToken) || market.active !== true || market.config.unlocked !== true ||
        market.reduce_only !== false || market.post_only !== false) throw new Error("RISEx BTC/USDC or collateral is unavailable.");
    const [decimals, paused, weth] = await Promise.all([
      read(existing.quoteToken, marketAbi, "decimals"),
      read(existing.icarusFactory, marketAbi, "isPaused"),
      read(existing.originalBuybackTreasury, marketAbi, "quoteToken"),
    ]);
    const pool = address(await read(existing.icarusFactory, marketAbi, "getPool", [existing.quoteToken, weth, false]));
    if (decimals !== 6 || paused || await read(pool, marketAbi, "totalSupply") === 0n) throw new Error("The Curveball USDC.e/Icarus deployment is unavailable.");
    return { chainId, collateral: runtime.collateral, pool, btcMarket: { marketId: "1", minimumSize: market.config.min_order_size, stepSize: market.config.step_size, priceTick: market.config.step_price } };
  }

  async function checkAccount(input) {
    const account = address(input);
    const [chainId, runtime, blockNumber] = await Promise.all([
      chain.getChainId(), venue.runtimeConfiguration(), chain.getBlockNumber({ cacheTime: 0 }),
    ]);
    if (chainId !== CHAIN_ID || runtime.domain.chainId !== CHAIN_ID || !sameAddress(runtime.collateral, existing.quoteToken)) {
      throw new Error("RISE mainnet and the configured USDC.e collateral are required.");
    }
    const { contracts, collateral } = runtime;
    const registry = address(await read(contracts.authorization, authorizationAbi, "getAccountRegistry", [], blockNumber));
    const [userId, venueBalance, positions, orders, ...allowlists] = await Promise.all([
      read(registry, accountRegistryAbi, "getUserId", [account], blockNumber),
      read(contracts.collateralManager, collateralAbi, "getTokenBalance", [account, collateral], blockNumber),
      venue.positions(account),
      venue.openOrders(account),
      ...[contracts.authorization, contracts.collateralManager, contracts.perpsManager, contracts.ordersManager]
        .map(contract => read(contract, authorizationAbi, "isAllowed", [account], blockNumber)),
    ]);
    const reverse = userId ? await read(registry, accountRegistryAbi, "getAddress", [userId], blockNumber) : zeroAddress;
    const allowed = Boolean(userId) && sameAddress(reverse, account) && allowlists.every(value => value === true);
    const positionCount = positions.data.positions.length;
    const orderCount = orders.data.orders.length;
    const moreRows = positions.data.has_next_page === true || orders.data.has_next_page === true;
    return {
      account, chainId, blockNumber: blockNumber.toString(), userId, allowed, positionCount, orderCount,
      venueBalanceRaw: venueBalance.toString(),
      ready: allowed && !runtime.maintenance && !positionCount && !orderCount && !moreRows && venueBalance === 0n,
    };
  }

  async function deployment({ launchpad, creator, operator, venueAccount, approvedVaults, inviteHash }, { team = false, blockNumber } = {}) {
    if (await chain.getChainId() !== CHAIN_ID) throw new Error("RISE mainnet is required.");
    const launchpadWiring = ["strategyVault", "owner", "quoteToken", "icarusFactory", "escrow", "treasury"];
    const legacyBinding = team ? [] : ["pilotCreator", "pilotInviteHash", "pilotVenueAccount"];
    const [vault, owner, quote, factory, escrow, treasury, pilotCreator, commitment, boundAccount] = await Promise.all(
      [...launchpadWiring, ...legacyBinding].map(name => read(launchpad, launchpadAbi, name, [], blockNumber)),
    );
    const approved = approvedVaults.some(candidate => sameAddress(vault, candidate));
    const bindingMatches = team || (commitment && commitment === inviteHash?.toLowerCase() &&
      sameAddress(boundAccount, venueAccount) && sameAddress(pilotCreator, creator));
    if (!approved || !bindingMatches || !sameAddress(owner, existing.owner) ||
        !sameAddress(quote, existing.quoteToken) || !sameAddress(factory, existing.icarusFactory) || !sameAddress(treasury, existing.treasury)) {
      throw new Error("Pilot launchpad does not match the approved deployment.");
    }
    const [vaultLaunchpad, vaultQuote, vaultFactory, vaultEscrow, vaultOperator] = await Promise.all(
      ["launchpad", "quoteToken", "factory", "escrow", "operator"].map(name => read(vault, vaultAbi, name, [], blockNumber)),
    );
    if (!sameAddress(vaultLaunchpad, launchpad) || !sameAddress(vaultQuote, quote) || !sameAddress(vaultFactory, factory) ||
        !sameAddress(vaultEscrow, escrow) || !sameAddress(vaultOperator, operator)) throw new Error("Pilot vault wiring or operator differs from the approved deployment.");
    return address(vault);
  }

  async function prepareLaunch(config, { name, symbol, uri, side, marginRaw }) {
    const marginCap = raw(marginRaw);
    if (!name || !symbol || !uri || Buffer.byteLength(uri) > 2048 || !["long", "short"].includes(side) || marginCap <= 0n || marginCap >= 2n ** 64n) {
      throw new Error("Provide valid token metadata, side, and a positive micro-USDC.e cap.");
    }
    const { chainId, collateral, btcMarket } = await check();
    const vault = await deployment(config);
    const { launchpad, creator, venueAccount } = config;
    const readiness = await checkAccount(venueAccount);
    if (!readiness.ready) throw new Error("The dedicated RISEx wallet must be approved, flat, and empty before starting the pilot.");
    const indexFromBlock = await chain.getBlockNumber({ cacheTime: 0 });
    const [previousToken, predictedToken, launchFee, maxMargin] = await Promise.all([
      read(launchpad, launchpadAbi, "pilotToken", [], indexFromBlock),
      read(launchpad, launchpadAbi, "predictToken", [creator], indexFromBlock),
      read(launchpad, launchpadAbi, "quoteLaunchFee", [], indexFromBlock),
      read(launchpad, launchpadAbi, "MAX_PILOT_MARGIN", [], indexFromBlock),
    ]);
    if (previousToken !== zeroAddress) throw new Error("This pilot has already launched.");
    if (marginCap > maxMargin) throw new Error("The requested cap exceeds the deployment's pilot maximum.");
    const expectedToken = address(predictedToken);
    return {
      chainId, creator, operator: config.operator, vault, launchpad, collateral, expectedToken, venueAccount, btcMarket, side,
      inviteHash: config.inviteHash.toLowerCase(),
      indexFromBlock: indexFromBlock.toString(),
      metadata: { name, symbol, uri },
      marginCapRaw: marginCap.toString(),
      maxLaunchFeeRaw: launchFee.toString(),
    };
  }

  async function registration(config, transactionHash) {
    return verifyRegistration(config, transactionHash, false);
  }

  async function registerTeam(config, transactionHash) {
    return verifyRegistration(config, transactionHash, true);
  }

  async function verifyRegistration(config, transactionHash, team) {
    if (typeof transactionHash !== "string" || !/^0x[0-9a-f]{64}$/i.test(transactionHash)) throw new Error("Provide a valid launch transaction hash.");
    const { launchpad } = config;
    const legacyVault = team ? null : await deployment(config);
    const [receipt, head] = await Promise.all([chain.getTransactionReceipt({ hash: transactionHash }), chain.getBlockNumber({ cacheTime: 0 })]);
    if (receipt.transactionHash?.toLowerCase() !== transactionHash.toLowerCase() || receipt.status !== "success" || head < receipt.blockNumber + confirmations) {
      throw new Error("A confirmed pilot launch receipt is required.");
    }
    const blockNumber = receipt.blockNumber;
    const vault = legacyVault ?? await deployment(config, { team: true, blockNumber });
    const launchpadLogs = receipt.logs.filter(log => sameAddress(log.address, launchpad));
    const launches = parseEventLogs({ abi: launchpadAbi, eventName: "LaunchCreated", logs: launchpadLogs });
    const locks = parseEventLogs({ abi: vaultAbi, eventName: "PolicyLocked", logs: receipt.logs.filter(log => sameAddress(log.address, vault)) });
    if (launches.length !== 1 || locks.length !== 1) throw new Error("Expected exactly one launch and policy event.");
    const [launch] = launches;
    const [lock] = locks;
    const creator = team ? address(launch.args.creator) : config.creator;
    const token = address(launch.args.token);
    const account = address(lock.args.venueAccount);
    if (!sameAddress(lock.args.token, token) || !sameAddress(lock.args.creator, creator) || !sameAddress(launch.args.creator, creator)) throw new Error("Launch and policy evidence disagree.");
    if (!team && !sameAddress(account, config.venueAccount)) throw new Error("Launch receipt uses a different RISEx wallet.");
    const [creatorBinding, [confirmedCreator], boundToken, policyHash, policyFields, maxMargin, maxLeverage] = await Promise.all([
      team ? read(launchpad, teamPilotAbi, "pilotCreators", [creator], blockNumber) : read(launchpad, launchpadAbi, "pilotToken", [], blockNumber),
      read(launchpad, launchpadAbi, "feePolicy", [token], blockNumber),
      read(vault, vaultAbi, "accountMarket", [account], blockNumber),
      read(vault, vaultAbi, "policyHash", [token], blockNumber),
      read(vault, vaultAbi, "policies", [token], blockNumber),
      read(launchpad, launchpadAbi, "MAX_PILOT_MARGIN", [], blockNumber),
      team ? read(launchpad, teamPilotAbi, "MAX_PILOT_LEVERAGE", [], blockNumber) : 1,
    ]);
    const [venueAccount, marketId, isShort, creatorAllocationBps, maxLeverageBps, collateralCap, notionalCap] = policyFields;
    const policy = { venueAccount, marketId, isShort, creatorAllocationBps, maxLeverageBps, collateralCap, notionalCap };
    const computedHash = keccak256(encodeAbiParameters(POLICY_ABI, [1n, BigInt(CHAIN_ID), launchpad, token, policy]));
    const block = await chain.getBlock({ blockNumber, includeTransactions: false });
    const validPolicy = team
      ? validTeamPolicy({ launchpadLogs, creatorBinding, creator, token, account, operator: config.operator, policy, taxBps: launch.args.taxBps, maxMargin, maxLeverage })
      : sameAddress(creatorBinding, token) && marketId === 1 && maxLeverageBps === 10_000 && collateralCap === notionalCap;
    if (receipt.blockHash !== block.hash || !validPolicy || !sameAddress(confirmedCreator, creator) ||
        !sameAddress(boundToken, token) || !sameAddress(venueAccount, account) || policyHash !== computedHash || lock.args.hash !== computedHash ||
        creatorAllocationBps !== 0 || collateralCap <= 0n || collateralCap > maxMargin) {
      throw new Error("Canonical pilot policy validation failed.");
    }
    return { environment: "mainnet", chainId: CHAIN_ID, launchpad, token, creator, account, marketId: String(marketId), side: isShort ? "short" : "long", policyHash,
      ...(team ? { maxLeverageBps } : {}),
      collateralCapRaw: collateralCap.toString(), notionalCapRaw: notionalCap.toString(),
      evidence: { transactionHash: receipt.transactionHash, blockHash: receipt.blockHash, blockNumber: Number(blockNumber), logIndex: lock.logIndex },
    };
  }

  return Object.freeze({ check, checkAccount, prepareLaunch, registration, registerTeam });
}

function validTeamPolicy({ launchpadLogs, creatorBinding, creator, token, account, operator, policy, taxBps, maxMargin, maxLeverage }) {
  const receipts = parseEventLogs({ abi: teamPilotAbi, eventName: "PilotLaunched", logs: launchpadLogs });
  if (receipts.length !== 1 || !Array.isArray(creatorBinding) || taxBps !== 0 || maxMargin !== TEAM_MAX_MARGIN || maxLeverage !== TEAM_MAX_LEVERAGE) return false;
  const { creator: launchedCreator, token: launchedToken, venueAccount, marketId, isShort, leverage, marginCap } = receipts[0].args;
  const [boundAccount, inviteHash, boundToken] = creatorBinding;
  // The successful launch event attests to the allowlist at execution. A later transaction may remove the market in this same block.
  return sameAddress(launchedCreator, creator) && sameAddress(launchedToken, token) && sameAddress(venueAccount, account) &&
    boundAccount?.toLowerCase() === account && boundToken?.toLowerCase() === token && !sameAddress(creator, account) && !sameAddress(operator, account) &&
    /^0x[0-9a-f]{64}$/i.test(inviteHash) && !/^0x0{64}$/i.test(inviteHash) &&
    marketId === policy.marketId && marketId >= 1 && marketId < 0x8000 && isShort === policy.isShort &&
    leverage >= 1 && leverage <= TEAM_MAX_LEVERAGE && leverage * 10_000 === policy.maxLeverageBps &&
    marginCap === policy.collateralCap && marginCap * BigInt(leverage) === policy.notionalCap;
}
