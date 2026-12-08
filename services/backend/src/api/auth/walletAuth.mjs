import { randomBytes } from "node:crypto";
import { isAddress, isHex } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";

export const ACTIVE_WALLET_HEADER = "x-curveball-wallet-address";
const CHALLENGE_TTL = 5 * 60_000;
const SESSION_TTL = 24 * 60 * 60_000;
const MAX_ENTRIES = 10_000;
const fail = (message, status = 401) =>
  Object.assign(new Error(message), { status });

export function createWalletAuthenticator({
  chainId,
  verifyMessage,
  now = Date.now,
}) {
  const challenges = new Map();
  const sessions = new Map();
  const attempts = new Map();
  function prune(map) {
    for (const [key, value] of map)
      if (value.expiresAt <= now()) map.delete(key);
    if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value);
  }
  function tokenFor(request) {
    const header = request.headers.authorization;
    return typeof header === "string"
      ? header.match(/^Bearer\s+(\S+)$/i)?.[1]
      : undefined;
  }
  return {
    limit(ip) {
      prune(attempts);
      const bucket = attempts.get(ip) ?? {
        count: 0,
        expiresAt: now() + 60_000,
      };
      if (++bucket.count > 60)
        throw fail("Too many sign-in attempts. Try again shortly.", 429);
      attempts.set(ip, bucket);
    },
    challenge(origin) {
      prune(challenges);
      const nonce = randomBytes(24).toString("hex");
      challenges.set(nonce, { origin, expiresAt: now() + CHALLENGE_TTL });
      return { nonce };
    },
    async verify(origin, body) {
      if (
        typeof body?.message !== "string" ||
        typeof body?.signature !== "string" ||
        body.message.length > 4096 ||
        !isHex(body.signature)
      )
        throw fail("Invalid sign-in message.", 400);
      const message = parseSiweMessage(body.message);
      const challenge = challenges.get(message.nonce);
      challenges.delete(message.nonce);
      const time = new Date(now());
      if (
        !challenge ||
        challenge.expiresAt <= now() ||
        challenge.origin !== origin ||
        message.uri !== origin ||
        message.chainId !== chainId ||
        message.version !== "1" ||
        !message.address ||
        !isAddress(message.address) ||
        !message.issuedAt ||
        message.issuedAt.getTime() > now() + 30_000 ||
        message.issuedAt.getTime() < now() - CHALLENGE_TTL ||
        !validateSiweMessage({
          message,
          domain: new URL(origin).host,
          nonce: message.nonce,
          time,
        })
      ) {
        throw fail(
          "Sign-in challenge is invalid or expired. Connect your wallet again.",
        );
      }
      let valid = false;
      try {
        valid = await verifyMessage({
          address: message.address,
          message: body.message,
          signature: body.signature,
        });
      } catch {
        /* Invalid signatures cannot establish a session. */
      }
      if (!valid) throw fail("Wallet signature could not be verified.");
      prune(sessions);
      const token = randomBytes(32).toString("hex");
      const session = {
        address: message.address.toLowerCase(),
        expiresAt: now() + SESSION_TTL,
      };
      sessions.set(token, session);
      return { token, ...session };
    },
    async authenticate(request) {
      const token = tokenFor(request);
      if (!token) return null;
      const session = sessions.get(token);
      if (!session || session.expiresAt <= now()) {
        sessions.delete(token);
        throw fail("Your wallet session expired. Sign in again.");
      }
      const address = request.headers[ACTIVE_WALLET_HEADER];
      if (
        typeof address !== "string" ||
        address.toLowerCase() !== session.address
      )
        throw fail("The session does not belong to the active wallet.", 403);
      return session;
    },
    logout(request) {
      sessions.delete(tokenFor(request));
    },
  };
}
