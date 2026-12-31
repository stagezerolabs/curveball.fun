import { useEffect, useRef, useState, type FormEvent } from "react";
import { getAccount, writeContract } from "@wagmi/core";
import { formatUnits, zeroAddress, type Hash, type Hex, type PublicClient } from "viem";
import { useAccount, useBalance, usePublicClient, useReadContract, useSwitchChain } from "wagmi";
import { useWalletAuth } from "../../lib/useWalletAuth";
import { ArrowIcon } from "../../components/ArrowIcon";
import { activeExplorerUrl, wagmiConfig } from "../../lib/web3";
import { publishTokenMetadata, uploadArtworkImage } from "../../lib/artworkUpload";
import { erc20Abi } from "../../sdk/contracts";
import { socialApiBaseUrl } from "../../social/config";
import { useRisexMarkets } from "../useRisexMarkets";
import { isCreatorInvite, pilotAbi, pilotLaunchMarket, teamPilotAbi, teamPilotMaxLeverage, validPilotInvite, type PilotDeployment, type PilotMarket, type TeamPilotDeployment } from "./pilotPlan";
import { pilotLaunchDraft } from "./pilotLaunchDraft";
import { emptyPilotDraft, PilotLaunchFields } from "./PilotLaunchFields";
import { StrategyTokenIdentity } from "./StrategyTokenPreview";
import "./strategyPilot.css";

type Pending = { hash: Hash; action: "approval" | "launch" };
type Review = ReturnType<typeof pilotLaunchDraft> & { fee: bigint; market: PilotMarket; leverage: number };
type Access = "team" | "creator";

const sameAddress = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
const amount = (value: bigint) => formatUnits(value, 6) + " USDC.e";
const matchesDeployedStrategy = (market: PilotMarket, leverage: number) => market.id === pilotLaunchMarket.id && market.name === pilotLaunchMarket.name && leverage === pilotLaunchMarket.maxLeverage;

function storedPending(key: string): Pending | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (/^0x[0-9a-f]{64}$/i.test(value?.hash) && (value.action === "approval" || value.action === "launch")) return value;
  } catch { /* Browser storage can be unavailable. */ }
}

async function launchConditions(client: PublicClient, deployment: PilotDeployment, market: PilotMarket, leverage: number) {
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const target = { address: deployment.launchpad, abi: pilotAbi, blockNumber } as const;
  const teamTarget = { ...target, abi: teamPilotAbi } as const;
  const binding = deployment.mode === "team"
    ? client.readContract({ ...teamTarget, functionName: "pilotCreators", args: [deployment.creator] }).then(tuple => [deployment.creator, ...tuple] as const)
    : Promise.all([
      client.readContract({ ...target, functionName: "pilotCreator" }),
      client.readContract({ ...target, functionName: "pilotVenueAccount" }),
      client.readContract({ ...target, functionName: "pilotInviteHash" }),
      client.readContract({ ...target, functionName: "pilotToken" }),
    ]);
  const strategyCheck = deployment.mode === "team"
    ? Promise.all([
      client.readContract({ ...teamTarget, functionName: "isMarketAllowed", args: [Number(market.id)] }),
      client.readContract({ ...teamTarget, functionName: "MAX_PILOT_LEVERAGE" }),
    ]).then(([allowed, maxLeverage]) => allowed && maxLeverage === teamPilotMaxLeverage && leverage <= maxLeverage)
    : matchesDeployedStrategy(market, leverage);
  const [[creator, venue, commitment, launched], expected, collateral, vault, fee, cap, paused, usingAllowedStrategy] = await Promise.all([
    binding,
    client.readContract({ ...target, functionName: "predictToken", args: [deployment.creator] }),
    client.readContract({ ...target, functionName: "quoteToken" }),
    client.readContract({ ...target, functionName: "strategyVault" }),
    client.readContract({ ...target, functionName: "quoteLaunchFee" }),
    client.readContract({ ...target, functionName: "MAX_PILOT_MARGIN" }),
    client.readContract({ ...target, functionName: "paused" }),
    strategyCheck,
  ]);
  if (!sameAddress(creator, deployment.creator) || !sameAddress(venue, deployment.venueAccount) ||
      !sameAddress(collateral, deployment.collateral) || !sameAddress(vault, deployment.vault) ||
      commitment.toLowerCase() !== deployment.inviteHash.toLowerCase() || cap !== BigInt(deployment.maxPilotMarginRaw)) {
    throw new Error("The mainnet contracts don’t match the verified pilot deployment.");
  }
  if (launched !== zeroAddress) throw new Error("This pilot has already launched. Refresh the page.");
  if (paused) throw new Error("This launchpad is paused.");
  if (!usingAllowedStrategy) throw new Error("This market or leverage is unavailable for live launch.");
  if (!sameAddress(expected, deployment.expectedToken) || fee > BigInt(deployment.maxLaunchFeeRaw)) {
    throw new Error("The predicted token or fee differs from the verified deployment record.");
  }
  return { creator, expected, collateral, fee, cap };
}

export default function StrategyPilotPage({ deployment: legacyDeployment, teamDeployment }: {
  deployment: PilotDeployment;
  teamDeployment: TeamPilotDeployment | null;
}) {
  const wallet = useAccount();
  const [teamBinding, setTeamBinding] = useState<PilotDeployment>();
  const [pendingTeamInvite, setPendingTeamInvite] = useState<Hex>();
  const deployment = teamBinding ?? legacyDeployment;
  const publicDeployment = teamDeployment ?? legacyDeployment;
  const client = usePublicClient({ chainId: publicDeployment.chainId });
  const { login } = useWalletAuth();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const [code, setCode] = useState("");
  const [access, setAccess] = useState<Access>();
  const catalog = useRisexMarkets(Boolean(access));
  const reportedMarkets = (catalog.data?.markets ?? []).flatMap((market): PilotMarket[] => {
    const venueLeverage = Math.floor(Number(market.maxLeverage));
    const maxLeverage = Math.min(venueLeverage, teamPilotMaxLeverage);
    return /^[1-9]\d{0,4}$/.test(market.id) && Number(market.id) < 32768 && market.active && market.unlocked && !market.postOnly && !market.reduceOnly && Number.isSafeInteger(venueLeverage) && maxLeverage >= 1
      ? [{ id: market.id, name: market.name, maxLeverage }]
      : [];
  });
  if (!catalog.data) reportedMarkets.push(pilotLaunchMarket);
  const allowedMarkets = useReadContract({
    address: teamDeployment?.launchpad, abi: teamPilotAbi, chainId: publicDeployment.chainId,
    functionName: "marketApprovals", args: [reportedMarkets.map(market => Number(market.id))],
    query: { enabled: Boolean(access && teamDeployment && reportedMarkets.length), staleTime: 15_000 },
  });
  const markets = teamDeployment ? reportedMarkets.filter((_, index) => allowedMarkets.data?.[index] === true) : reportedMarkets;
  const [invite, setInvite] = useState<Hex>();
  const [fields, setFields] = useState(emptyPilotDraft);
  const [artworkPreview, setArtworkPreview] = useState<string>();
  const [review, setReview] = useState<Review>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingKey = "curveball:pilot-launch:" + deployment.launchpad.toLowerCase() + (teamBinding ? ":" + deployment.creator.toLowerCase() : "");
  const [pending, setPending] = useState(() => storedPending(pendingKey));
  const [finished, setFinished] = useState(false);
  const sending = useRef(false);
  const upload = useRef<AbortController | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const { data: token, refetch, isError: tokenError } = useReadContract({
    address: deployment.launchpad, abi: pilotAbi, chainId: deployment.chainId, functionName: "pilotToken",
    query: { enabled: access === "creator" && !teamBinding },
  });
  const teamTokenLookup = useReadContract({
    address: deployment.launchpad, abi: teamPilotAbi, chainId: deployment.chainId, functionName: "pilotCreators",
    args: [deployment.creator], query: { enabled: Boolean(teamBinding) },
  });
  const onchainToken = teamBinding ? teamTokenLookup.data?.[2] : token;
  const launchedToken = finished ? deployment.expectedToken : onchainToken && onchainToken !== zeroAddress ? onchainToken : undefined;
  const feeQuote = useReadContract({
    address: publicDeployment.launchpad, abi: pilotAbi, chainId: publicDeployment.chainId, functionName: "quoteLaunchFee",
    query: { enabled: Boolean(access) },
  });
  const { data: launchedName } = useReadContract({
    address: launchedToken, abi: erc20Abi, chainId: deployment.chainId, functionName: "name",
    query: { enabled: Boolean(launchedToken) },
  });
  const canSignReview = access === "creator" && Boolean(review && (teamBinding || matchesDeployedStrategy(review.market, review.leverage)));
  const allowance = useReadContract({
    address: deployment.collateral, abi: erc20Abi, chainId: deployment.chainId, functionName: "allowance",
    args: [deployment.creator, deployment.launchpad], query: { enabled: canSignReview, retry: false },
  });
  const invitedWallet = sameAddress(wallet.address, deployment.creator);
  const showWalletChecks = canSignReview && invitedWallet && wallet.chainId === deployment.chainId;
  const collateralBalance = useReadContract({
    address: deployment.collateral, abi: erc20Abi, chainId: deployment.chainId, functionName: "balanceOf",
    args: [deployment.creator], query: { enabled: showWalletChecks, retry: false },
  });
  const gasBalance = useBalance({ address: deployment.creator, chainId: deployment.chainId, query: { enabled: showWalletChecks, retry: false } });
  const maxMarginRaw = BigInt(publicDeployment.maxPilotMarginRaw);
  const launchFee = review?.fee ?? feeQuote.data ?? BigInt(publicDeployment.maxLaunchFeeRaw);

  useEffect(() => () => upload.current?.abort(), []);
  const artwork = fields.metadataMode === "artwork" ? fields.artwork : null;
  useEffect(() => {
    if (!artwork) {
      setArtworkPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(artwork);
    setArtworkPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [artwork]);
  const reviewing = Boolean(review);
  useEffect(() => {
    if (reviewing) reviewHeading.current?.focus();
  }, [reviewing]);

  function rememberPending(value?: Pending) {
    setPending(value);
    try {
      if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
      else sessionStorage.removeItem(pendingKey);
    } catch { /* Confirmation still works during this visit. */ }
  }

  function unlock(event: FormEvent) {
    event.preventDefault();
    const candidate = code.trim();
    void run(async () => {
      if (teamDeployment && isCreatorInvite(candidate)) {
        setPendingTeamInvite(candidate);
      } else if (!teamDeployment && validPilotInvite(candidate, deployment.creator, deployment.inviteHash)) {
        setInvite(candidate);
        setAccess("creator");
      } else {
        if (!/^CBP-[A-F0-9]{32}$/i.test(candidate)) throw new Error("That invite code doesn’t match this pilot.");
        const response = await fetch(socialApiBaseUrl + "/v1/strategy/pilot/team-access", {
          method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: candidate }),
        }).catch(() => null);
        const result = await response?.json().catch(() => null);
        if (!response?.ok || result?.allowed !== true) throw new Error(result?.error || "Couldn’t check the invite code. Try again.");
        setAccess("team");
      }
      setCode("");
    });
  }

  function openTeamLaunch() {
    const creator = wallet.address;
    if (!teamDeployment || !pendingTeamInvite || !client || !creator || wallet.chainId !== teamDeployment.chainId) return;
    void run(async () => {
      const [config, expectedToken] = await Promise.all([
        client.readContract({ address: teamDeployment.launchpad, abi: teamPilotAbi, functionName: "pilotCreators", args: [creator] }),
        client.readContract({ address: teamDeployment.launchpad, abi: pilotAbi, functionName: "predictToken", args: [creator] }),
      ]);
      const [venueAccount, inviteHash] = config;
      if (venueAccount === zeroAddress || !validPilotInvite(pendingTeamInvite, creator, inviteHash)) {
        throw new Error("This invite does not match the connected creator wallet.");
      }
      if (!sameAddress(getAccount(wagmiConfig).address, creator)) throw new Error("Reconnect the creator wallet and try again.");
      setTeamBinding({ ...teamDeployment, creator, expectedToken, venueAccount, inviteHash });
      setPending(storedPending("curveball:pilot-launch:" + teamDeployment.launchpad.toLowerCase() + ":" + creator.toLowerCase()));
      setInvite(pendingTeamInvite);
      setPendingTeamInvite(undefined);
      setAccess("creator");
    });
  }

  async function run(action: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) {
      setStatus("");
      setError(cause instanceof Error ? cause.message : "This action could not be completed.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function reviewLaunch(event: FormEvent) {
    event.preventDefault();
    if (!access) return;
    void run(async () => {
      const market = markets.find(candidate => candidate.id === fields.marketId);
      const leverage = Number(fields.leverage);
      if (!market) throw new Error("Choose an available RISEx asset.");
      if (!Number.isSafeInteger(leverage) || leverage < 1 || leverage > market.maxLeverage) {
        throw new Error("Enter whole-number leverage from 1× to " + market.maxLeverage + "× for this market.");
      }
      const file = fields.metadataMode === "artwork" ? fields.artwork : null;
      const draft = pilotLaunchDraft({
        ...fields, uri: fields.metadataMode === "uri" ? fields.uri : "", artwork: file,
      }, maxMarginRaw);
      let fee = launchFee;
      if (access === "creator" && (teamBinding || matchesDeployedStrategy(market, leverage))) {
        if (!client) throw new Error("RISE Mainnet is temporarily unavailable. Try again.");
        setStatus("Checking RISE Mainnet launch conditions…");
        ({ fee } = await launchConditions(client, deployment, market, leverage));
      }
      setReview({ ...draft, fee, market, leverage });
      setStatus("");
    });
  }

  function publishArtwork() {
    const file = fields.artwork;
    if (!review || review.uri || !file || !invite || !showWalletChecks) return;
    void run(async () => {
      setStatus("Publishing artwork and metadata to IPFS…");
      const controller = new AbortController();
      upload.current = controller;
      try {
        const imageCid = await uploadArtworkImage(file, { signal: controller.signal });
        const uri = await publishTokenMetadata(imageCid, { name: review.name, symbol: review.symbol, bio: fields.bio, signal: controller.signal });
        setReview({ ...review, uri });
        setStatus("Metadata published. Review the URI before signing.");
      } finally {
        if (upload.current === controller) upload.current = null;
      }
    });
  }

  function submitLaunch() {
    if (!review?.uri || !invite || !client || !wallet.connector || !showWalletChecks || pending) return;
    const connector = wallet.connector;
    void run(async () => {
      setStatus("Rechecking the deployed contracts and token allowance…");
      const conditions = await launchConditions(client, deployment, review.market, review.leverage);
      if (conditions.fee !== review.fee || review.marginCap > conditions.cap) {
        setReview(undefined);
        throw new Error("The launch fee or cap changed. Review the launch again.");
      }
      const { creator: account, collateral, expected, fee } = conditions;
      const [balance, approved] = await Promise.all([
        client.readContract({ address: collateral, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
        client.readContract({ address: collateral, abi: erc20Abi, functionName: "allowance", args: [account, deployment.launchpad] }),
      ]);
      if (balance < fee) throw new Error("The creator wallet needs " + amount(fee) + " for the launch fee, plus ETH for gas.");
      const action = approved === fee ? "launch" : "approval";
      if ((allowance.data === fee) !== (action === "launch")) {
        await allowance.refetch();
        throw new Error("The allowance changed. Check the updated button before signing.");
      }
      const approvalRequest = {
        address: collateral, abi: erc20Abi, functionName: "approve", args: [deployment.launchpad, fee], account,
      } as const;
      const metadata = { name: review.name, symbol: review.symbol, uri: review.uri };
      const launch = teamBinding ? {
        mode: "team",
        request: {
          address: deployment.launchpad, abi: teamPilotAbi, functionName: "launchPilot", args: [
            metadata, expected, Number(review.market.id), review.side === "short", review.leverage, review.marginCap, fee, invite,
          ], account,
        },
      } as const : {
        mode: "legacy",
        request: {
          address: deployment.launchpad, abi: pilotAbi, functionName: "launchPilot", args: [
            metadata, expected, review.side === "short", review.marginCap, fee, invite,
          ], account,
        },
      } as const;
      try {
        if (action === "approval") {
          if (!(await client.simulateContract(approvalRequest)).result) throw new Error("Approval unavailable.");
        } else {
          const simulated = launch.mode === "team"
            ? await client.simulateContract(launch.request)
            : await client.simulateContract(launch.request);
          if (!sameAddress(simulated.result, expected)) throw new Error("Unexpected token.");
        }
      } catch {
        throw new Error("The transaction failed simulation. Check your balances, invite, and launch settings.");
      }
      const active = getAccount(wagmiConfig);
      if (!sameAddress(active.address, account) || active.connector?.uid !== connector.uid ||
          await connector.getChainId() !== deployment.chainId) throw new Error("Reconnect the creator wallet on RISE Mainnet.");
      setStatus(action === "approval" ? "Confirm the USDC.e approval in your wallet." : "Confirm the token launch in your wallet.");
      const walletRequest: { chainId: number; connector: typeof connector } = { chainId: deployment.chainId, connector };
      try {
        const hash = action === "approval"
          ? await writeContract(wagmiConfig, { ...approvalRequest, ...walletRequest })
          : launch.mode === "team"
            ? await writeContract(wagmiConfig, { ...launch.request, ...walletRequest })
            : await writeContract(wagmiConfig, { ...launch.request, ...walletRequest });
        rememberPending({ hash, action });
        setStatus("Transaction submitted. Check its confirmation to continue.");
      } catch {
        throw new Error("The wallet returned no transaction hash. Check its activity before retrying.");
      }
    });
  }

  function checkReceipt() {
    if (!client || !pending) return;
    void run(async () => {
      const receipt = await client.getTransactionReceipt({ hash: pending.hash }).catch(() => null);
      if (!receipt) {
        setStatus("Receipt pending. Check RISE Explorer before taking the next step.");
        return;
      }
      if (receipt.status !== "success") {
        rememberPending();
        throw new Error("The transaction reverted. Check the receipt before trying again.");
      }
      if (pending.action === "launch") {
        const confirmedToken = teamBinding ? (await client.readContract({
          address: deployment.launchpad, abi: teamPilotAbi, functionName: "pilotCreators", args: [deployment.creator], blockNumber: receipt.blockNumber,
        }))[2] : await client.readContract({
          address: deployment.launchpad, abi: pilotAbi, functionName: "pilotToken", blockNumber: receipt.blockNumber,
        });
        if (!sameAddress(confirmedToken, deployment.expectedToken)) {
          throw new Error("The receipt did not confirm the reviewed token. Check RISE Explorer.");
        }
        setFinished(true);
        setInvite(undefined);
        if (teamBinding) void teamTokenLookup.refetch();
        else void refetch();
      } else {
        await allowance.refetch();
      }
      rememberPending();
      setStatus(pending.action === "approval" ? "USDC.e approval confirmed. You can now sign the launch." : "");
    });
  }

  if (!access) {
    return (
      <main className="launch-page strategy-pilot-page">
        <div className="launch-layout strategy-pilot-layout">
          {pendingTeamInvite ? (
            <section className="strategy-pilot-panel" aria-label="Verify your creator wallet">
              <h2>Verify your creator wallet</h2>
              {!wallet.address ? <button className="primary-button" onClick={login}>Connect creator wallet</button>
                : wallet.chainId !== publicDeployment.chainId ? (
                  <button className="primary-button" disabled={switching} onClick={() => {
                    void switchChainAsync({ chainId: publicDeployment.chainId }).catch(() => setError("Switch to RISE Mainnet in your wallet and try again."));
                  }}>Switch to RISE Mainnet</button>
                ) : <button className="primary-button" disabled={busy || !client} onClick={openTeamLaunch}>{busy ? "Checking wallet…" : "Verify creator wallet"}</button>}
              <button className="strategy-pilot-edit" type="button" disabled={busy} onClick={() => { setPendingTeamInvite(undefined); setError(""); }}>Use another invite</button>
            </section>
          ) : <form className="launch-form strategy-pilot-panel" aria-label="Backed by Perp invite" onSubmit={unlock}>
            <label htmlFor="pilot-invite">Invite code</label>
            <input id="pilot-invite" type="password" autoComplete="off" spellCheck={false} maxLength={80} value={code}
              onChange={event => { setCode(event.target.value); setError(""); }}
              aria-invalid={Boolean(error)} aria-describedby={error ? "pilot-error" : undefined} required />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? "Checking code…" : "Continue"}</button>
          </form>}
          {error && <p id="pilot-error" className="strategy-pilot-feedback" role="alert">{error}</p>}
        </div>
      </main>
    );
  }

  const isCreator = access === "creator";
  const launchConfirmed = isCreator && launchedToken;
  const currentStep = launchConfirmed ? "launched" : review || (isCreator && pending) ? "review" : "setup";
  const feeCovered = review && collateralBalance.data !== undefined ? collateralBalance.data >= review.fee : undefined;
  const hasGas = gasBalance.data === undefined ? undefined : gasBalance.data.value > 0n;
  const needsFunds = feeCovered === false || hasGas === false;
  const selectedMarket = review?.market ?? markets.find(market => market.id === fields.marketId);
  const selectedLeverage = review?.leverage ?? Number(fields.leverage);
  const marketStatus = catalog.isPending || Boolean(teamDeployment && allowedMarkets.isPending && reportedMarkets.length) ? "Loading RISEx markets…"
    : teamDeployment && !markets.length ? "No approved markets are currently available."
    : catalog.isError && !catalog.data ? "RISEx catalog unavailable. Showing the deployed market."
    : catalog.isError || catalog.data?.stale ? "Showing the last reported RISEx market limits."
    : undefined;
  const steps = [
    { id: "setup", label: "Set up token" },
    { id: "review", label: isCreator ? "Review and sign" : "Review draft" },
    ...(isCreator ? [{ id: "launched", label: "Manage strategy" }] : []),
  ];

  return (
    <main className="strategy-pilot-page pilot-workspace-page">
      <div className="launch-layout strategy-pilot-layout pilot-workspace-layout">
        <header className="pilot-workspace-header">
          <h1>Set up a token with a dedicated perpetual strategy on RISEx.</h1>
          <ol className="pilot-workspace-steps" aria-label="Launch progress">
            {steps.map(step => (
              <li key={step.id} aria-current={currentStep === step.id ? "step" : undefined}>{step.label}</li>
            ))}
          </ol>
        </header>

        <div className="pilot-workspace-grid">
          <div className="pilot-workspace-main">
            {launchConfirmed ? (
              <section className="strategy-pilot-panel pilot-workspace-review">
                <h2>{(launchedName || review?.name || "Pilot token") + " is live"}</h2>
                <p>{teamBinding ? "The strategy can be activated after the operator verifies and registers this launch." : "Open the market or go to the pilot controls to fund and activate the strategy."}</p>
                <a className="primary-button" href={"/markets/" + launchedToken}>Open market</a>
                {!teamBinding && <a href="/admin/strategy/pilot">Manage pilot</a>}
                <a href={activeExplorerUrl + "/address/" + launchedToken}>View token on RISE Explorer</a>
              </section>
            ) : isCreator && pending ? (
              <section className="strategy-pilot-panel pilot-workspace-review">
                <h2>{pending.action === "approval" ? "Confirm launch fee approval" : "Confirm token launch"}</h2>
                <p>{pending.action === "approval" ? "Once the approval confirms, you can sign the token launch." : "Once the launch confirms, you can open the market and manage the strategy."}</p>
                <a href={activeExplorerUrl + "/tx/" + pending.hash} target="_blank" rel="noreferrer">View submitted transaction</a>
                <button className="primary-button" disabled={busy || !client} onClick={checkReceipt}>Check confirmation</button>
              </section>
            ) : review ? (
              <section className="strategy-pilot-panel pilot-workspace-review" aria-label={isCreator ? "Review pilot launch" : "Review preview draft"}>
                <h2 ref={reviewHeading} tabIndex={-1}>Review {review.name} <small>${review.symbol}</small></h2>
                <dl className="pilot-workspace-data">
                  <div><dt>Strategy</dt><dd>{review.market.name} · {review.leverage}× {review.side}</dd></div>
                  <div><dt>Margin cap</dt><dd>{amount(review.marginCap)}</dd></div>
                  <div><dt>Position size at cap</dt><dd>{amount(review.marginCap * BigInt(review.leverage))}</dd></div>
                  <div><dt>Launch fee</dt><dd>{amount(review.fee)} · plus gas</dd></div>
                  <div><dt>Initial token buy and fee allocation</dt><dd>0</dd></div>
                  <div><dt>Metadata</dt><dd>{review.uri || fields.artwork?.name}</dd></div>
                </dl>
                {canSignReview ? (
                  <div className="pilot-workspace-sign">
                    <h3>Wallet and transactions</h3>
                    {showWalletChecks && (
                      <dl className="pilot-workspace-data">
                        <div><dt>Creator USDC.e</dt><dd>{collateralBalance.data === undefined ? "Unavailable" : amount(collateralBalance.data)}</dd></div>
                        <div><dt>RISE ETH for gas</dt><dd>{hasGas === undefined ? "Unavailable" : hasGas ? "Balance available" : "Balance required"}</dd></div>
                      </dl>
                    )}
                    {feeCovered === false && <p role="status">Add {amount(review.fee)} for the launch fee. The cap is funded separately after launch.</p>}
                    {hasGas === false && <p role="status">Add ETH on RISE Mainnet to pay for gas.</p>}
                    {showWalletChecks && needsFunds && (
                      <button className="strategy-pilot-edit" type="button" disabled={collateralBalance.isFetching || gasBalance.isFetching} onClick={() => {
                        void collateralBalance.refetch();
                        void gasBalance.refetch();
                      }}>Refresh wallet balances</button>
                    )}
                    {!wallet.address ? (
                      <button className="primary-button" onClick={login}>Connect creator wallet</button>
                    ) : !invitedWallet ? (
                      <p>Switch to the creator wallet shown under Pilot details.</p>
                    ) : wallet.chainId !== deployment.chainId ? (
                      <button className="primary-button" disabled={switching} onClick={() => {
                        setError("");
                        void switchChainAsync({ chainId: deployment.chainId }).catch(() => setError("Switch to RISE Mainnet in your wallet and try again."));
                      }}>Switch to RISE Mainnet</button>
                    ) : !review.uri ? (
                      <button className="primary-button" disabled={busy} onClick={publishArtwork}>Publish artwork and metadata</button>
                    ) : allowance.isError ? (
                      <button className="primary-button" disabled={allowance.isFetching} onClick={() => void allowance.refetch()}>Retry allowance check</button>
                    ) : (
                      <>
                        <p>{allowance.data === review.fee ? "Fee allowance is ready. Sign the token launch in your wallet." : "Approve the exact launch fee first, then sign a separate launch transaction."}</p>
                        <button className="primary-button" disabled={busy || !client || allowance.isPending || needsFunds} onClick={submitLaunch}>
                          {allowance.data === review.fee ? "Sign launch in wallet" : "Approve launch fee in wallet"}
                        </button>
                      </>
                    )}
                  </div>
                ) : isCreator ? <p>This strategy is a draft. The current launchpad can sign BTC/USDC at 1×.</p>
                  : <p>This draft stays in your browser.</p>}
                <button className="strategy-pilot-edit" type="button" disabled={busy} onClick={() => { setReview(undefined); setError(""); setStatus(""); }}>{isCreator ? "Edit launch details" : "Edit draft"}</button>
              </section>
            ) : (
              <form className="launch-form strategy-pilot-panel pilot-workspace-form" onSubmit={reviewLaunch} aria-label="Set up token launch">
                <PilotLaunchFields value={fields} onChange={setFields} disabled={busy} maxMarginRaw={maxMarginRaw} markets={markets}
                  marketStatus={marketStatus} catalog={catalog.data} artworkPreview={artworkPreview} />
                <div className="launch-form-actions">
                  <button className="launch-button" type="submit" disabled={busy}>{isCreator ? "Review launch" : "Review preview draft"} <ArrowIcon /></button>
                </div>
              </form>
            )}
            {tokenError && !error && <p className="strategy-pilot-feedback" role="status">The launch status could not be read from RISE Mainnet.</p>}
            {error && <p id="pilot-error" className="strategy-pilot-feedback" role="alert">{error}</p>}
            {status && <p className="strategy-pilot-feedback" role="status">{status}</p>}
          </div>

          <aside className="pilot-workspace-sidebar" aria-label="Strategy details">
            <section className="strategy-pilot-panel pilot-workspace-overview">
              <h2>Launch details</h2>
              {!launchConfirmed && <StrategyTokenIdentity name={fields.name} symbol={fields.symbol} imageUrl={artworkPreview} />}
              <dl className="pilot-workspace-data">
                <div><dt>Asset</dt><dd>{selectedMarket?.name ?? "Choose an asset"}</dd></div>
                <div><dt>Leverage</dt><dd>{selectedMarket && Number.isSafeInteger(selectedLeverage) && selectedLeverage >= 1 && selectedLeverage <= selectedMarket.maxLeverage ? selectedLeverage + "×" : "—"}</dd></div>
                <div><dt>{feeQuote.data !== undefined || canSignReview ? "Launch fee" : "Configured launch fee cap"}</dt><dd>{amount(launchFee)} · plus gas</dd></div>
                <div><dt>Maximum margin</dt><dd>{amount(maxMarginRaw)}</dd></div>
              </dl>
              <details className="pilot-workspace-details">
                <summary>Wallets and contracts</summary>
                <dl className="pilot-workspace-addresses">
                  {[["Vault", publicDeployment.vault], ["Launchpad", publicDeployment.launchpad],
                    ...(!teamDeployment || teamBinding ? [["Creator wallet", deployment.creator], ["Dedicated RISEx wallet", deployment.venueAccount], ["Predicted token", deployment.expectedToken]] : [])].map(([label, address]) => (
                    <div key={label}><dt>{label}</dt><dd><a href={activeExplorerUrl + "/address/" + address} target="_blank" rel="noreferrer">{address}</a></dd></div>
                  ))}
                </dl>
              </details>
              <details className="pilot-workspace-details">
                <summary>What happens after launch?</summary>
                <p>The operator funds the vault and manages the position in the dedicated RISEx wallet. On exit, recovered collateral goes back to the vault. Realized profit first covers prior losses, then contributes to buybacks.</p>
              </details>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
