import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getAccount, sendTransaction } from "@wagmi/core";
import { routeHref } from "../../app/routeTree";
import { formatUnits, isHex, toHex, zeroAddress, type Hash } from "viem";
import { useAccount, usePublicClient, useSwitchChain } from "wagmi";
import { useWalletAuth } from "../../lib/useWalletAuth";
import { useWalletSession } from "../../lib/walletSession";
import { activeExplorerUrl, wagmiConfig } from "../../lib/web3";
import { StrategyPositionPanel } from "../lifecycle/StrategyPositionPanel";
import type { PilotDeployment, PilotPlan } from "../launch/pilotPlan";
import { pilotActions, preparePilotCall, QUOTE_SCALE, requiredPilotWallet, same, type PilotAction, type PilotCall, type PilotState } from "./pilotActions";
import { readLaunchedPilot, readPilotEvents, readPilotState, readPilotVenue, venueFlatAndClear } from "./pilotData";
import "./pilotManagement.css";

const overview = (value: unknown, fallback = "Unavailable") =>
  value === true ? "Yes" : value === false ? "No" : typeof value === "string" || typeof value === "number" ? String(value) : fallback;
const quote = (value: bigint | null, decimals = 6) => value === null ? "Unavailable" : `${formatUnits(value, decimals)} USDC.e`;
const explorer = (kind: "tx" | "address", value: string) => `${activeExplorerUrl}/${kind}/${value}`;
const actionGroups: { title: string; actions: PilotAction[] }[] = [
  { title: "Fund the strategy", actions: ["seed", "margin", "deposit"] },
  { title: "Return and settle collateral", actions: ["withdraw", "release", "approveExit", "settle"] },
  { title: "After settlement", actions: ["returnIdle", "buyback"] },
];

type Pending = { hash: Hash; title: string };
function readPending(key: string): Pending | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null") as Pending | null;
    if (saved && isHex(saved.hash) && saved.hash.length === 66 && typeof saved.title === "string") return saved;
  } catch { /* Browser storage may be unavailable. */ }
  return null;
}

function Rows({ values }: { values: [string, React.ReactNode][] }) {
  return <dl className="pilot-manage-rows">{values.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>,
  )}</dl>;
}

function AddressLink({ value }: { value: string }) {
  return <a title={value} href={explorer("address", value)} target="_blank" rel="noreferrer">{value}</a>;
}

export default function PilotManagementPage({ deployment, onBack }: { deployment: PilotDeployment; onBack?: () => void }) {
  const client = usePublicClient({ chainId: deployment.chainId });
  const query = useQuery({
    queryKey: ["pilot", deployment.launchpad, "launched"],
    queryFn: () => readLaunchedPilot(client!, deployment),
    enabled: Boolean(client), refetchInterval: 12_000, retry: false,
  });
  if (query.data) return <LaunchedPilotManagement plan={query.data} onBack={onBack} />;
  return (
    <main className="page-main wrap pilot-manage">
      <h1>Backed by Perp controls</h1>
      {query.isError ? <p role="alert">{query.error.message}</p> : query.isPending
        ? <p role="status">Checking the deployed launchpad…</p>
        : <p>Launch the pilot token to start managing it. <a href={routeHref("pilotTeamPreview")}>Open pilot launch</a></p>}
    </main>
  );
}

function LaunchedPilotManagement({ plan, onBack }: { plan: PilotPlan; onBack?: () => void }) {
  const wallet = useAccount();
  const client = usePublicClient({ chainId: plan.chainId });
  const session = useWalletSession();
  const { login } = useWalletAuth();
  const { switchChainAsync } = useSwitchChain();
  const [action, setAction] = useState<PilotAction>("seed");
  const [amountText, setAmount] = useState("");
  const [minTokensText, setMinTokens] = useState("");
  const [reconciled, setReconciled] = useState(false);
  const [review, setReview] = useState<PilotCall | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const pendingKey = `curveball:perp-pilot:pending:${plan.chainId}:${plan.vault.toLowerCase()}`;
  const [pending, setPending] = useState(() => readPending(pendingKey));
  const [lastReceipt, setLastReceipt] = useState<{ hash: Hash; block: bigint; success: boolean }>();
  const locked = useRef(false);
  const sessionMatches = same(wallet.address, session?.address);

  const venueQuery = useQuery({
    queryKey: ["pilot", plan.vault, "risex", wallet.address],
    queryFn: ({ signal }) => readPilotVenue(plan, signal),
    enabled: sessionMatches, retry: false, refetchInterval: 12_000,
  });
  const venue = venueQuery.data;
  const manager = venue?.contracts.collateralManager ?? null;
  const chainQuery = useQuery({
    queryKey: ["pilot", plan.vault, "chain", manager],
    queryFn: () => readPilotState(client!, plan, manager),
    enabled: Boolean(client), retry: false, refetchInterval: 12_000,
  });
  const state = chainQuery.data;
  const history = useQuery({
    queryKey: ["pilot", plan.vault, "events", state?.block.toString()],
    queryFn: () => readPilotEvents(client!, plan, state!.block),
    enabled: Boolean(client && state), retry: false,
  });
  const position = venue?.position;

  function clearReview() {
    setReview(null);
    setProblem("");
  }

  function rememberPending(value: Pending | null) {
    setPending(value);
    try {
      if (value) localStorage.setItem(pendingKey, JSON.stringify(value));
      else localStorage.removeItem(pendingKey);
    } catch { /* Receipt checks still work during this visit. */ }
  }

  async function refresh() {
    if (sessionMatches) await venueQuery.refetch();
    await chainQuery.refetch();
  }

  async function run(work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setProblem("");
    setWorking(true);
    try { await work(); }
    catch (error) { setProblem(error instanceof Error ? error.message : "The request could not be completed."); }
    finally { locked.current = false; setWorking(false); }
  }

  function compose(current: PilotState, currentVenue: typeof venue, existingReview?: PilotCall) {
    const operation = existingReview?.data ? operationRef.current : toHex(crypto.getRandomValues(new Uint8Array(32)));
    if (!existingReview) {
      operationRef.current = operation;
      deadlineRef.current = BigInt(Math.floor(Date.now() / 1000) + 300);
    }
    return preparePilotCall(action, plan, current, {
      amountText, minTokensText, reconciled, operation, deadline: deadlineRef.current,
      flatAndClear: venueFlatAndClear(currentVenue),
    });
  }

  const operationRef = useRef<`0x${string}`>("0x");
  const deadlineRef = useRef(0n);

  async function reviewAction() {
    await run(async () => {
      if (!client || pending) return;
      const latestVenue = sessionMatches ? await readPilotVenue(plan).catch(() => undefined) : undefined;
      const current = await readPilotState(client, plan, latestVenue?.contracts.collateralManager ?? null);
      if (!current) throw new Error("Launch the pilot before preparing management actions.");
      setReview(compose(current, latestVenue));
      setMessage("");
    });
  }

  async function signAction() {
    await run(async () => {
      if (!client || !review || pending || !wallet.connector) return;
      const connector = wallet.connector;
      const latestVenue = sessionMatches ? await readPilotVenue(plan).catch(() => undefined) : undefined;
      const current = await readPilotState(client, plan, latestVenue?.contracts.collateralManager ?? null);
      if (!current) throw new Error("The pilot launch is unavailable.");
      const request = compose(current, latestVenue, review);
      if (request.data !== review.data || request.amount !== review.amount ||
          !same(request.to, review.to) || !same(request.account, review.account)) {
        setReview(null);
        throw new Error("Balances or approvals changed. Review the updated action before signing.");
      }
      try { await client.call({ account: request.account, to: request.to, data: request.data }); }
      catch { throw new Error("The transaction reverted in simulation. Check permissions, balances, and the current vault or RISEx state."); }
      const connected = getAccount(wagmiConfig);
      if (!same(connected.address, request.account) || connected.connector?.uid !== connector.uid ||
          await connector.getChainId() !== plan.chainId) throw new Error("Switch to the required wallet on RISE Mainnet and review again.");
      setMessage("Confirm the action in your connected wallet.");
      try {
        const hash = await sendTransaction(wagmiConfig, {
          account: request.account, chainId: Number(plan.chainId), connector, to: request.to, data: request.data,
        });
        rememberPending({ hash, title: request.title });
        setReview(null);
        setMessage("Transaction submitted. Check its receipt to confirm the outcome.");
      } catch {
        setMessage("");
        throw new Error("The wallet returned no transaction hash. Check its activity before retrying.");
      }
    });
  }

  async function checkReceipt() {
    await run(async () => {
      if (!client || !pending) return;
      const receipt = await client.getTransactionReceipt({ hash: pending.hash }).catch(() => null);
      if (!receipt) { setMessage("No confirmed receipt yet. Check RISE Explorer before taking another action."); return; }
      const success = receipt.status === "success";
      setLastReceipt({ hash: pending.hash, block: receipt.blockNumber, success });
      rememberPending(null);
      setMessage(success ? "Transaction confirmed. Balances and venue data may update at different times." : "The transaction reverted. Review the latest state before retrying.");
      if (success && pending.title !== "Approve exact USDC.e allowance") setReconciled(false);
      await refresh();
    });
  }

  const requiredWallet = state ? requiredPilotWallet(action, plan, state) : null;
  return (
    <main className="page-main wrap pilot-manage">
      <header className="pilot-manage-header">
        <div>
          {onBack ? <button type="button" className="pilot-review-edit" onClick={onBack}>Back to launch</button>
            : <a href="/admin/strategy">Strategy monitoring</a>}
          <h1>Backed by Perp controls</h1>
          <p>{plan.metadata.name} · ${plan.metadata.symbol} · 1× isolated {plan.side} BTC/USDC</p>
        </div>
        <button className="primary-button" disabled={working || chainQuery.isFetching || venueQuery.isFetching} onClick={() => void run(refresh)}>Refresh data</button>
      </header>

      <section className="pilot-manage-panel" aria-labelledby="pilot-identity">
        <h2 id="pilot-identity">Pilot wallets and contracts</h2>
        <Rows values={[
          ["Connected wallet", wallet.address ? <AddressLink value={wallet.address} /> : "Disconnected"],
          ["Creator · seed and recover idle funding", <AddressLink value={plan.creator} />],
          ["Vault operator · send, settle and buy back", state ? <AddressLink value={state.operator} /> : "Awaiting deployed vault"],
          ["RISEx wallet · sign owner actions", <AddressLink value={plan.venueAccount} />],
          ["Launchpad", <AddressLink value={plan.launchpad} />],
          ["Strategy vault", <AddressLink value={plan.vault} />],
          ["Token", <AddressLink value={plan.expectedToken} />],
        ]} />
        {!wallet.address && <button className="primary-button" onClick={login}>Connect a wallet</button>}
        {wallet.address && wallet.chainId !== plan.chainId && <button className="primary-button" onClick={() => void run(() => switchChainAsync({ chainId: plan.chainId }).then(() => undefined))}>Switch wallet to RISE Mainnet</button>}
        {wallet.address && !sessionMatches && <p role="status">Finish signing in to view live RISEx balances, positions and orders.</p>}
      </section>

      {chainQuery.isError && <p role="alert">{chainQuery.error.message}</p>}
      {chainQuery.isPending && <p role="status">Reading the deployed pilot contracts…</p>}
      {state === null && <p className="pilot-manage-panel">The pilot is awaiting its invite-gated launch. <a href={routeHref("pilotTeamPreview")}>Open the pilot launch</a></p>}
      {state && (
        <div className="pilot-manage-columns">
          <div>
            <section className="pilot-manage-panel" aria-labelledby="pilot-funds">
              <h2 id="pilot-funds">Vault and custody balances</h2>
              <p>RISE block {state.block.toLocaleString()}{chainQuery.isError ? " · last confirmed" : ""}</p>
              <Rows values={[
                ["Idle funding in vault", quote(state.funding)],
                ["Principal sent from vault", quote(state.deployed)],
                ["Unrecovered losses", quote(state.lossCarry)],
                ["Settled buyback budget", quote(state.buybackBudget)],
                ["Margin and 1× notional cap", quote(state.cap)],
                ["Creator wallet balance", quote(state.creatorBalance)],
                ["RISEx wallet balance", quote(state.venueWalletBalance)],
                ["Venue collateral", quote(state.venueBalance, 18)],
                ["Pending withdrawal · raw venue units", overview(state.pendingWithdrawal?.toString())],
                ["Vault allowance from creator", quote(state.seedAllowance)],
                ["Collateral-manager allowance", manager ? quote(state.depositAllowance) : "Unavailable"],
                ["Vault allowance from RISEx wallet", quote(state.exitAllowance)],
                ["Icarus pool", same(state.pool, zeroAddress) ? "Awaiting graduation" : <AddressLink value={state.pool} />],
              ]} />
            </section>

            <section className="pilot-manage-panel" aria-labelledby="pilot-venue">
              <h2 id="pilot-venue">RISEx position and orders</h2>
              {venueQuery.isError && <p role="alert">{venueQuery.error.message} {venue ? "Showing the last observation below." : ""}</p>}
              {venue ? <>
                <p>Venue update {new Date(venue.observedAt).toLocaleTimeString()}{venue.maintenance ? " · RISEx maintenance" : ""}</p>
                <Rows values={[
                  ["Market mark price", overview(venue.market.mark_price)],
                  ["Index price", overview(venue.market.index_price)],
                  ["Position size · BTC", overview(position?.size, venueFlatAndClear(venue) ? "Flat" : "Unavailable")],
                  ["Position side", position?.side === 0 ? "Long" : position?.side === 1 ? "Short" : "Unavailable"],
                  ["Margin mode", position?.margin_mode === 1 ? "Isolated" : position?.margin_mode === 0 ? "Cross" : "Unavailable"],
                  ["Leverage", overview(position?.leverage)],
                  ["Entry price", overview(position?.avg_entry_price)],
                  ["Liquidation estimate", overview(position?.liquidation_price)],
                  ["Position margin · USDC.e", overview(position?.margin_balance)],
                  ["Available isolated margin · USDC.e", overview(position?.free_isolated_usdc_balance)],
                  ["Free collateral · venue units", overview(venue.summary.free_collateral)],
                  ["Account notional · USDC.e", overview(venue.summary.total_notional)],
                  ["In isolated liquidation", overview(position?.in_isolated_liquidation)],
                  ["Unrealized P&L · USDC.e", overview(venue.summary.total_unrealized_pnl)],
                  ["Realized P&L · USDC.e", overview(venue.summary.realized_pnl)],
                  ["Current funding rate", overview(venue.market.current_funding_rate)],
                  ["Minimum order size · BTC", overview(venue.market.config.min_order_size)],
                  ["Order size increment · BTC", overview(venue.market.config.step_size)],
                  ["Order price increment · USDC", overview(venue.market.config.step_price)],
                  ["Open orders", venue.ordersComplete ? venue.orders.length : `At least ${venue.orders.length}`],
                ]} />
                {venue.orders.length > 0 && <ul className="pilot-manage-activity">{venue.orders.map((order, index) =>
                  <li key={`${overview(order.order_id ?? order.id, "order")}-${index}`}>
                    Order {overview(order.order_id ?? order.id)} · {overview(order.status)} · remaining {overview(order.remaining_size ?? order.size)}
                  </li>,
                )}</ul>}
                <details>
                  <summary>Recent BTC order history</summary>
                  {venue.orderHistory?.length ? <ul className="pilot-manage-activity">{venue.orderHistory.map((order, index) =>
                    <li key={`${overview(order.id, "order")}-${index}`}>
                      Order {overview(order.id ?? order.order_id)} · {overview(order.status)} · filled {overview(order.filled_size)}
                      {typeof order.tx_hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(order.tx_hash) &&
                        <> · <a href={explorer("tx", order.tx_hash)} target="_blank" rel="noreferrer">Receipt</a></>}
                    </li>,
                  )}</ul> : <p>{venue.orderHistory ? "No BTC orders reported." : "Order history is unavailable."}</p>}
                </details>
              </> : <p>Sign in with a pilot wallet to view the dedicated account’s positions and orders.</p>}
              <p>Open the configured 1× isolated BTC position on RISEx using the dedicated wallet. To exit, close with a reduce-only order and confirm there are no resting orders before withdrawing.</p>
              <a href="https://www.rise.trade/en/trade/BTC" target="_blank" rel="noreferrer">Open BTC/USDC on RISEx</a>
            </section>
          </div>
          <section className="pilot-manage-panel pilot-manage-sign" aria-labelledby="pilot-sign">
            <h2 id="pilot-sign">Sign a pilot action</h2>
            <p>Review the exact contract, amount and wallet. Curveball simulates the call before opening your wallet.</p>
            {pending ? <div className="pilot-manage-review">
              <h3>{pending.title}</h3>
              <p>Awaiting confirmation. Check the receipt before starting another action.</p>
              <a href={explorer("tx", pending.hash)} target="_blank" rel="noreferrer">View submitted transaction</a>
              <button className="primary-button" disabled={working} onClick={() => void checkReceipt()}>Check confirmation</button>
            </div> : <>
              <label>Action
                <select value={action} disabled={working} onChange={event => {
                  setAction(event.target.value as PilotAction);
                  setAmount("");
                  setMinTokens("");
                  clearReview();
                }}>
                  {actionGroups.map(group => <optgroup key={group.title} label={group.title}>
                    {group.actions.map(key => <option key={key} value={key}>{pilotActions[key].label}</option>)}
                  </optgroup>)}
                </select>
              </label>
              <p>{pilotActions[action].detail}</p>
              <p>Required signer · {pilotActions[action].role}{requiredWallet && <> · <AddressLink value={requiredWallet} /></>}</p>
              {pilotActions[action].amount && <label>Amount · USDC.e
                <input value={amountText} inputMode="decimal" placeholder="0.00" disabled={working}
                  onChange={event => { setAmount(event.target.value); clearReview(); }} />
              </label>}
              {action === "buyback" && <label>Minimum tokens to burn
                <input value={minTokensText} inputMode="decimal" placeholder="0.00" disabled={working}
                  onChange={event => { setMinTokens(event.target.value); clearReview(); }} />
              </label>}
              {(action === "approveExit" || action === "settle") && <label className="pilot-manage-checkbox">
                <input type="checkbox" checked={reconciled} disabled={working} onChange={event => { setReconciled(event.target.checked); clearReview(); }} />
                I checked all fills, fees, funding, and the USDC.e received by the RISEx wallet.
              </label>}
              {review ? <div className="pilot-manage-review">
                <h3>{review.title}</h3>
                <Rows values={[
                  ["Contract called", <AddressLink value={review.to} />],
                  ["Wallet signing", <AddressLink value={review.account} />],
                  ...(review.beneficiary ? [[review.beneficiary.label, <AddressLink value={review.beneficiary.address} />] as [string, React.ReactNode]] : []),
                  ...(review.amount === null ? [] : [["Amount", quote(review.amount)] as [string, string]]),
                  ...(review.netPnl === undefined ? [] : [["Net P&L submitted", quote(review.netPnl)] as [string, string]]),
                ]} />
                {!same(wallet.address, review.account) ? <p>Switch to the wallet shown above before signing.</p> : null}
                <button className="primary-button" disabled={working || !same(wallet.address, review.account) || wallet.chainId !== plan.chainId}
                  onClick={() => void signAction()}>Sign in wallet</button>
                <button className="pilot-manage-link-button" onClick={clearReview} disabled={working}>Edit action</button>
              </div> : <button className="primary-button" disabled={working || chainQuery.isError} onClick={() => void reviewAction()}>Review action</button>}
            </>}
            {working && <p role="status">Checking current state…</p>}
            {problem && <p role="alert">{problem}</p>}
            {message && <p role="status">{message}</p>}
            {lastReceipt && <a href={explorer("tx", lastReceipt.hash)} target="_blank" rel="noreferrer">
              {lastReceipt.success ? "Confirmed" : "Reverted"} transaction · block {lastReceipt.block.toString()}
            </a>}
          </section>
        </div>
      )}
      {problem && !state && <p role="alert">{problem}</p>}
      {state && <>
        <section className="pilot-manage-panel" aria-labelledby="pilot-history">
          <h2 id="pilot-history">Recent vault activity</h2>
          <p>Confirmed vault events from the most recent 2,001 blocks.</p>
          {history.isError ? <p role="status">Vault history is temporarily unavailable.</p> :
            history.data?.length ? <ul className="pilot-manage-activity">{history.data.map(log =>
              <li key={`${log.transactionHash}:${log.logIndex}`}>
                <a href={explorer("tx", log.transactionHash)} target="_blank" rel="noreferrer">{log.eventName.replace(/([a-z])([A-Z])/g, "$1 $2")}</a>
                {" · block "}{log.blockNumber.toString()}
              </li>)}</ul> : <p>{history.isPending ? "Reading vault events…" : "No recent events."}</p>}
        </section>
        <StrategyPositionPanel token={plan.expectedToken} />
      </>}
    </main>
  );
}
