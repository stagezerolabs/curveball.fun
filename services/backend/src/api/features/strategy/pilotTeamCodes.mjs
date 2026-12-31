import { createHash } from "node:crypto";

export function createPilotTeamCodeVerifier(configured) {
  const hashes = configured?.trim().split(",").map(hash => hash.trim()).filter(Boolean) ?? [];
  if (hashes.some(hash => !/^[0-9a-f]{64}$/.test(hash))) {
    throw new Error("RISEX_PILOT_TEAM_CODE_HASHES must contain comma-separated SHA-256 hashes.");
  }
  const allowed = new Set(hashes);
  return {
    enabled: allowed.size > 0,
    accepts(value) {
      if (typeof value !== "string" || value.length > 64) return false;
      const code = value.trim().toUpperCase();
      if (!/^CBP-[0-9A-F]{32}$/.test(code)) return false;
      return allowed.has(createHash("sha256").update(code).digest("hex"));
    },
  };
}
