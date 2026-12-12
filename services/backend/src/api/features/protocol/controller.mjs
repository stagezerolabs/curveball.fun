import { send } from "../../transport/http.mjs";
import { protocolStats, protocolAnalytics, protocolBuybacks } from "./service.mjs";

export async function handleProtocol(request, response, url, viewer) {
  if (request.method === "GET" && url.pathname === "/v1/protocol/analytics")
    return send(request, response, 200, await protocolAnalytics());
  if (request.method === "GET" && url.pathname === "/v1/protocol/stats")
    return send(request, response, 200, await protocolStats());
  if (request.method === "GET" && url.pathname === "/v1/protocol/buybacks")
    return send(request, response, 200, await protocolBuybacks(url));

  return false;
}
