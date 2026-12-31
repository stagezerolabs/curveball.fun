import { getAddress, isAddress } from "viem";
import { existsSync, readFileSync } from "node:fs";
import { rulesForProfile } from "../analytics/leaderboardRules.mjs";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function positiveInteger(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer.`);
  return value;
}

function protocolAccounts(value) {
  if (!value?.trim()) return [];
  return value.split(",").map((entry) => {
    const [rawRole, rawAddress] = entry.includes("=")
      ? entry.split("=", 2)
      : ["system", entry];
    const role = rawRole.trim().toLowerCase();
    const address = rawAddress?.trim();
    if (!role || !address || !isAddress(address))
      throw new Error(
        "SOCIAL_PROTOCOL_ACCOUNTS must contain role=address pairs.",
      );
    return { role, address: getAddress(address).toLowerCase() };
  });
}

function metadataConfiguration() {
  const gateway =
    process.env.SOCIAL_IPFS_GATEWAY?.trim() ||
    "https://gateway.pinata.cloud/ipfs/";
  let parsed;
  try {
    parsed = new URL(gateway);
  } catch {
    throw new Error("SOCIAL_IPFS_GATEWAY must be a valid HTTPS URL.");
  }
  if (parsed.protocol !== "https:")
    throw new Error("SOCIAL_IPFS_GATEWAY must use HTTPS.");
  const hosts = new Set(
    (process.env.SOCIAL_METADATA_HOSTS || parsed.hostname)
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
  hosts.add(parsed.hostname.toLowerCase());
  return { gateway: gateway.endsWith("/") ? gateway : `${gateway}/`, hosts };
}

const launchpad = process.env.SOCIAL_LAUNCHPAD_ADDRESS?.trim();
if (!launchpad) throw new Error("SOCIAL_LAUNCHPAD_ADDRESS is required.");
if (!isAddress(launchpad))
  throw new Error("SOCIAL_LAUNCHPAD_ADDRESS is invalid.");
const usdcLaunchpad = process.env.SOCIAL_USDC_LAUNCHPAD_ADDRESS?.trim();
const usdcDeploymentBlock = process.env.SOCIAL_USDC_DEPLOYMENT_BLOCK?.trim();
if (Boolean(usdcLaunchpad) !== Boolean(usdcDeploymentBlock))
  throw new Error("Set both SOCIAL_USDC_LAUNCHPAD_ADDRESS and SOCIAL_USDC_DEPLOYMENT_BLOCK.");
if (usdcLaunchpad && (!isAddress(usdcLaunchpad) || getAddress(usdcLaunchpad) === getAddress(launchpad)))
  throw new Error("SOCIAL_USDC_LAUNCHPAD_ADDRESS is invalid.");
if (usdcDeploymentBlock && (!/^\d+$/.test(usdcDeploymentBlock) || BigInt(usdcDeploymentBlock) < 0n))
  throw new Error("SOCIAL_USDC_DEPLOYMENT_BLOCK is invalid.");
const deploymentBlock = BigInt(required("SOCIAL_DEPLOYMENT_BLOCK"));
const deployments = [
  { address: getAddress(launchpad), deploymentBlock, kind: "weth", quoteToken: "0x4200000000000000000000000000000000000006", quoteSymbol: "WETH", quoteDecimals: 18 },
  ...(usdcLaunchpad ? [{ address: getAddress(usdcLaunchpad), deploymentBlock: BigInt(usdcDeploymentBlock), kind: "usdc", quoteToken: "0xe436820ba0C69702c1d3E601d421c0eF38262739", quoteSymbol: "USDC.e", quoteDecimals: 6 }] : []),
];
const socialChainId = positiveInteger("SOCIAL_CHAIN_ID", 4153);
const pilotRecord = new URL("../../../../deployments/4153/risex-pilot-deployment.json", import.meta.url);
let risexPilot = null;
if (socialChainId === 4153 && existsSync(pilotRecord)) {
  const pilot = JSON.parse(readFileSync(pilotRecord, "utf8"));
  const quoteToken = "0xe436820ba0C69702c1d3E601d421c0eF38262739";
  if (pilot.chainId !== socialChainId || typeof pilot.launchpad !== "string" || !isAddress(pilot.launchpad) ||
      deployments.some(deployment => deployment.address === getAddress(pilot.launchpad)) ||
      pilot.collateral?.toLowerCase() !== quoteToken.toLowerCase() ||
      typeof pilot.deploymentBlock !== "string" || !/^[1-9]\d{0,15}$/.test(pilot.deploymentBlock)) {
    throw new Error("Invalid RISEx pilot deployment record.");
  }
  deployments.push({
    address: getAddress(pilot.launchpad), deploymentBlock: BigInt(pilot.deploymentBlock), kind: "usdc",
    quoteToken, quoteSymbol: "USDC.e", quoteDecimals: 6,
  });
  risexPilot = {
    creator: getAddress(pilot.creator).toLowerCase(),
    venueAccount: getAddress(pilot.venueAccount).toLowerCase(),
    collateral: getAddress(pilot.collateral).toLowerCase(),
    operator: pilot.operator ? getAddress(pilot.operator).toLowerCase() : null,
  };
}
const teamPilotRecord = new URL("../../../../deployments/4153/risex-team-pilot-deployment.json", import.meta.url);
const risexTeamPilot = socialChainId === 4153 && existsSync(teamPilotRecord);
if (risexTeamPilot) {
  const team = JSON.parse(readFileSync(teamPilotRecord, "utf8"));
  const quoteToken = "0xe436820ba0C69702c1d3E601d421c0eF38262739";
  if (team.chainId !== socialChainId || !isAddress(team.launchpad ?? "") ||
      deployments.some(deployment => deployment.address === getAddress(team.launchpad)) ||
      team.collateral?.toLowerCase() !== quoteToken.toLowerCase() ||
      typeof team.indexFromBlock !== "string" || !/^[1-9]\d{0,15}$/.test(team.indexFromBlock)) {
    throw new Error("Invalid RISEx team pilot deployment record.");
  }
  deployments.push({
    address: getAddress(team.launchpad), deploymentBlock: BigInt(team.indexFromBlock), kind: "usdc",
    quoteToken, quoteSymbol: "USDC.e", quoteDecimals: 6,
  });
}
const admin = required("SOCIAL_ADMIN_ADDRESS");
if (!isAddress(admin)) throw new Error("SOCIAL_ADMIN_ADDRESS is invalid.");
const metadata = metadataConfiguration();

// Production defaults are RISE mainnet (4153, https://rpc.risechain.com). Override only for a
// local Anvil chain.
export const config = Object.freeze({
  databaseUrl: required("SOCIAL_DATABASE_URL"),
  directDatabaseUrl:
    process.env.SOCIAL_DIRECT_DATABASE_URL?.trim() ||
    process.env.SOCIAL_DATABASE_URL?.trim(),
  rpcUrl: process.env.SOCIAL_RPC_URL?.trim() || "https://rpc.risechain.com",
  chainId: socialChainId,
  chainName: process.env.SOCIAL_CHAIN_NAME?.trim() || "RISE Mainnet",
  nativeSymbol: process.env.SOCIAL_NATIVE_SYMBOL?.trim() || "ETH",
  launchpadAddress: getAddress(launchpad),
  adminAddress: getAddress(admin).toLowerCase(),
  protocolAccounts: protocolAccounts(process.env.SOCIAL_PROTOCOL_ACCOUNTS),
  deploymentBlock,
  deployments,
  risexPilot,
  risexTeamPilot,
  port: positiveInteger("SOCIAL_PORT", 8787),
  publicOrigin:
    process.env.SOCIAL_PUBLIC_ORIGIN?.trim() || "http://localhost:8787",
  allowedOrigins: new Set(
    (process.env.SOCIAL_ALLOWED_ORIGINS || "http://localhost:5173")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ),
  trustProxyClientIp: process.env.SOCIAL_TRUST_PROXY_CLIENT_IP === "1",
  confirmations: BigInt(positiveInteger("SOCIAL_CONFIRMATIONS", 2)),
  pollIntervalMs: positiveInteger("SOCIAL_POLL_INTERVAL_MS", 3_000),
  logRange: BigInt(positiveInteger("SOCIAL_LOG_RANGE", 2_000)),
  metadataRefreshMs: positiveInteger("SOCIAL_METADATA_REFRESH_MS", 300_000),
  ipfsGateway: metadata.gateway,
  metadataHosts: metadata.hosts,
  // "strict" (default) or "preview": the leaderboard rule set to publish and serve.
  leaderboardRules: rulesForProfile(process.env.LEADERBOARD_RULES_PROFILE),
});
