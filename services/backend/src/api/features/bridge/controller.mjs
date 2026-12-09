import { config } from "../../../platform/config.mjs";
import { readJson, send } from "../../transport/http.mjs";
import { clientAddress } from "../../transport/clientAddress.mjs";
import { createBridgeService } from "./socket.mjs";

const service = createBridgeService({
  chainId: config.chainId,
  mode: process.env.SOCKET_MODE?.trim() || "off",
  apiKey: process.env.SOCKET_API_KEY?.trim(),
  affiliateId: process.env.SOCKET_AFFILIATE_ID?.trim(),
  log: (context) =>
    console.info(
      JSON.stringify({ event: "bridge.socket.request", ...context }),
    ),
});

export async function handleBridge(request, response, url) {
  if (!url.pathname.startsWith("/v1/bridge/")) return false;
  const client = clientAddress(request, config.trustProxyClientIp);
  if (request.method === "GET" && url.pathname === "/v1/bridge/config")
    return send(request, response, 200, service.configuration());
  if (request.method === "POST" && url.pathname === "/v1/bridge/quote")
    return send(
      request,
      response,
      200,
      await service.quote(await readJson(request), client),
    );
  if (request.method === "GET" && url.pathname === "/v1/bridge/status")
    return send(
      request,
      response,
      200,
      await service.status(url.searchParams.get("quoteId"), client),
    );
  return send(request, response, 404, { error: "Bridge endpoint not found." });
}
