import { useEffect, useState } from "react";
import { resolveRoute, routeHref } from "./routeTree";

function readLocation() {
  return window.location.pathname + window.location.search;
}

export function useRouter() {
  const [location, setLocation] = useState(readLocation);

  useEffect(() => {
    const sync = () => setLocation(readLocation());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const { pathname, search } = new URL(window.location.origin + location);
  const route = resolveRoute(pathname, search);

  useEffect(() => {
    if (!route.redirectTo || readLocation() !== location) return;
    window.history.replaceState(window.history.state, "", route.redirectTo);
    setLocation(route.redirectTo);
  }, [location, route.redirectTo]);

  useEffect(() => {
    document.title = route.title;
  }, [route.title]);

  function navigate(id, params) {
    const next = routeHref(id, params);
    if (next === readLocation()) return;
    window.history.pushState({}, "", next);
    setLocation(next);
    window.scrollTo({ top: 0 });
  }

  return { navigate, route };
}
