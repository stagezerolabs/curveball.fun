import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { useWalletSession } from "../../lib/walletSession";
import { socialApiBaseUrl } from "../../social/config";
import { actionAvailable, decimal, observationFresh, quoteAmount, type StrategyAction } from "./model";
import { readStrategy, requestStrategyAction } from "./api";
import "./strategyPosition.css";

const labels: Record<StrategyAction, string> = { pause: "Pause new risk", resume: "Resume new risk", close: "Request close", restart: "Request restart" };

export function StrategyPositionPanel({ token }: { token: string }) {
  const { address } = useAccount();
  const session = useWalletSession();
  const [clock, setClock] = useState(Date.now);
  const [pending, setPending] = useState<StrategyAction | null>(null);
  const [message, setMessage] = useState("");
  const requestKeys = useRef(new Map<string, string>());
  const requestScope = `${token.toLowerCase()}:${address?.toLowerCase() || ""}`;
  const currentScope = useRef(requestScope);
  currentScope.current = requestScope;
  const query = useQuery({ queryKey: ["token-strategy", token], queryFn: ({ signal }) => readStrategy(token, signal), enabled: Boolean(socialApiBaseUrl), retry: false, refetchInterval: 10_000 });
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 5000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { setMessage(""); setPending(null); }, [requestScope]);
  const strategy = query.data?.strategy;
  if (!strategy) return null;
  const fresh = observationFresh(strategy, clock) && !query.isError;
  const observation = strategy.latestObservation;
  const creator = Boolean(address && address.toLowerCase() === strategy.creator.toLowerCase());
  const authenticated = Boolean(session && address && session.address.toLowerCase() === address.toLowerCase() && session.expiresAt > clock);
  async function request(action: StrategyAction) {
    if (!strategy || !address || pending || !authenticated || !actionAvailable(strategy, action, Date.now())) return;
    const scope = requestScope;
    const key = `${scope}:${strategy.id}:${action}`;
    let idempotencyKey = requestKeys.current.get(key);
    if (!idempotencyKey) { idempotencyKey = crypto.randomUUID(); requestKeys.current.set(key, idempotencyKey); }
    setPending(action);
    setMessage("");
    try {
      await requestStrategyAction(strategy.id, address, action, idempotencyKey);
      if (currentScope.current !== scope) return;
      setMessage("Request recorded. Position changes appear after execution and reconciliation.");
      requestKeys.current.delete(key);
      await query.refetch();
    } catch (error) { if (currentScope.current === scope) setMessage(error instanceof Error ? error.message : "Request unavailable."); }
    finally { if (currentScope.current === scope) setPending(null); }
  }
  const display = (value: string | null | undefined) => decimal(value);
  return <section className="strategy-position" aria-label="Perpetual strategy">
    <div className="strategy-position-heading"><h2>Perpetual strategy</h2><span>{fresh && !query.isError ? "Observed" : "Stale · last confirmed"}</span></div>
    <p>RiseX market {strategy.marketId} · {strategy.side} · {strategy.environment}</p>
    <p className="strategy-position-status">{strategy.lifecycle.replaceAll("_", " ")} · {strategy.positionState.replaceAll("_", " ")}{strategy.newRiskPaused ? " · New risk paused" : ""}</p>
    {!strategy.custodyVerified && <p role="status">Custody verification pending. Opening and restarting are unavailable.</p>}
    {query.isError && <p role="status">Strategy updates are unavailable. Values below are last confirmed.</p>}
    <dl className="strategy-position-grid">
      <div><dt>Position size</dt><dd>{display(observation?.size)}</dd></div>
      <div><dt>Entry price</dt><dd>{display(observation?.entryPrice)}</dd></div>
      <div><dt>Mark price</dt><dd>{display(observation?.markPrice)}</dd></div>
      <div><dt>Liquidation estimate{!fresh ? " · stale" : ""}</dt><dd>{display(observation?.liquidationPrice)}</dd></div>
      <div><dt>Position margin · USDC</dt><dd>{display(observation?.margin)}</dd></div>
      <div><dt>Effective leverage</dt><dd>{display(observation?.effectiveLeverage)}</dd></div>
      <div><dt>Unsettled funding · USDC</dt><dd>{display(observation?.unsettledFunding)}</dd></div>
      <div><dt>Available funding</dt><dd>{quoteAmount(strategy.balances.fundingRaw)}</dd></div>
      <div><dt>Deployed principal</dt><dd>{quoteAmount(strategy.balances.deployedPrincipalRaw)}</dd></div>
      <div><dt>Unrecovered losses</dt><dd>{quoteAmount(strategy.balances.lossCarryRaw)}</dd></div>
      <div><dt>Available buyback funds</dt><dd>{quoteAmount(strategy.balances.buybackAvailableRaw)}</dd></div>
      <div><dt>Reserved for buybacks</dt><dd>{quoteAmount(strategy.balances.buybackReservedRaw)}</dd></div>
    </dl>
    <p className="strategy-position-caption">Token trading continues when the position closes or is liquidated. Buybacks depend on eligible returned profit.</p>
    <details><summary>Strategy account and observation</summary><p className="strategy-position-account">{strategy.account}</p><p>{observation?.observedAt && Number.isFinite(Date.parse(observation.observedAt)) ? `Last observation ${new Date(observation.observedAt).toLocaleString()}` : "No confirmed observation"}</p></details>
    {creator && <div className="strategy-position-controls"><p>Creator controls{!authenticated ? " · Sign in with this wallet to submit requests." : ""}</p><div>{(Object.keys(labels) as StrategyAction[]).map(action => <button key={action} type="button" disabled={!authenticated || Boolean(pending) || !actionAvailable(strategy, action, clock) || (query.isError && (action === "resume" || action === "restart"))} onClick={() => void request(action)}>{pending === action ? "Submitting…" : labels[action]}</button>)}</div></div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
