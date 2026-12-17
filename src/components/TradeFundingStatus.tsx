import { parseEther } from "viem";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";

export type BuyFundingState = Readonly<{
  canFund: boolean;
  needsWrap: boolean;
  shortfall: bigint;
}>;

export function getBuyFundingState(
  amount: string,
  wethBalance?: bigint,
  nativeBalance?: bigint,
): BuyFundingState | null {
  if (wethBalance === undefined || nativeBalance === undefined) return null;
  let required: bigint;
  try {
    required = parseEther(amount || "0");
  } catch {
    return null;
  }
  const shortfall = required > wethBalance ? required - wethBalance : 0n;
  return Object.freeze({
    canFund:
      shortfall === 0n || nativeBalance >= shortfall + NATIVE_GAS_RESERVE,
    needsWrap: shortfall > 0n,
    shortfall,
  });
}

export function TradeFundingStatus({
  amount: input,
  wethBalance,
  nativeBalance,
  onFund,
}: {
  amount: string;
  wethBalance?: bigint;
  nativeBalance?: bigint;
  onFund?: () => void;
}) {
  const funding = getBuyFundingState(input, wethBalance, nativeBalance);
  if (funding?.needsWrap && !funding.canFund) {
    return (
      <p className="trade-hint warn" role="alert">
        Not enough ETH to cover this buy and network fees.
        {onFund && (
          <> <button className="market-funding-inline" type="button" onClick={onFund}>Use funds on another network</button></>
        )}
      </p>
    );
  }
  return null;
}
