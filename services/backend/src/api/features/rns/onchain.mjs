import {
  createPublicClient,
  decodeAbiParameters,
  http,
  parseAbi,
  parseAbiParameters,
} from "viem";
import { namehash } from "viem/ens";

const REGISTRAR = "0xbCA437a93C2E7396a68Ce49BE224F65eE3CFd6Db";
const REGISTRY = "0x6DDca710993C91402d52061868bE76043a4C5888";
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const EXPLORER = "https://explorer.risechain.com/api/v2";
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const HASH = /^0x[a-fA-F0-9]{64}$/;
const REGISTRATION_SELECTORS = [
  "0x2de8fd25", // adminAssignProtected
  "0x51c9ea7a", // controllerRegisterReserved
  "0xfae2253b", // register
  "0x7df638a9", // registerFixedPremium
  "0x5dc1aad3", // legacy register
];
const registryAbi = parseAbi([
  "function owner(bytes32) view returns (address)",
  "function resolver(bytes32) view returns (address)",
]);
const resolverAbi = parseAbi(["function addr(bytes32) view returns (address)"]);
const registrarAbi = parseAbi(["function expiryOf(string) view returns (uint256)"]);
const labelAbi = parseAbiParameters("string");

function registrationLabel(transaction, node) {
  const direct = transaction.decoded_input?.parameters?.find(
    (parameter) => parameter.name === "name" && typeof parameter.value === "string",
  )?.value;
  const labels = direct ? [direct] : [];
  const input = transaction.raw_input?.toLowerCase() || "";
  for (const selector of REGISTRATION_SELECTORS) {
    const method = selector.slice(2);
    let offset = input.indexOf(method, 2);
    while (offset >= 0) {
      try {
        const [label] = decodeAbiParameters(
          labelAbi,
          `0x${input.slice(offset + method.length)}`,
        );
        labels.push(label);
      } catch {
        // Wrapped wallet calldata may contain the selector without a complete call.
      }
      offset = input.indexOf(method, offset + method.length);
    }
  }
  return labels.find(
    (label) =>
      NAME.test(label) && namehash(`${label}.rise`).toLowerCase() === node,
  );
}

export function createOnchainRnsResolver({
  fetchImpl = fetch,
  client = createPublicClient({ transport: http("https://rpc.risechain.com") }),
  now = Date.now,
} = {}) {
  let snapshot = null;
  let loading = null;

  async function getJson(url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`RNS index request failed (${response.status}).`);
    return response.json();
  }

  async function loadSnapshot() {
    const registrations = new Map();
    let url = `${EXPLORER}/addresses/${REGISTRAR}/logs`;
    for (let page = 0; page < 100; page++) {
      const data = await getJson(url);
      if (!Array.isArray(data.items)) throw new Error("Invalid RNS index response.");
      for (const log of data.items) {
        if (!log.decoded?.method_call?.startsWith("NameRegistered(")) continue;
        const node = log.topics?.[2]?.toLowerCase();
        if (!HASH.test(node) || !HASH.test(log.transaction_hash)) continue;
        if (!registrations.has(node)) registrations.set(node, log.transaction_hash);
      }
      if (!data.next_page_params) break;
      if (page === 99) throw new Error("RNS index pagination limit exceeded.");
      url = `${EXPLORER}/addresses/${REGISTRAR}/logs?${new URLSearchParams(data.next_page_params)}`;
    }

    const byAddress = new Map();
    const entries = [...registrations];
    for (let start = 0; start < entries.length; start += 50) {
      const batch = entries.slice(start, start + 50);
      const contracts = batch.flatMap(([node]) => [
        { address: REGISTRY, abi: registryAbi, functionName: "owner", args: [node] },
        { address: REGISTRY, abi: registryAbi, functionName: "resolver", args: [node] },
      ]);
      const results = await client.multicall({
        contracts,
        multicallAddress: MULTICALL,
        allowFailure: true,
      });
      const active = [];
      for (let i = 0; i < batch.length; i++) {
        const owner = results[i * 2];
        const resolver = results[i * 2 + 1];
        if (owner?.status !== "success" || resolver?.status !== "success")
          throw new Error("RNS registry read failed.");
        const address = owner.result.toLowerCase();
        if (
          address === "0x0000000000000000000000000000000000000000" ||
          resolver.result.toLowerCase() === "0x0000000000000000000000000000000000000000"
        )
          continue;
        active.push({
          node: batch[i][0],
          transactionHash: batch[i][1],
          owner: address,
          resolver: resolver.result,
        });
      }
      if (!active.length) continue;
      const resolved = await client.multicall({
        contracts: active.map(({ node, resolver }) => ({
          address: resolver,
          abi: resolverAbi,
          functionName: "addr",
          args: [node],
        })),
        multicallAddress: MULTICALL,
        allowFailure: true,
      });
      for (let i = 0; i < active.length; i++) {
        if (resolved[i]?.status !== "success")
          throw new Error("RNS resolver read failed.");
        const { node, transactionHash, owner: address } = active[i];
        if (resolved[i].result.toLowerCase() !== address) continue;
        const matches = byAddress.get(address) || [];
        matches.push({ node, transactionHash });
        byAddress.set(address, matches);
      }
    }
    return { byAddress, expiresAt: now() + 5 * 60_000 };
  }

  async function currentSnapshot() {
    if (snapshot && snapshot.expiresAt > now()) return snapshot;
    if (!loading) {
      loading = loadSnapshot().then((result) => {
        snapshot = result;
        return result;
      }).finally(() => { loading = null; });
    }
    return loading;
  }

  return async function resolveVerifiedRnsName(address) {
    const matches = (await currentSnapshot()).byAddress.get(address.toLowerCase()) || [];
    const valid = [];
    for (const match of matches) {
      const transaction = await getJson(`${EXPLORER}/transactions/${match.transactionHash}`);
      const label = registrationLabel(transaction, match.node);
      if (!label) continue;
      const expiry = await client.readContract({
        address: REGISTRAR,
        abi: registrarAbi,
        functionName: "expiryOf",
        args: [label],
      });
      if (expiry > BigInt(Math.floor(now() / 1_000)))
        valid.push({ primaryName: `${label}.rise`, expiry: Number(expiry) });
    }
    return valid.length === 1 ? valid[0] : null;
  };
}

export const resolveVerifiedRnsName = createOnchainRnsResolver();
