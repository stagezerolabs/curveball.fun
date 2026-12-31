import { describe, expect, test } from "bun:test";
import { actionAvailable, decimal, observationFresh, quoteAmount, type Strategy } from "./model";

const now = Date.parse("2026-12-20T12:00:00Z");
const strategy = { dataHealth: "fresh", custodyVerified: true, newRiskPaused: true, positionState: "flat", currentEpoch: null, latestObservation: { observedAt: new Date(now).toISOString() } } as Strategy;

describe("strategy position presentation", () => {
  test("formats raw quote values without floating point loss", () => {
    expect(quoteAmount("9007199254740993123456")).toBe("9,007,199,254,740,993.123456 USDC");
    expect(quoteAmount("1")).toBe("0.000001 USDC");
    expect(quoteAmount("-1000001")).toBe("-1.000001 USDC");
    expect(quoteAmount("0")).toBe("0 USDC");
    expect(quoteAmount("1e6")).toBe("Unavailable");
    expect(decimal(null)).toBe("Unavailable");
  });
  test("stale, future and absent observations cannot enable new risk", () => {
    expect(observationFresh(strategy, now)).toBe(true);
    expect(observationFresh(strategy, now + 30_001)).toBe(false);
    expect(observationFresh(strategy, now - 1)).toBe(false);
    expect(actionAvailable({ ...strategy, latestObservation: null }, "resume", now)).toBe(false);
    expect(actionAvailable({ ...strategy, custodyVerified: false }, "restart", now)).toBe(false);
    expect(actionAvailable(strategy, "restart", now)).toBe(true);
  });
  test("partial exposure can close during stale data or custody hold but cannot restart", () => {
    const residual = { ...strategy, positionState: "open", dataHealth: "stale", custodyVerified: false };
    expect(actionAvailable(residual, "close", now)).toBe(true);
    expect(actionAvailable(residual, "restart", now)).toBe(false);
    expect(actionAvailable({ ...strategy, currentEpoch: { sequence: 1 } }, "restart", now)).toBe(false);
  });
});
