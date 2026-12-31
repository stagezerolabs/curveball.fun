type Route = {
  id: string;
  path: string;
  title: string;
  search?: string;
};

type ResolvedRoute = Pick<Route, "id" | "title"> & {
  params: Record<string, string>;
  redirectTo?: string;
};

const pilotLaunchRoute = {
  id: "pilotTeamPreview",
  path: "/launch",
  title: "Backed by Perp — Curveball",
  search: "?type=strategy",
};

const routes: Route[] = [
  {
    id: "landing",
    path: "/",
    title: "Curveball | Token Launchpad on RISE Chain",
  },
  { id: "markets", path: "/markets", title: "Markets — Curveball" },
  { id: "social", path: "/social", title: "Pulse — Curveball" },
  { id: "bridge", path: "/bridge", title: "Bridge to RISE — Curveball" },
  { id: "stats", path: "/stats", title: "Protocol stats — Curveball" },
  { id: "docs", path: "/docs", title: "Docs — Curveball" },
  { id: "docsPage", path: "/docs/:slug", title: "Docs — Curveball" },
  { id: "market", path: "/markets/:address", title: "Market — Curveball" },
  pilotLaunchRoute,
  { id: "launch", path: "/launch", title: "Launch — Curveball" },
  { id: "dashboard", path: "/dashboard", title: "Dashboard — Curveball" },
  {
    id: "trader",
    path: "/profile/:address",
    title: "Trader profile — Curveball",
  },
  { id: "strategyMonitoring", path: "/admin/strategy", title: "Strategy monitoring — Curveball" },
  { id: "pilotManagement", path: "/admin/strategy/pilot", title: "Backed by Perp controls — Curveball" },
  { id: "admin", path: "/admin", title: "Admin — Curveball" },
  { id: "notFound", path: "*", title: "Page not found — Curveball" },
];

function matchPath(
  pattern: string,
  pathname: string,
): Record<string, string> | null {
  if (pattern === "*") return {};
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = pathname.split("/").filter(Boolean);
  if (patternParts.length !== pathParts.length) return null;

  const params: Record<string, string> = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const patternPart = patternParts[index];
    if (patternPart.startsWith(":")) {
      try {
        params[patternPart.slice(1)] = decodeURIComponent(pathParts[index]);
      } catch {
        return null;
      }
    } else if (patternPart !== pathParts[index]) {
      return null;
    }
  }
  return params;
}

export function resolveRoute(pathname: string, search = ""): ResolvedRoute {
  const normalized =
    pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  if (normalized === "/launch/perp") {
    return { id: pilotLaunchRoute.id, params: {}, title: pilotLaunchRoute.title, redirectTo: routeHref(pilotLaunchRoute.id) };
  }
  const query = new URLSearchParams(search);
  for (const route of routes) {
    if (route.path === "*") continue;
    const params = matchPath(route.path, normalized);
    if (!params) continue;
    if (route.search && !Array.from(new URLSearchParams(route.search)).every(([key, value]) => query.get(key) === value)) continue;
    return { id: route.id, params, title: route.title };
  }
  const fallback = routes.find((route) => route.path === "*");
  if (!fallback) throw Error("Missing fallback route");
  return { id: fallback.id, params: {}, title: fallback.title };
}

const marketTapeRoutes = new Set(["landing", "markets", "social", "stats"]);

/** The market tape is a discovery banner, shown only on browsing pages. */
export function showsMarketTape(routeId: string) {
  return marketTapeRoutes.has(routeId);
}

export function routeHref(id: string, params: Record<string, string> = {}) {
  const route = routes.find((item) => item.id === id);
  if (!route || route.path === "*") throw Error(`Unknown route: ${id}`);
  const pathname = route.path.replace(/:([^/]+)/g, (_, key) => {
    if (params[key] === undefined) throw Error(`Missing route param: ${key}`);
    return encodeURIComponent(params[key]);
  });
  return pathname + (route.search ?? "");
}
