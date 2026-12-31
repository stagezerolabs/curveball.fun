import { randomBytes } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createPublicClient, encodeAbiParameters, encodeFunctionData, getAddress, http, keccak256, parseAbi,
  parseAbiParameters, zeroAddress, zeroHash,
} from "viem";
import existing from "../deployments/4153/curveball-usdc.json" with { type: "json" };
import legacy from "../deployments/4153/risex-pilot-deployment.json" with { type: "json" };
import { createMainnetPilot } from "../services/backend/src/strategy/custody/mainnetPilot.mjs";
import { createRisexClient } from "../services/backend/src/strategy/venue/risex/client.mjs";

const chainId = 4153;
const root = fileURLToPath(new URL("../", import.meta.url));
const chain = createPublicClient({
  transport: http(process.env.RISEX_TEAM_PILOT_READ_RPC?.trim() || "https://evm.stupidtech.net/v1/4153", { timeout: 15_000 }),
});
const venue = createRisexClient({ environment: "mainnet" });
const addressOption = { type: "string" };
const targetOptions = { launchpad: addressOption, operator: addressOption };
const options = {
  verify: { ...targetOptions, journal: { type: "string" } },
  market: { ...targetOptions, id: { type: "string" }, disable: { type: "boolean" } },
  creator: { ...targetOptions, creator: addressOption, "venue-account": addressOption, "invite-file": { type: "string" } },
  revoke: { ...targetOptions, creator: addressOption },
};
const launchpadAbi = parseAbi([
  "function owner() view returns (address)",
  "function guardian() view returns (address)",
  "function treasury() view returns (address)",
  "function quoteToken() view returns (address)",
  "function icarusFactory() view returns (address)",
  "function strategyVault() view returns (address)",
  "function escrow() view returns (address)",
  "function locker() view returns (address)",
  "function quoteLaunchFee() view returns (uint256)",
  "function MAX_PILOT_MARGIN() view returns (uint64)",
  "function MAX_PILOT_LEVERAGE() view returns (uint8)",
  "function isMarketAllowed(uint16) view returns (bool)",
  "function pilotCreators(address) view returns (address venueAccount, bytes32 inviteHash, address token)",
  "function setMarketAllowed(uint16 marketId, bool allowed)",
  "function approveCreator(address creator, address venueAccount, bytes32 inviteHash)",
  "function revokeCreator(address creator)",
]);
const vaultAbi = parseAbi([
  "function launchpad() view returns (address)",
  "function escrow() view returns (address)",
  "function factory() view returns (address)",
  "function quoteToken() view returns (address)",
  "function operator() view returns (address)",
]);
const childAbi = parseAbi([
  "function buybackTreasury() view returns (address)",
  "function originalBuybackTreasury() view returns (address)",
  "function launchpad() view returns (address)",
  "function escrow() view returns (address)",
]);
const timelockAbi = parseAbi([
  "function getMinDelay() view returns (uint256)",
  "function hashOperation(address,uint256,bytes,bytes32,bytes32) view returns (bytes32)",
  "function schedule(address,uint256,bytes,bytes32,bytes32,uint256)",
  "function execute(address,uint256,bytes,bytes32,bytes32)",
]);
const inviteAbi = parseAbiParameters("address, bytes32");
const contractNames = [
  "CurveStrategyTeamPilotVault", "CurveStrategyFeeEscrow", "CurveUsdcBuybackTreasury", "CurveLpLocker", "CurveUsdcStrategyTeamPilot",
];

function address(input, field) {
  if (typeof input === "string" && /^0x[0-9a-f]{40}$/i.test(input)) {
    const result = getAddress(input);
    if (result !== zeroAddress) return result;
  }
  throw new Error(`Provide a nonzero ${field} address.`);
}

async function verifyWiring(launchpad, operator, blockNumber) {
  const config = { address: launchpad, abi: launchpadAbi, blockNumber };
  const [owner, guardian, treasury, collateral, factory, vault, escrow, locker, fee, cap, maxLeverage] = await Promise.all(
    ["owner", "guardian", "treasury", "quoteToken", "icarusFactory", "strategyVault", "escrow", "locker", "quoteLaunchFee",
      "MAX_PILOT_MARGIN", "MAX_PILOT_LEVERAGE"].map(functionName => chain.readContract({ ...config, functionName })),
  );
  if (owner !== existing.owner || guardian !== existing.guardian || treasury !== existing.treasury ||
      collateral !== existing.quoteToken || factory !== existing.icarusFactory || fee !== 1_000_000n ||
      cap !== 100_000_000n || maxLeverage !== 5) throw new Error("Launchpad wiring or limits differ from the expected team pilot.");
  const [vaultLaunchpad, vaultEscrow, vaultFactory, vaultCollateral, vaultOperator] = await Promise.all(
    ["launchpad", "escrow", "factory", "quoteToken", "operator"].map(functionName =>
      chain.readContract({ address: vault, abi: vaultAbi, functionName, blockNumber })),
  );
  if (vaultLaunchpad !== launchpad || vaultEscrow !== escrow || vaultFactory !== factory || vaultCollateral !== collateral ||
      vaultOperator !== operator) throw new Error("The vault wiring or operator does not match.");
  return { chainId, launchpad, vault, owner, guardian, treasury, collateral, factory, operator, escrow, locker,
    maxLaunchFeeRaw: fee.toString(), maxPilotMarginRaw: cap.toString(), maxLeverage };
}

async function verifyDeployment(plan, journalPath, head) {
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  if (journal.chain !== chainId || journal.transactions?.length !== contractNames.length) {
    throw new Error("Supply the completed team pilot broadcast journal for chain 4153.");
  }
  const [vault, escrow, buyback, locker, launchpad] = journal.transactions.map(tx => address(tx.contractAddress, tx.contractName));
  if (launchpad !== plan.launchpad || vault !== plan.vault || escrow !== plan.escrow || locker !== plan.locker) {
    throw new Error("The broadcast journal differs from the verified contract addresses.");
  }
  const child = (address, functionName) => chain.readContract({ address, abi: childAbi, functionName, blockNumber: head });
  const [escrowBuyback, originalBuyback, lockerLaunchpad, lockerEscrow] = await Promise.all([
    child(escrow, "buybackTreasury"), child(buyback, "originalBuybackTreasury"), child(locker, "launchpad"), child(locker, "escrow"),
  ]);
  if (escrowBuyback !== buyback || originalBuyback !== existing.originalBuybackTreasury || lockerLaunchpad !== launchpad || lockerEscrow !== escrow) {
    throw new Error("The buyback treasury or locker points to a different deployment.");
  }
  const rows = await Promise.all(journal.transactions.map(async (tx, index) => {
    if (tx.transactionType !== "CREATE" || tx.contractName !== contractNames[index]) {
      throw new Error("Unexpected contract deployment sequence in the journal.");
    }
    const receipt = await chain.getTransactionReceipt({ hash: tx.hash });
    const expected = address(tx.contractAddress, tx.contractName);
    if (receipt.status !== "success" || address(receipt.contractAddress, "receipt contract") !== expected ||
        address(receipt.from, "receipt deployer") !== plan.guardian ||
        head < receipt.blockNumber + 2n) throw new Error(`Deployment receipt is invalid or too recent for ${tx.contractName}.`);
    const [block, code] = await Promise.all([
      chain.getBlock({ blockNumber: receipt.blockNumber }), chain.getCode({ address: expected, blockNumber: head }),
    ]);
    if (block.hash !== receipt.blockHash || !code || code === "0x") {
      throw new Error(`Canonical runtime code or receipt is missing for ${tx.contractName}.`);
    }
    return [tx.contractName, { address: expected, transactionHash: tx.hash, blockNumber: receipt.blockNumber.toString(),
      blockHash: receipt.blockHash, codeHash: keccak256(code) }];
  }));
  const contracts = Object.fromEntries(rows);
  return { ...plan, version: 2, buyback, verifiedBlock: head.toString(), indexFromBlock: contracts.CurveUsdcStrategyTeamPilot.blockNumber, contracts };
}

async function privateInvitePath(input) {
  if (!isAbsolute(input ?? "")) throw new Error("Provide a new absolute --invite-file outside the repository.");
  const path = resolve(await realpath(dirname(input)), basename(input));
  const fromRoot = relative(await realpath(root), path);
  if (!fromRoot.startsWith("../") && fromRoot !== "..") throw new Error("Save the creator invite outside the repository.");
  return path;
}

async function ownerCall(plan, functionName, args) {
  await chain.simulateContract({ account: plan.owner, address: plan.launchpad, abi: launchpadAbi, functionName, args });
  const data = encodeFunctionData({ abi: launchpadAbi, functionName, args });
  const salt = `0x${randomBytes(32).toString("hex")}`;
  const timelock = { address: plan.owner, abi: timelockAbi };
  const operationArgs = [plan.launchpad, 0n, data, zeroHash, salt];
  const [delay, operationId] = await Promise.all([
    chain.readContract({ ...timelock, functionName: "getMinDelay" }),
    chain.readContract({ ...timelock, functionName: "hashOperation", args: operationArgs }),
  ]);
  const scheduleArgs = [...operationArgs, delay];
  await chain.simulateContract({ ...timelock, account: plan.guardian, functionName: "schedule", args: scheduleArgs });
  const request = (functionName, args) => ({ to: plan.owner, value: "0", data: encodeFunctionData({ abi: timelockAbi, functionName, args }) });
  return {
    chainId, target: plan.launchpad, functionName, targetData: data, salt, operationId, minimumDelaySeconds: delay.toString(),
    signer: plan.guardian, schedule: request("schedule", scheduleArgs), execute: request("execute", operationArgs),
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") {
    console.log("Commands: verify, market, creator, revoke. All commands read RISE mainnet. See docs/operations/risex-team-pilot.md.");
    return;
  }
  if (!Object.hasOwn(options, command)) throw new Error("Use verify, market, creator, or revoke.");
  const { values } = parseArgs({ args, options: options[command] });
  const launchpad = address(values.launchpad, "launchpad");
  const operator = address(values.operator, "operator");
  if (launchpad === legacy.launchpad) throw new Error("Supply the replacement team pilot launchpad.");
  if (await chain.getChainId() !== chainId) throw new Error("RISE mainnet is required.");
  const head = await chain.getBlockNumber({ cacheTime: 0 });
  const plan = await verifyWiring(launchpad, operator, head);
  const print = value => console.log(JSON.stringify(value, null, 2));
  if (command === "verify") {
    const journal = values.journal ?? resolve(root, "contracts/broadcast/DeployStrategyTeamPilot.s.sol/4153/run-latest.json");
    return print(await verifyDeployment(plan, journal, head));
  }
  if (command === "market") {
    const marketId = Number(values.id);
    if (!/^\d{1,5}$/.test(values.id ?? "") || marketId < 1 || marketId >= 0x8000) throw new Error("Provide a RISEx market ID from 1 to 32767.");
    const allowed = !values.disable;
    if (allowed) {
      const [runtime, catalog] = await Promise.all([venue.runtimeConfiguration(), venue.markets()]);
      const market = catalog.markets.find(row => row.market_id === String(marketId));
      if (runtime.maintenance || address(runtime.collateral, "venue collateral") !== plan.collateral ||
          market?.active !== true || market.config?.unlocked !== true || market.reduce_only !== false || market.post_only !== false ||
          address(market.config.quote, "market quote") !== plan.collateral) throw new Error("Select an active, unlocked RISEx USDC.e market accepting new positions.");
    }
    const transaction = await ownerCall(plan, "setMarketAllowed", [marketId, allowed]);
    return print({ marketId, allowed, transaction });
  }
  const creator = address(values.creator, "creator");
  if (command === "revoke") return print({ creator, transaction: await ownerCall(plan, "revokeCreator", [creator]) });

  const account = address(values["venue-account"], "dedicated RISEx account");
  if ([creator, operator, legacy.venueAccount].includes(account)) {
    throw new Error("Use a separate RISEx wallet. The legacy pilot wallet stays reserved for its existing deployment.");
  }
  const path = await privateInvitePath(values["invite-file"]);
  const readiness = await createMainnetPilot({ chain, venue, existing }).checkAccount(account);
  if (!readiness.ready) throw new Error("The wallet must have RISEx approval, zero venue collateral, and no open positions or orders.");
  const invite = `0x${randomBytes(32).toString("hex")}`;
  const commitment = keccak256(encodeAbiParameters(inviteAbi, [creator, invite]));
  const transaction = await ownerCall(plan, "approveCreator", [creator, account, commitment]);
  await writeFile(path, `${invite}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
  print({ creator, venueAccount: account, venueUserId: readiness.userId, inviteFile: path, commitment, transaction });
}

main().catch(error => {
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
});
