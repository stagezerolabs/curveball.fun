export type ProfileAuthView = "loading" | "restoring" | "login" | "ready";

export function selectProfileAuthView({
  ready,
  authenticated,
  hasAddress,
}: {
  ready: boolean;
  authenticated: boolean;
  hasAddress: boolean;
}): ProfileAuthView {
  if (!ready) return "loading";
  if (authenticated && !hasAddress) return "restoring";
  if (!authenticated || !hasAddress) return "login";
  return "ready";
}
