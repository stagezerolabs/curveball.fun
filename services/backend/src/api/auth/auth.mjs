import { createPublicClient, http } from "viem";
import { config } from "../../platform/config.mjs";
import { createWalletAuthenticator } from "./walletAuth.mjs";
import { readJson, send } from "../transport/http.mjs";
import { clientAddress } from "../transport/clientAddress.mjs";

const client = createPublicClient({ transport: http(config.rpcUrl) });
const walletAuth = createWalletAuthenticator({
  chainId: config.chainId,
  verifyMessage: (args) => client.verifyMessage(args),
});
const requestAuthentication = new WeakMap();

export function requireOrigin(request) {
  const origin = request.headers.origin;
  if (!origin || !config.allowedOrigins.has(origin)) {
    throw Object.assign(new Error("Request origin is not allowed."), {
      status: 403,
    });
  }
}

export function authenticationFor(request) {
  let authentication = requestAuthentication.get(request);
  if (!authentication) {
    authentication = walletAuth.authenticate(request);
    requestAuthentication.set(request, authentication);
  }
  return authentication;
}

export async function viewerFor(request) {
  try {
    return (await authenticationFor(request))?.address || null;
  } catch {
    return null;
  }
}

export async function requireWallet(request, checkOrigin = true) {
  if (checkOrigin) requireOrigin(request);
  const authentication = await authenticationFor(request);
  if (!authentication)
    throw Object.assign(
      new Error("Connect and sign with your wallet to continue."),
      {
        status: 401,
      },
    );
  return authentication.address;
}

export async function requireModerator(request, checkOrigin = true) {
  const address = await requireWallet(request, checkOrigin);
  if (address !== config.adminAddress)
    throw Object.assign(new Error("Moderator access is required."), {
      status: 403,
    });
  return address;
}

export async function handleWalletAuth(request, response, url) {
  if (!url.pathname.startsWith("/v1/auth/")) return false;
  requireOrigin(request);
  const origin = request.headers.origin;
  walletAuth.limit(clientAddress(request, config.trustProxyClientIp));
  if (request.method === "POST" && url.pathname === "/v1/auth/nonce")
    return send(request, response, 200, walletAuth.challenge(origin));
  if (request.method === "POST" && url.pathname === "/v1/auth/verify")
    return send(
      request,
      response,
      200,
      await walletAuth.verify(origin, await readJson(request)),
    );
  if (request.method === "GET" && url.pathname === "/v1/auth/session") {
    const session = await walletAuth.authenticate(request);
    return send(
      request,
      response,
      session ? 200 : 401,
      session ?? { error: "Sign in required." },
    );
  }
  if (request.method === "POST" && url.pathname === "/v1/auth/logout") {
    walletAuth.logout(request);
    return send(request, response, 200, { ok: true });
  }
  return false;
}
