import { expect, spyOn, test } from "bun:test";
import { configureTestEnvironment } from "../helpers/environment.mjs";

configureTestEnvironment();
const { pool } = await import("../../src/platform/db.mjs");

test("reports a lost idle database connection without an uncaught exception", () => {
  const error = Object.assign(
    new Error("terminating connection due to administrator command"),
    { code: "57P01", client: { password: "test-secret" } },
  );
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(() => pool.emit("error", error)).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    const [message, reported] = log.mock.calls[0];
    expect(message).toBe("Database pool connection error");
    expect(reported).toBeInstanceOf(Error);
    expect(reported.message).toBe(error.message);
    expect(reported.stack).toBe(error.stack);
    expect(reported.code).toBe("57P01");
    expect(reported).not.toHaveProperty("client");
  } finally {
    log.mockRestore();
  }
});
