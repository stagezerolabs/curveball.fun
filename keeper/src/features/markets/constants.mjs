import { launchpadAbi, escrowAbi, buybackAbi } from "../../../abi.mjs";

const USDC_E = "0xe436820ba0c69702c1d3e601d421c0ef38262739";
const WETH = "0x4200000000000000000000000000000000000006";

export async function readKeeperConstants({ publicClient, launchpad, quoteKind = "weth" }) {
  const [escrow, timeout, supply, curveSupply, quoteToken] = await Promise.all([
    publicClient.readContract({
      address: launchpad,
      abi: launchpadAbi,
      functionName: "escrow",
    }),
    publicClient.readContract({
      address: launchpad,
      abi: launchpadAbi,
      functionName: "GRADUATION_TIMEOUT",
    }),
    publicClient.readContract({
      address: launchpad,
      abi: launchpadAbi,
      functionName: "SUPPLY",
    }),
    publicClient.readContract({
      address: launchpad,
      abi: launchpadAbi,
      functionName: "CURVE_SUPPLY",
    }),
    publicClient.readContract({
      address: launchpad,
      abi: launchpadAbi,
      functionName: "quoteToken",
    }),
  ]);
  const expectedQuote = quoteKind === "usdc" ? USDC_E : WETH;
  if (quoteToken.toLowerCase() !== expectedQuote)
    throw new Error("Keeper launchpad quote asset does not match its configuration.");
  const buybackTreasury = await publicClient.readContract({
    address: escrow,
    abi: escrowAbi,
    functionName: "buybackTreasury",
  });
  const [staleness, buybackOwner] = await Promise.all([
    publicClient.readContract({
      address: buybackTreasury,
      abi: buybackAbi,
      functionName: "STALENESS",
    }),
    publicClient.readContract({
      address: buybackTreasury,
      abi: buybackAbi,
      functionName: "owner",
    }),
  ]);
  return {
    buybackTreasury,
    timeout,
    terminalVirtualToken: supply - curveSupply,
    staleness,
    buybackOwner,
    quoteToken,
  };
}
