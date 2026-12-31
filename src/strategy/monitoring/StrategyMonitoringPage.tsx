import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { isAdminAddress } from "../../lib/adminAccess";
import { useSocialAuth } from "../../social/useSocialAuth";
import { socialApi } from "../../social/api";
import { referencePrice } from "../useRisexMarkets";
import "./strategyMonitoring.css";
import { InlineArrow } from "../../components/ArrowIcon";

function age(timestamp: string | null | undefined) {
  if (!timestamp) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 1000));
  return seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ago` : `${Math.floor(seconds / 3600)}h ago`;
}
export default function StrategyMonitoringPage() {
  const { address } = useAccount();
  const auth = useSocialAuth();
  const [authorized, setAuthorized] = useState<string | null>(null);
  const [error, setError] = useState("");
  const admin = isAdminAddress(address);
  const query = useQuery({
    queryKey: ["strategy-monitoring", address],
    queryFn: () => socialApi.strategyMonitoring(),
    enabled: admin && authorized === address?.toLowerCase(),
    refetchInterval: 5000,
    retry: false,
  });
  async function signIn() {
    setError("");
    try {
      const wallet = await auth.ensureAuthenticated();
      setAuthorized(wallet.toLowerCase());
      if (authorized === wallet.toLowerCase()) void query.refetch();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Sign-in failed."); }
  }
  const data = admin && authorized === address?.toLowerCase() ? query.data : undefined;
  const fresh = (market: { priceKind?: string; sourceAt?: string | null }) => !query.isError && market.priceKind === "live" && Boolean(market.sourceAt) && Date.now() - new Date(market.sourceAt!).getTime() <= 30_000;
  const live = data?.markets.filter(fresh).length ?? 0;
  const collector = data?.collector;
  const leaseFresh = Boolean(collector?.leaseActive && Date.now() - new Date(collector.heartbeat_at).getTime() <= 35_000 && new Date(collector.lease_until).getTime() > Date.now());
  const status = query.isError ? "Unavailable" : !data ? "Not connected" : !data.enabled ? "Disabled" : !leaseFresh ? "Offline" : collector?.connection_state === "connected" && live > 0 ? "Live" : "Waiting for prices";
  return (
    <main className="strategy-monitor-page wrap">
      <a className="strategy-monitor-back" href="/admin"><InlineArrow direction="left" /> Admin</a>
      <header className="strategy-monitor-header">
        <div><p>RISEX / OPERATIONS</p><h1>Strategy monitoring</h1><span>Read-only market data. No trading actions.</span></div>
      </header>
      {!data && <section className="strategy-monitor-state"><h2>{address && !admin ? "Admin access required" : "Connect to monitoring"}</h2><p>Sign in with the configured admin wallet.</p>{(!address || admin) && <button type="button" className="primary-button" disabled={!auth.ready} onClick={() => void signIn()}>Load monitoring</button>}</section>}
      {(error || admin && query.error) && <div role="alert" className="notice">{error || query.error?.message}{admin && query.error && <button type="button" className="market-funding-inline" onClick={() => void signIn()}>Reconnect</button>}</div>}
      {data && <>
        <div className="strategy-monitor-overview">
          <article><span>Collector</span><strong className={status === "Live" ? "is-live" : ""}>{status}</strong><small>Heartbeat {age(collector?.heartbeat_at)}</small></article>
          <article><span>Oracle coverage</span><strong>{live} / {data.marketIds.length}</strong><small>Fresh within {data.freshWithinSeconds}s</small></article>
          <article><span>Market catalog</span><strong>{data.catalog.marketCount}</strong><small>{data.catalog.stale ? "Stale · " : ""}Updated {age(data.catalog.observedAt)}</small></article>
          <article><span>Database storage</span><strong>{(Number(data.storageBytes) / 1024 / 1024).toFixed(2)} MB</strong><small>{data.retentionDays}-day snapshot retention</small></article>
        </div>
        <section className="strategy-monitor-panel"><h2>Feed health</h2><dl className="strategy-monitor-health"><div><dt>Connection</dt><dd>{collector?.connection_state ?? "Not started"}</dd></div><div><dt>Last message</dt><dd>{age(collector?.last_message_at)}</dd></div><div><dt>Last oracle source</dt><dd>{age(collector?.last_oracle_at)}</dd></div><div><dt>Reconnects</dt><dd>{collector?.reconnect_count ?? 0}</dd></div><div><dt>Last error</dt><dd>{collector?.last_error || data.catalog.lastError || "None"}</dd></div></dl></section>
        <section className="strategy-monitor-panel"><h2>Watched markets</h2><div className="strategy-monitor-table-wrap"><table><thead><tr><th>Market</th><th>Price</th><th>Feed</th><th>Source age</th><th>Received</th><th>Venue state</th></tr></thead><tbody>{data.marketIds.map((id) => { const market = data.markets.find((item) => item.id === id); return <tr key={id}><td>{market?.name ?? `Market ${id}`}</td><td>{referencePrice(market && fresh(market) ? market.price : market?.referencePrice)}</td><td className={market && fresh(market) ? "is-live" : ""}>{market && fresh(market) ? "live" : market?.referencePrice ? "reference" : "Unavailable"}</td><td>{age(market?.sourceAt)}</td><td>{age(market?.receivedAt)}</td><td>{!market ? "Missing" : !market.active ? "Inactive" : !market.unlocked ? "Locked" : market.reduceOnly ? "Reduce only" : market.postOnly ? "Post only" : "Open"}</td></tr>; })}</tbody></table></div></section>
        <section className="strategy-monitor-panel"><h2>Stored samples</h2><p>Oracle marks are sampled once per minute. Catalog references are collected separately.</p><div className="strategy-monitor-samples">{data.samples.map((sample) => <div key={sample.source}><strong>{Number(sample.samples).toLocaleString()}</strong><span>{sample.source} samples</span><small>Latest {age(sample.newest)}</small></div>)}</div></section>
      </>}
    </main>
  );
}
