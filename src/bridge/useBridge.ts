import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import {
  getAccount,
  getPublicClient,
  getWalletClient,
  sendTransaction,
  switchChain,
} from "@wagmi/core";
import { estimateTotalFee } from "viem/op-stack";
import { activeChainId, wagmiConfig } from "../lib/web3";
import { fetchBridgeConfig, fetchRoutes, fetchTransferStatus } from "./api";
import {
  assertRouteCurrent,
  destinationFor,
  ethAmount,
  transferFinished,
  type BridgeRoute,
  type SourceChainId,
} from "./model";
import { executeTransfer, isUserRejection } from "./execution";
import {
  readTransfer,
  removeTransfer,
  saveTransfer,
  useSavedTransfer,
} from "./storage";

type Submission = { kind: "idle" } | { kind: "signing"; quoteId: string };
export function useBridge() {
  const { address, connector } = useAccount();
  const queryClient = useQueryClient();
  const config = useQuery({
    queryKey: ["bridge", "config"],
    queryFn: ({ signal }) => fetchBridgeConfig(signal),
    staleTime: 30000,
  });
  const [source, setSource] = useState<SourceChainId>(8453);
  const [amount, setAmount] = useState("");
  const [routes, setRoutes] = useState<BridgeRoute[]>([]);
  const [selected, setSelected] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [submission, setSubmission] = useState<Submission>({ kind: "idle" });
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const saved = useSavedTransfer(address);
  const pending = saved.transfer;
  const pendingId = pending?.quoteId;
  const requestRef = useRef<AbortController | null>(null);
  const signingRef = useRef(false);
  const latestAddress = useRef(address);
  latestAddress.current = address;
  const status = useQuery({
    queryKey: ["bridge", "status", address, pendingId],
    queryFn: async ({ signal }) => {
      if (!pending) throw new Error("No pending bridge transfer.");
      const result = await fetchTransferStatus(pending.quoteId, signal);
      if (
        result.address.toLowerCase() !== pending.address.toLowerCase() ||
        result.sourceChainId !== pending.sourceChainId ||
        result.destinationChainId !== pending.destinationChainId
      )
        throw new Error("The bridge status does not match the saved transfer.");
      return result;
    },
    enabled: Boolean(pending),
    retry: 1,
    refetchInterval: (query) =>
      transferFinished(query.state.data?.status) ? false : 5000,
  });
  const sourceHash = status.data?.sourceHash ?? pending?.sourceHash;
  const receipt = useQuery({
    queryKey: ["bridge", "receipt", pending?.sourceChainId, sourceHash],
    queryFn: async () => {
      if (!pending || !sourceHash)
        throw new Error("Source transaction is not known yet.");
      const client = getPublicClient(wagmiConfig, {
        chainId: pending.sourceChainId,
      });
      if (!client) throw new Error("The source network is unavailable.");
      const result = await client.getTransactionReceipt({ hash: sourceHash });
      return { status: result.status };
    },
    enabled: Boolean(pending && sourceHash),
    retry: false,
    refetchInterval: (query) => (query.state.data ? false : 10000),
  });
  useEffect(() => {
    if (pending && !pending.sourceHash && status.data?.sourceHash) {
      try {
        saveTransfer({ ...pending, sourceHash: status.data.sourceHash });
      } catch {
        setError(
          "Your transfer is still tracked by its reference, but this browser could not save the source hash.",
        );
      }
    }
  }, [pendingId, status.data?.sourceHash]);
  useEffect(() => {
    if (status.data?.status === "COMPLETED") {
      void queryClient.invalidateQueries({ queryKey: ["balance"] });
      void queryClient.invalidateQueries({ queryKey: ["readContract"] });
    }
  }, [status.data?.status, pendingId, queryClient]);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => {
    requestRef.current?.abort();
    setQuoting(false);
    setRoutes([]);
    setSelected("");
    setError("");
  }, [address, source, amount]);
  useEffect(() => () => requestRef.current?.abort(), []);
  const route = routes.find((item) => item.quoteId === selected) ?? routes[0];
  const busy = submission.kind === "signing";
  const finished =
    transferFinished(status.data?.status) ||
    receipt.data?.status === "reverted";
  const unresolved = Boolean(pending && !finished);
  const enabled = activeChainId === 4153 && config.data?.enabled === true;
  async function quote() {
    const value = ethAmount(amount);
    if (!address || !value || !enabled || signingRef.current) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setQuoting(true);
    setError("");
    setRoutes([]);
    try {
      const result = await fetchRoutes(
        { sourceChainId: source, destinationChainId: destinationFor(source), address, amount: value.toString() },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setRoutes(result);
      setSelected(result[0]?.quoteId ?? "");
      if (!result.length)
        setError(
          "No route is available for this amount. Try a different amount or source network.",
        );
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not obtain a bridge quote.",
        );
    } finally {
      if (!controller.signal.aborted) setQuoting(false);
    }
  }
  async function submit() {
    if (
      !route ||
      !address ||
      !enabled ||
      signingRef.current ||
      unresolved ||
      saved.error
    )
      return;
    signingRef.current = true;
    setSubmission({ kind: "signing", quoteId: route.quoteId });
    setError("");
    const sender = address;
    let prepared = false;
    let broadcastAttempted = false;
    try {
      if (!navigator.locks)
        throw new Error(
          "This browser cannot safely track bridge submissions. Use a browser with Web Locks support.",
        );
      await navigator.locks.request(
        `curveball:bridge:${sender.toLowerCase()}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw new Error("A bridge confirmation is open in another tab.");
          const existing = readTransfer(sender);
          if (existing)
            throw new Error(
              "Resolve or dismiss the saved transfer before starting another bridge.",
            );
          await executeTransfer(route, {
            wallet: async () => {
              const account = getAccount(wagmiConfig);
              if (!account.address || !account.connector || !account.chainId)
                throw new Error("Connect your source-chain wallet.");
              if (account.connector.uid !== connector?.uid)
                throw new Error(
                  "Your wallet connection changed. Request a new quote.",
                );
              const chainId = await account.connector.getChainId();
              if (latestAddress.current?.toLowerCase() !== sender.toLowerCase())
                throw new Error("Your wallet changed. Request a new quote.");
              return {
                address: account.address,
                chainId,
                connectorId: account.connector.id,
              };
            },
            switchChain: (chainId) => switchChain(wagmiConfig, { chainId }),
            estimate: async (selectedRoute) => {
              const client = getPublicClient(wagmiConfig, {
                chainId: selectedRoute.sourceChainId,
              });
              if (!client)
                throw new Error("The source network is unavailable.");
              const transaction = {
                ...selectedRoute.transaction,
                value: BigInt(selectedRoute.transaction.value),
                account: sender,
              };
              const [balance, fee] = await Promise.all([
                client.getBalance({ address: sender }),
                selectedRoute.sourceChainId === 8453
                  ? estimateTotalFee(client, transaction)
                  : Promise.all([
                      client.estimateGas(transaction),
                      client.getGasPrice(),
                    ]).then(([gas, price]) => gas * price),
              ]);
              return { balance, fee };
            },
            persist: (transfer) => {
              saveTransfer(transfer);
              prepared = true;
            },
            send: async (selectedRoute) => {
              const wallet = await getWalletClient(wagmiConfig, {
                chainId: selectedRoute.sourceChainId,
              });
              const [accounts, chainId] = await Promise.all([
                wallet.getAddresses(),
                wallet.getChainId(),
              ]);
              if (accounts[0]?.toLowerCase() !== sender.toLowerCase())
                throw new Error("Your wallet changed before signing.");
              assertRouteCurrent(selectedRoute, sender, chainId);
              broadcastAttempted = true;
              return sendTransaction(wagmiConfig, {
                account: sender,
                chainId: selectedRoute.sourceChainId,
                connector,
                to: selectedRoute.transaction.to,
                data: selectedRoute.transaction.data,
                value: BigInt(selectedRoute.transaction.value),
              });
            },
          });
          setRoutes([]);
        },
      );
    } catch (cause) {
      const uncertain =
        prepared && broadcastAttempted && !isUserRejection(cause);
      if (prepared && !uncertain) {
        try {
          removeTransfer(sender);
        } catch {
          setError(
            "Your confirmation stopped, but saved transfer data could not be cleared. Check your wallet activity before trying again.",
          );
          return;
        }
      }
      setError(
        uncertain
          ? "Confirmation was interrupted. Check the saved transfer and your wallet activity before trying again."
          : cause instanceof Error
            ? cause.message.split("\n")[0]
            : "Bridge confirmation failed.",
      );
    } finally {
      signingRef.current = false;
      setSubmission({ kind: "idle" });
    }
  }
  async function dismiss() {
    if (!address || !pending || !finished || busy) return;
    try {
      removeTransfer(address);
      setRoutes([]);
      setError("");
    } catch {
      setError(
        "This browser could not clear the saved transfer. Keep its reference and try again.",
      );
    }
  }
  return {
    address,
    source,
    setSource,
    amount,
    setAmount,
    routes,
    route,
    setSelected,
    quoting,
    busy,
    error: saved.error || error,
    config,
    enabled,
    pending,
    status,
    receipt,
    finished,
    unresolved,
    quote,
    submit,
    dismiss,
    expired: Boolean(route && route.expiresAt * 1000 <= now + 10000),
    secondsLeft: route
      ? Math.max(0, Math.floor((route.expiresAt * 1000 - now) / 1000))
      : 0,
    unsupportedWallet: connector?.id === "com.risechain.wallet",
  };
}
