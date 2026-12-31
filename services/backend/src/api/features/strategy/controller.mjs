import { pool, transaction } from "../../../platform/db.mjs";
import { readJson, send } from "../../transport/http.mjs";
import { requireModerator, requireOrigin, requireWallet } from "../../auth/auth.mjs";
import { limitSocialWrite } from "../../transport/rateLimit.mjs";
import { clientAddress } from "../../transport/clientAddress.mjs";
import { createStrategyService } from "../../../strategy/lifecycle/service.mjs";
import { createStrategyLifecycleController } from "./lifecycleController.mjs";
import { risexEnvironment } from "../../../strategy/environment.mjs";
import { strategyMonitoring } from "../../../strategy/monitoring.mjs";
import { createRisexMarketStore } from "./markets.mjs";
import { config } from "../../../platform/config.mjs";
import { createPilotVenueReader } from "./pilotVenue.mjs";
import { createPilotTeamCodeVerifier } from "./pilotTeamCodes.mjs";

const MAINNET = "mainnet";
const readPilotVenue = createPilotVenueReader();
const pilotTeamCodes = createPilotTeamCodeVerifier(process.env.RISEX_PILOT_TEAM_CODE_HASHES);
let catalog;
const handleLifecycle = createStrategyLifecycleController({
  service: createStrategyService({ pool }),
  requireWallet, readJson, send, limitWrite: limitSocialWrite,
});
function mainnetCatalog() {
  risexEnvironment(MAINNET);
  if (!catalog) catalog = createRisexMarketStore({ pool, transaction, environment: MAINNET });
  return catalog;
}
export async function handleStrategyMarkets(request, response, url) {
  if (await handleLifecycle(request, response, url)) return true;
  if (request.method === "POST" && url.pathname === "/v1/strategy/pilot/authorize-launch") {
    const wallet = await requireWallet(request);
    limitSocialWrite(request, "pilot-launch:" + wallet);
    if (wallet !== config.risexPilot?.creator) {
      return send(request, response, 403, { error: "Use the pilot’s designated creator wallet." });
    }
    const payload = await readJson(request);
    if (!pilotTeamCodes.accepts(payload?.code)) {
      return send(request, response, 403, { error: "This team invite no longer grants access." });
    }
    const invite = process.env.RISEX_PILOT_CREATOR_INVITE?.trim();
    if (!/^0x[a-f0-9]{64}$/i.test(invite ?? "")) {
      return send(request, response, 503, { error: "Live launch authorization is unavailable on this instance." });
    }
    return send(request, response, 200, { invite });
  }
  if (request.method === "POST" && url.pathname === "/v1/strategy/pilot/team-access") {
    if ((!config.risexPilot && !config.risexTeamPilot) || !pilotTeamCodes.enabled) {
      return send(request, response, 503, { error: "Team invite codes aren’t configured on this server. If you have a creator invite, you can enter it here to continue to launch." });
    }
    requireOrigin(request);
    limitSocialWrite(request, "pilot-team:" + clientAddress(request, config.trustProxyClientIp));
    const payload = await readJson(request);
    if (!pilotTeamCodes.accepts(payload?.code)) return send(request, response, 403, { error: "That team access code doesn’t match." });
    return send(request, response, 200, { allowed: true });
  }
  if (request.method !== "GET") return false;
  if (url.pathname === "/v1/strategy/pilot/venue") {
    const plan = config.risexPilot;
    if (!plan) return send(request, response, 404, { error: "No pilot is configured." });
    const wallet = await requireWallet(request, false);
    if (![config.adminAddress, plan.creator, plan.operator, plan.venueAccount].includes(wallet)) {
      return send(request, response, 403, { error: "Connect an authorized pilot wallet." });
    }
    try {
      return send(request, response, 200, await readPilotVenue(plan));
    } catch {
      return send(request, response, 503, { error: "RISEx could not provide a complete pilot account update." });
    }
  }
  if (url.pathname !== "/v1/strategy/markets" && url.pathname !== "/v1/admin/strategy/monitoring") return false;
  const requested = url.searchParams.get("environment");
  if (requested !== null && requested !== MAINNET) {
    return send(request, response, 400, { error: "RISEx strategies are mainnet-only." });
  }
  if (url.pathname === "/v1/admin/strategy/monitoring") {
    await requireModerator(request, false);
    return send(request, response, 200, await strategyMonitoring(pool, mainnetCatalog(), MAINNET));
  }
  const marketCatalog = mainnetCatalog();
  let result = await marketCatalog.read();
  if (result.stale && url.searchParams.get("refresh") === "1") {
    await marketCatalog.refresh();
    result = await marketCatalog.read();
  }
  return send(request, response, result.markets.length ? 200 : 503, result);
}
