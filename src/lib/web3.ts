import { createConfig, http } from "wagmi";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  injectedWallet,
  rainbowWallet,
  metaMaskWallet,
  coinbaseWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import {
  defineChain,
  getAddress,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import {
  RISE_MAINNET_CHAIN_ID,
  RISE_MAINNET_EXPLORER_URL,
  RISE_MAINNET_RPC_URL,
  defineCurveballDeployment,
} from "../sdk/curveballSdk";
import { createCurveballSdk } from "../sdk/sdk";
import { riseWallet } from "./riseWallet";
import { withMobileWalletLink } from "./mobileWallet";
import { base, arbitrum, mainnet } from "viem/chains";
import { pilotDeployment, teamPilotDeployment } from "../strategy/launch/pilotPlan";

const env = import.meta.env;
if (!env.VITE_LAUNCHPAD_ADDRESS)
  throw new Error("VITE_LAUNCHPAD_ADDRESS is required.");
if (!env.VITE_DEPLOYMENT_BLOCK)
  throw new Error("VITE_DEPLOYMENT_BLOCK is required.");

export const activeChainId = Number(env.VITE_CHAIN_ID || RISE_MAINNET_CHAIN_ID);
if (![RISE_MAINNET_CHAIN_ID, 31_337].includes(activeChainId)) {
  throw new Error(
    "VITE_CHAIN_ID must select RISE Mainnet or local Anvil.",
  );
}
const configuredRpc =
  typeof env.VITE_RPC_URL === "string" ? env.VITE_RPC_URL.trim() : "";
const rpcUrl =
  configuredRpc && env.VITE_CHAIN_ID
    ? configuredRpc
    : activeChainId === 31_337
      ? "http://127.0.0.1:8545"
      : RISE_MAINNET_RPC_URL;

export const activeExplorerUrl = RISE_MAINNET_EXPLORER_URL;
export const activeDeploymentBlock = BigInt(env.VITE_DEPLOYMENT_BLOCK);

export const activeChain = defineChain({
  id: activeChainId,
  name: activeChainId === 31_337 ? "Local Anvil" : "RISE Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
  blockExplorers: {
    default: { name: "RISE Explorer", url: activeExplorerUrl },
  },
  testnet: activeChainId === 31_337,
});

// Public RPCs drop log queries under load; viem retries with exponential backoff.
const transports =
  activeChainId === RISE_MAINNET_CHAIN_ID
    ? {
        [activeChain.id]: http(rpcUrl, { retryCount: 5, retryDelay: 500 }),
        [base.id]: http(),
        [arbitrum.id]: http(),
        [mainnet.id]: http(),
      }
    : {
        [activeChain.id]: http(rpcUrl, { retryCount: 5, retryDelay: 500 }),
      };
const projectId = String(env.VITE_WALLETCONNECT_PROJECT_ID || "").trim();
const riseWallets = activeChainId === 31_337 ? [] : [riseWallet];
const connectors = connectorsForWallets(
  [
    {
      groupName: "Connect a wallet",
      wallets: projectId
        ? [
            ...riseWallets,
            withMobileWalletLink(rainbowWallet),
            withMobileWalletLink(metaMaskWallet),
            withMobileWalletLink(coinbaseWallet),
            walletConnectWallet,
            injectedWallet,
          ]
        : [...riseWallets, injectedWallet],
    },
  ],
  { appName: "Curveball", projectId },
);
export const wagmiConfig = createConfig({
  connectors,
  chains:
    activeChainId === RISE_MAINNET_CHAIN_ID
      ? [activeChain, base, arbitrum, mainnet]
      : [activeChain],
  transports,
  ssr: true,
  multiInjectedProviderDiscovery: true,
});

const configuredLaunchpad = env.VITE_LAUNCHPAD_ADDRESS.trim();
export const launchpadAddress: Address | null = isAddress(configuredLaunchpad)
  ? getAddress(configuredLaunchpad)
  : null;
const configuredSwapAdapter =
  typeof env.VITE_ICARUS_SWAP_ADAPTER === "string"
    ? env.VITE_ICARUS_SWAP_ADAPTER.trim()
    : "";
const configuredSwapAdapterCodeHash =
  typeof env.VITE_ICARUS_SWAP_ADAPTER_CODE_HASH === "string"
    ? env.VITE_ICARUS_SWAP_ADAPTER_CODE_HASH.trim()
    : "";
const validSwapAdapterConfig =
  isAddress(configuredSwapAdapter) &&
  /^0x[0-9a-fA-F]{64}$/.test(configuredSwapAdapterCodeHash);
export const activeSwapAdapterAddress: Address | null = validSwapAdapterConfig
  ? getAddress(configuredSwapAdapter)
  : null;
export const activeSwapAdapterCodeHash: Hex | null = validSwapAdapterConfig
  ? (configuredSwapAdapterCodeHash.toLowerCase() as Hex)
  : null;
export const curveballSdk = launchpadAddress
  ? createCurveballSdk(
      wagmiConfig,
      defineCurveballDeployment({
        chainId: activeChainId,
        launchpad: launchpadAddress,
        ...(activeSwapAdapterAddress
          ? {
              swapAdapter: activeSwapAdapterAddress,
              swapAdapterCodeHash: activeSwapAdapterCodeHash!,
            }
          : {}),
        slippageBps: 300,
        deadlineSeconds: 300,
      }),
    )
  : null;

const configuredUsdcLaunchpad = String(env.VITE_USDC_LAUNCHPAD_ADDRESS || "").trim().toLowerCase();
const configuredUsdcAdapter = String(env.VITE_USDC_SWAP_ADAPTER || "").trim().toLowerCase();
const configuredUsdcAdapterHash = String(env.VITE_USDC_SWAP_ADAPTER_CODE_HASH || "").trim();
export const usdcLaunchpadAddress =
  isAddress(configuredUsdcLaunchpad) &&
  configuredUsdcLaunchpad.toLowerCase() !== launchpadAddress?.toLowerCase() &&
  isAddress(configuredUsdcAdapter) &&
  /^0x[0-9a-fA-F]{64}$/.test(configuredUsdcAdapterHash)
    ? getAddress(configuredUsdcLaunchpad)
    : null;
export const usdcSwapAdapterAddress = usdcLaunchpadAddress
  ? getAddress(configuredUsdcAdapter)
  : null;

export const usdcCurveballSdk = usdcLaunchpadAddress
  ? createCurveballSdk(wagmiConfig, defineCurveballDeployment({
      chainId: activeChainId,
      launchpad: usdcLaunchpadAddress,
      quoteKind: "usdc",
      swapAdapter: configuredUsdcAdapter,
      swapAdapterCodeHash: configuredUsdcAdapterHash,
    }))
  : null;

export const pilotLaunchpadAddress = pilotDeployment?.chainId === activeChainId ? getAddress(pilotDeployment.launchpad) : null;
export const teamPilotLaunchpadAddress = teamPilotDeployment?.chainId === activeChainId ? getAddress(teamPilotDeployment.launchpad) : null;

const strategySdk = (address: Address | null) => address
  ? createCurveballSdk(wagmiConfig, defineCurveballDeployment({
      chainId: activeChainId,
      launchpad: address,
      quoteKind: "usdc",
    }))
  : null;
export const pilotCurveballSdk = strategySdk(pilotLaunchpadAddress);
export const teamPilotCurveballSdk = strategySdk(teamPilotLaunchpadAddress);

export function requireCurveballSdk() {
  if (!curveballSdk) throw new Error("Curveball deployment is not configured.");
  return curveballSdk;
}
