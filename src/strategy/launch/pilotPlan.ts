import { encodeAbiParameters, isAddress, keccak256, parseAbi, parseAbiParameters, zeroAddress, type Address, type Hex } from "viem";

export type PilotMarket = { id: string; name: string; maxLeverage: number };

export const pilotLaunchMarket: PilotMarket = { id: "1", name: "BTC/USDC", maxLeverage: 1 };
export const teamPilotMaxLeverage = 5;

export const pilotAbi = parseAbi([
  "function pilotCreator() view returns (address)",
  "function pilotVenueAccount() view returns (address)",
  "function pilotInviteHash() view returns (bytes32)",
  "function pilotToken() view returns (address)",
  "function predictToken(address creator) view returns (address)",
  "function quoteToken() view returns (address)",
  "function strategyVault() view returns (address)",
  "function quoteLaunchFee() view returns (uint256)",
  "function MAX_PILOT_MARGIN() view returns (uint64)",
  "function paused() view returns (bool)",
  "function launchPilot((string name, string symbol, string uri) meta, address expectedToken, bool isShort, uint64 marginCap, uint256 maxLaunchFee, bytes32 inviteCode) returns (address token)",
]);

export const teamPilotAbi = parseAbi([
  "function pilotCreators(address creator) view returns (address venueAccount, bytes32 inviteHash, address token)",
  "function isMarketAllowed(uint16 marketId) view returns (bool)",
  "function marketApprovals(uint16[] marketIds) view returns (bool[])",
  "function MAX_PILOT_LEVERAGE() view returns (uint8)",
  "function launchPilot((string name, string symbol, string uri) meta, address expectedToken, uint16 marketId, bool isShort, uint8 leverage, uint64 marginCap, uint256 maxLaunchFee, bytes32 inviteCode) returns (address token)",
]);

export type TeamPilotDeployment = {
  chainId: 4153;
  launchpad: Address;
  collateral: Address;
  vault: Address;
  indexFromBlock: string;
  maxLaunchFeeRaw: string;
  maxPilotMarginRaw: string;
  mode: "team";
};

export type PilotDeployment = {
  chainId: 4153;
  launchpad: Address;
  creator: Address;
  collateral: Address;
  vault: Address;
  expectedToken: Address;
  venueAccount: Address;
  inviteHash: Hex;
  indexFromBlock: string;
  maxLaunchFeeRaw: string;
  maxPilotMarginRaw: string;
  mode?: "team";
};

export type PilotPlan = Omit<PilotDeployment, "maxPilotMarginRaw"> & {
  side: "long" | "short";
  marginCapRaw: string;
  metadata: { name: string; symbol: string };
};

const hashPattern = /^0x[0-9a-f]{64}$/i;
const inviteFields = parseAbiParameters("address, bytes32");

function isPilotDeployment(value: unknown): value is PilotDeployment {
  if (!value || typeof value !== "object") return false;
  const plan = value as Partial<PilotDeployment>;
  const addresses = [plan.launchpad, plan.creator, plan.collateral, plan.vault, plan.expectedToken, plan.venueAccount];
  return plan.chainId === 4153 &&
    addresses.every(address => typeof address === "string" && isAddress(address, { strict: false }) && address !== zeroAddress) &&
    typeof plan.inviteHash === "string" && hashPattern.test(plan.inviteHash) && !/^0x0{64}$/i.test(plan.inviteHash) &&
    typeof plan.indexFromBlock === "string" && /^[1-9]\d{0,15}$/.test(plan.indexFromBlock) &&
    typeof plan.maxPilotMarginRaw === "string" && /^[1-9]\d{0,8}$/.test(plan.maxPilotMarginRaw) && BigInt(plan.maxPilotMarginRaw) <= 100_000_000n &&
    typeof plan.maxLaunchFeeRaw === "string" && /^(0|[1-9]\d{0,17})$/.test(plan.maxLaunchFeeRaw);
}

let configuredPlan: unknown;
try {
  configuredPlan = JSON.parse(import.meta.env.VITE_RISEX_PILOT_DEPLOYMENT ?? "null");
} catch {
  configuredPlan = null;
}
export const pilotDeployment = isPilotDeployment(configuredPlan) ? configuredPlan : null;

let configuredTeam: Partial<TeamPilotDeployment> & { maxLeverage?: number } | null = null;
try {
  configuredTeam = JSON.parse(import.meta.env.VITE_RISEX_TEAM_PILOT_DEPLOYMENT ?? "null");
} catch { /* The replacement pilot needs a verified deployment record. */ }
export const teamPilotDeployment = configuredTeam?.chainId === 4153 &&
  [configuredTeam.launchpad, configuredTeam.vault, configuredTeam.collateral].every(value => value && value !== zeroAddress && isAddress(value, { strict: false })) &&
  /^[1-9]\d{0,15}$/.test(configuredTeam.indexFromBlock ?? "") &&
  /^(0|[1-9]\d{0,17})$/.test(configuredTeam.maxLaunchFeeRaw ?? "") &&
  configuredTeam.maxPilotMarginRaw === "100000000" && configuredTeam.maxLeverage === teamPilotMaxLeverage
  ? { ...configuredTeam, mode: "team" } as TeamPilotDeployment
  : null;

export function isCreatorInvite(code: string): code is Hex {
  return hashPattern.test(code);
}

export function validPilotInvite(code: string, creator: Address, inviteHash: Hex): code is Hex {
  return isCreatorInvite(code) && keccak256(encodeAbiParameters(inviteFields, [creator, code])) === inviteHash.toLowerCase();
}
