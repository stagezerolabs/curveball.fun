import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { isAddress, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

export const VENUE_ACCOUNT_DOMAIN = "curveball-strategy-venue-v1:";
const SESSION_DOMAIN = "curveball-strategy-session-v1:";
const fields = ["account", "target", "hash", "nonceAnchor", "nonceBitmap", "deadline"];
const types = ["address", "address", "bytes32", "uint48", "uint8", "uint32"];

function address(value) {
  if (typeof value !== "string" || !isAddress(value, { strict: false }) || value.toLowerCase() === zeroAddress) throw new Error("Invalid custody address.");
  return value.toLowerCase();
}
const SUPPORTED_CHAIN_ID = 4153;
function identity(chainId, token) {
  if (chainId !== SUPPORTED_CHAIN_ID) throw new Error("Unsupported custody chain; strategies are mainnet-only.");
  return { chainId, token: address(token) };
}
function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

// Worker/CLI only. Never import this module from the web app or the application API.
export function createVenueKeyring({ masterSecret }) {
  if (typeof masterSecret !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(masterSecret)) throw new Error("Worker master secret must be 32 bytes encoded as 0x-prefixed hex.");
  const master = Buffer.from(masterSecret.slice(2), "hex");
  const hmac = message => createHmac("sha256", master).update(message, "utf8").digest();
  function owner(input) {
    const { chainId, token } = identity(input.chainId, input.token);
    const key = hmac(`${VENUE_ACCOUNT_DOMAIN}${chainId}:${token}`);
    try {
      return privateKeyToAccount(`0x${key.toString("hex")}`);
    } catch {
      throw new Error("Derived account is invalid; do not change the derivation domain.");
    } finally { key.fill(0); }
  }
  function context(input, signerAddress) {
    const { chainId, token } = identity(input.chainId, input.token);
    const account = owner(input).address.toLowerCase();
    return Buffer.from(JSON.stringify([1, chainId, token, account, signerAddress]));
  }
  function sessionEncryptionKey(input) {
    return hmac(`${SESSION_DOMAIN}${identity(input.chainId, input.token).token}`);
  }
  return Object.freeze({
    account(input) { return owner(input).address.toLowerCase(); },
    assertAccount(input) {
      if (address(input.account) !== owner(input).address.toLowerCase()) throw new Error("Strategy venue account does not match the worker derivation.");
    },
    createSession(input) {
      identity(input.chainId, input.token);
      const plaintext = Buffer.from(generatePrivateKey().slice(2), "hex");
      const key = sessionEncryptionKey(input);
      try {
        const signerAddress = privateKeyToAccount(`0x${plaintext.toString("hex")}`).address.toLowerCase();
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        cipher.setAAD(context(input, signerAddress));
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return Object.freeze({ version: 1, signerAddress, iv: iv.toString("hex"), ciphertext: ciphertext.toString("hex"), tag: cipher.getAuthTag().toString("hex") });
      } finally { plaintext.fill(0); key.fill(0); }
    },
    tradingSigner({ chainId, token, envelope, expected, expiresAt, authorize, now = Date.now }) {
      const input = identity(chainId, token);
      if (!exactKeys(envelope, ["version", "signerAddress", "iv", "ciphertext", "tag"]) || envelope.version !== 1 || !/^[a-f0-9]{24}$/.test(envelope.iv) || !/^[a-f0-9]{64}$/.test(envelope.ciphertext) || !/^[a-f0-9]{32}$/.test(envelope.tag)) throw new Error("Invalid encrypted session envelope.");
      const signerAddress = address(envelope.signerAddress);
      const account = owner(input).address.toLowerCase();
      const verifyingContract = address(expected?.verifyingContract), target = address(expected?.router);
      if (verifyingContract === target || typeof authorize !== "function" || !Number.isSafeInteger(expiresAt) || expiresAt > 4294967295 || expiresAt <= Math.floor(now() / 1000)) throw new Error("A live session and protected operation authorization are required.");
      const key = sessionEncryptionKey(input);
      let signer;
      let plaintext;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "hex"));
        decipher.setAAD(context(input, signerAddress));
        decipher.setAuthTag(Buffer.from(envelope.tag, "hex"));
        plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "hex")), decipher.final()]);
        signer = privateKeyToAccount(`0x${plaintext.toString("hex")}`);
        if (signer.address.toLowerCase() !== signerAddress) throw new Error("Session address mismatch.");
      } catch { throw new Error("Encrypted session cannot be restored; owner recovery is required."); }
      finally { key.fill(0); plaintext?.fill(0); }
      return Object.freeze({
        address: signer.address,
        async signTypedData(request) {
          let data;
          try { data = structuredClone(request); } catch { throw new Error("Invalid trading request."); }
          const current = Math.floor(now() / 1000);
          const message = data?.message;
          if (!exactKeys(data, ["domain", "types", "primaryType", "message"]) ||
            !exactKeys(data.domain, ["name", "version", "chainId", "verifyingContract"]) ||
            data.domain.name !== "RISEx" || data.domain.version !== "1" || data.domain.chainId !== chainId || address(data.domain.verifyingContract) !== verifyingContract ||
            data.primaryType !== "VerifyWitness" || !exactKeys(data.types, ["VerifyWitness"]) || !Array.isArray(data.types.VerifyWitness) || data.types.VerifyWitness.length !== fields.length ||
            !data.types.VerifyWitness.every((field, index) => exactKeys(field, ["name", "type"]) && field.name === fields[index] && field.type === types[index]) ||
            !exactKeys(message, fields) || address(message.account) !== account || address(message.target) !== target || !/^0x[0-9a-fA-F]{64}$/.test(message.hash) ||
            !Number.isSafeInteger(message.nonceAnchor) || message.nonceAnchor < 0 || message.nonceAnchor >= 2 ** 48 || !Number.isInteger(message.nonceBitmap) || message.nonceBitmap < 0 || message.nonceBitmap > 207 ||
            !Number.isSafeInteger(message.deadline) || message.deadline <= current || message.deadline > current + 120 || message.deadline > expiresAt || message.deadline > 4294967295 || current >= expiresAt) throw new Error("Trading request exceeds the protected session boundary.");
          for (const field of data.types.VerifyWitness) Object.freeze(field);
          Object.freeze(data.types.VerifyWitness); Object.freeze(data.types); Object.freeze(data.domain); Object.freeze(data.message); Object.freeze(data);
          let authorized = false;
          try { authorized = await authorize(data) === true; }
          catch { throw new Error("Trading operation authorization failed."); }
          if (!authorized) throw new Error("Trading operation is not authorized.");
          if (Math.floor(now() / 1000) >= Math.min(expiresAt, message.deadline)) throw new Error("Trading authorization expired.");
          try { return await signer.signTypedData(data); }
          catch { throw new Error("Protected session signing failed."); }
        },
      });
    },
  });
}
