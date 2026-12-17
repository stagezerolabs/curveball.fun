import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import fixture from "../../services/backend/tests/api/bridge/fixtures/ethereum-usdc-quote.json";
import { normalizeQuote } from "../../services/backend/src/api/features/bridge/socket.mjs";
import { isBridgeRoute } from "../bridge/model";
import { BridgeRouteSelect } from "./BridgeRouteSelect";

test("bridge route review shows USDC decimals and the destination symbol", () => {
  const payload = structuredClone(fixture);
  payload.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
  const route: unknown = normalizeQuote(payload, {
    sourceChainId: 1,
    destinationChainId: 4153,
    address: payload.result.userAddress,
    amount: payload.result.input.amount,
    asset: "USDC",
  }).routes[0];
  if (!isBridgeRoute(route)) throw new Error("Invalid route fixture");
  const toRise = { ...route, outputAmount: "123456789" };
  const render = (selected: typeof route) => renderToStaticMarkup(
    <BridgeRouteSelect route={selected} routes={[selected]} disabled={false} onChange={() => {}} />,
  );
  expect(render(toRise)).toContain("123.456789 USDC.e");
  expect(render({ ...toRise, sourceChainId: 4153, destinationChainId: 1 })).toContain("123.456789 USDC");
  expect(render({ ...toRise, asset: "ETH", outputAsset: "ETH", outputAmount: "10000000000000000" })).toContain("0.01 ETH");
  expect(render({ ...toRise, asset: "USDC", outputAsset: "ETH", outputAmount: "10000000000000000" })).toContain("0.01 ETH");
});
