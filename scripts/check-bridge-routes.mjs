// Read-only: request routes without connecting a wallet or broadcasting.
import { createBridgeService } from "../services/backend/src/api/features/bridge/socket.mjs";

const bridge = createBridgeService({
  chainId: 4153,
  mode: process.env.SOCKET_MODE || "public",
  apiKey: process.env.SOCKET_API_KEY,
  affiliateId: process.env.SOCKET_AFFILIATE_ID,
});
const address = "0x000000000000000000000000000000000000dEaD";
let failed = false;
for (const sourceChainId of [8453, 42161]) {
  let sourceHasRoute = false;
  for (const amount of ["1000000000000000", "10000000000000000"]) {
    try {
      const { routes } = await bridge.quote(
        { sourceChainId, destinationChainId: 4153, address, amount, asset: "ETH" },
        "route-check",
      );
      console.log(
        JSON.stringify({
          sourceChainId,
          destinationChainId: 4153,
          amount,
          routes: routes.map(
            ({
              provider,
              outputAmount,
              minAmountOut,
              fee,
              estimatedSeconds,
            }) => ({
              provider,
              outputAmount,
              minAmountOut,
              fee,
              estimatedSeconds,
            }),
          ),
        }),
      );
      if (routes.length) sourceHasRoute = true;
    } catch (error) {
      failed = true;
      console.error(
        JSON.stringify({ sourceChainId, amount, error: error.message }),
      );
    }
  }
  if (!sourceHasRoute) failed = true;
}
if (failed) process.exitCode = 1;
