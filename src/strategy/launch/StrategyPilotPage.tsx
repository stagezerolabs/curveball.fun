import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { getAccount, writeContract } from "@wagmi/core";
import { formatUnits, zeroAddress, type Hash, type Hex, type PublicClient } from "viem";
import { useAccount, usePublicClient, useReadContract, useSwitchChain } from "wagmi";
import { useWalletAuth } from "../../lib/useWalletAuth";
import { getWalletSession } from "../../lib/walletSession";
import { readableError } from "../../lib/errors";
import { ArrowIcon } from "../../components/ArrowIcon";
import { ActionNotice } from "../../components/ActionToast";
import { activeExplorerUrl, wagmiConfig } from "../../lib/web3";
import { publishTokenMetadata, uploadArtworkImage } from "../../lib/artworkUpload";
import { erc20Abi } from "../../sdk/contracts";
import { socialApiBaseUrl } from "../../social/config";
import { useSocialAuth } from "../../social/useSocialAuth";
import { useRisexMarkets } from "../useRisexMarkets";
import PilotManagementPage from "../management/PilotManagementPage";
import { isCreatorInvite, pilotAbi, pilotLaunchMarket, teamPilotAbi, teamPilotMaxLeverage, validPilotInvite, type PilotDeployment, type PilotMarket, type TeamPilotDeployment } from "./pilotPlan";
import { pilotLaunchDraft } from "./pilotLaunchDraft";
import { emptyPilotDraft, PilotLaunchFields } from "./PilotLaunchFields";
import { StrategyTokenIdentity } from "./StrategyTokenPreview";
import "./strategyPilot.css";

type Pending = { hash: Hash; action: "approval" | "launch" };
type Review = ReturnType<typeof pilotLaunchDraft> & { fee: bigint; market: PilotMarket; leverage: number };
type Access = "team" | "creator";
type ImageUpload = { file: File; cid: string } | { file: File; error: string };

const sameAddress = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
const amount = (value: bigint) => formatUnits(value, 6) + " USDC.e";
const matchesDeployedStrategy = (market: PilotMarket, leverage: number) => market.id === pilotLaunchMarket.id && market.name === pilotLaunchMarket.name && leverage === pilotLaunchMarket.maxLeverage;

function rememberInvite(key: string, code?: string) {
  try {
    if (code) sessionStorage.setItem(key, code);
    else sessionStorage.removeItem(key);
  }
  catch { /* The invite still works without browser storage. */ }
}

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
  const inviteKey = `curveball:pilot-invite:${publicDeployment.chainId}:${publicDeployment.launchpad.toLowerCase()}`;
  const client = usePublicClient({ chainId: publicDeployment.chainId });
  const { login } = useWalletAuth();
  const { ensureAuthenticated } = useSocialAuth();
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
  const [imageUpload, setImageUpload] = useState<ImageUpload>();
  const [imageRetry, setImageRetry] = useState(0);
  const [review, setReview] = useState<Review>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const clearStatus = useCallback(() => setStatus(""), []);
  const clearError = useCallback(() => setError(""), []);
  const [busy, setBusy] = useState(false);
  const pendingKey = "curveball:pilot-launch:" + deployment.launchpad.toLowerCase() + (teamBinding ? ":" + deployment.creator.toLowerCase() : "");
  const [pending, setPending] = useState(() => storedPending(pendingKey));
  const [finished, setFinished] = useState(false);
  const [showManagement, setShowManagement] = useState(false);
  const [walletDialogOpen, setWalletDialogOpen] = useState(false);
  const sending = useRef(false);
  const teamCode = useRef<string>();
  const upload = useRef<AbortController | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const { data: token, refetch, isError: tokenError } = useReadContract({
    address: deployment.launchpad, abi: pilotAbi, chainId: deployment.chainId, functionName: "pilotToken",
    query: { enabled: !teamBinding && (access === "creator" || (access === "team" && !teamDeployment && sameAddress(wallet.address, deployment.creator))) },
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
  const creatorCanSign = canSignReview && invitedWallet && wallet.chainId === deployment.chainId;
  const maxMarginRaw = BigInt(publicDeployment.maxPilotMarginRaw);
  const launchFee = review?.fee ?? feeQuote.data ?? BigInt(publicDeployment.maxLaunchFeeRaw);

  useEffect(() => () => upload.current?.abort(), []);
  const artwork = fields.artwork;
  const currentImageUpload = imageUpload?.file === artwork ? imageUpload : undefined;
  const imageCid = currentImageUpload && "cid" in currentImageUpload ? currentImageUpload.cid : undefined;
  const imageError = currentImageUpload && "error" in currentImageUpload ? currentImageUpload.error : undefined;
  const imageUploading = Boolean(artwork && !currentImageUpload);
  useEffect(() => {
    if (!artwork) {
      setArtworkPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(artwork);
    setArtworkPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [artwork]);
  useEffect(() => {
    if (!artwork) return;
    const controller = new AbortController();
    void uploadArtworkImage(artwork, { signal: controller.signal }).then(cid => {
      if (!controller.signal.aborted) setImageUpload({ file: artwork, cid });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setImageUpload({ file: artwork, error: cause instanceof Error ? cause.message : "Image upload failed." });
      }
    });
    return () => controller.abort();
  }, [artwork, imageRetry]);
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

  const run = useCallback(async (action: () => Promise<void>) => {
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
  }, []);

  const unlockInvite = useCallback((candidate: string) => {
    void run(async () => {
      if (teamDeployment && isCreatorInvite(candidate)) {
        setPendingTeamInvite(candidate);
        setCode("");
        return;
      } else if (!teamDeployment && validPilotInvite(candidate, legacyDeployment.creator, legacyDeployment.inviteHash)) {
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
        teamCode.current = candidate;
        setAccess("team");
      }
      rememberInvite(inviteKey, candidate);
      setCode("");
    });
  }, [inviteKey, legacyDeployment, run, teamDeployment]);

  useEffect(() => {
    let saved: string | null;
    try { saved = sessionStorage.getItem(inviteKey); }
    catch { return; }
    if (saved) unlockInvite(saved);
  }, [inviteKey, unlockInvite]);

  function unlock(event: FormEvent) {
    event.preventDefault();
    unlockInvite(code.trim());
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
      rememberInvite(inviteKey, pendingTeamInvite);
      setInvite(pendingTeamInvite);
      setPendingTeamInvite(undefined);
      setAccess("creator");
    });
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
      if (!fields.artwork) throw new Error("Choose token artwork before reviewing the launch.");
      if (!imageCid) throw new Error(imageError || "Wait for the image to finish uploading.");
      const draft = pilotLaunchDraft({ ...fields, uri: "" }, maxMarginRaw);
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

  function switchReviewToLivePilot() {
    if (!review || teamBinding) return;
    const market = pilotLaunchMarket;
    const leverage = market.maxLeverage;
    setFields(current => ({ ...current, marketId: market.id, leverage: String(leverage) }));
    setReview(current => current ? { ...current, market, leverage } : current);
    setError("");
    setStatus("Review updated to BTC/USDC at 1× for the deployed pilot. Your token details and margin cap are unchanged.");
  }

  function authorizeLaunch() {
    const acceptedCode = teamCode.current;
    if (!client || !review || teamDeployment || !acceptedCode || !invitedWallet) return;
    void run(async () => {
      const creator = await ensureAuthenticated();
      const session = getWalletSession(creator);
      if (!session || !sameAddress(creator, deployment.creator)) throw new Error("Sign in with the pilot creator wallet.");
      const response = await fetch(`${socialApiBaseUrl}/v1/strategy/pilot/authorize-launch`, {
        method: "POST", credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}`, "X-Curveball-Wallet-Address": creator },
        body: JSON.stringify({ code: acceptedCode }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Couldn’t authorize the launch. Try again.");
      if (!validPilotInvite(payload?.invite, deployment.creator, deployment.inviteHash)) throw new Error("The server’s launch authorization doesn’t match the deployed pilot.");
      const conditions = await launchConditions(client, deployment, review.market, review.leverage);
      if (!sameAddress(getAccount(wagmiConfig).address, creator)) throw new Error("Reconnect the pilot creator wallet and try again.");
      setInvite(payload.invite);
      setReview({ ...review, fee: conditions.fee });
      setAccess("creator");
      setWalletDialogOpen(true);
    });
  }

  function submitLaunch() {
    if (!review || !imageCid || !invite || !client || !wallet.connector || !creatorCanSign || pending) {
      setStatus("");
      setError("Check your launch setup and reconnect the creator wallet on RISE Mainnet.");
      return;
    }
    const connector = wallet.connector;
    void run(async () => {
      setStatus("Preparing your wallet request…");
      const conditions = await launchConditions(client, deployment, review.market, review.leverage);
      if (conditions.fee !== review.fee || review.marginCap > conditions.cap) {
        setReview(undefined);
        throw new Error("The launch fee or cap changed. Review the launch again.");
      }
      const { creator: account, collateral, expected, fee } = conditions;
      const approved = await client.readContract({
        address: collateral, abi: erc20Abi, functionName: "allowance", args: [account, deployment.launchpad],
      });
      const action = approved === fee ? "launch" : "approval";
      if ((allowance.data === fee) !== (action === "launch")) {
        await allowance.refetch();
        throw new Error("The allowance changed. Check the updated button before signing.");
      }
      const approvalRequest = {
        address: collateral, abi: erc20Abi, functionName: "approve", args: [deployment.launchpad, fee], account,
      } as const;
      let uri = review.uri;
      if (action === "launch" && !uri) {
        setStatus("Preparing token metadata…");
        const controller = new AbortController();
        upload.current = controller;
        try {
          uri = await publishTokenMetadata(imageCid, { name: review.name, symbol: review.symbol, bio: fields.bio, signal: controller.signal });
          if (controller.signal.aborted) return;
          setReview({ ...review, uri });
        } finally {
          if (upload.current === controller) upload.current = null;
        }
      }
      const metadata = { name: review.name, symbol: review.symbol, uri };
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
      } catch (cause) {
        if (readableError(cause) === "Request cancelled in your wallet.") throw new Error("Request cancelled in your wallet. You can try again.");
        if (action === "launch" && cause instanceof Error && /transfer amount exceeds balance/i.test(cause.message)) {
          throw new Error(`Your creator wallet needs ${amount(fee)} on RISE Mainnet to pay the launch fee.`);
        }
        throw new Error("The wallet didn’t return a transaction hash. Check its activity before retrying.");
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
              <button className="strategy-pilot-edit" type="button" disabled={busy} onClick={() => {
                rememberInvite(inviteKey);
                setPendingTeamInvite(undefined);
                setError("");
              }}>Use another invite</button>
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
  const launchConfirmed = (isCreator || (access === "team" && !teamDeployment && invitedWallet)) && launchedToken;
  const walletDialogVisible = canSignReview && walletDialogOpen && !launchConfirmed;
  if (launchConfirmed && showManagement) {
    return <PilotManagementPage deployment={deployment} onBack={() => setShowManagement(false)} />;
  }
  const currentStep = launchConfirmed ? "launched" : review || (isCreator && pending) ? "review" : "setup";
  const feeApproved = review?.fee !== undefined && allowance.data === review.fee;
  const selectedMarket = review?.market ?? markets.find(market => market.id === fields.marketId);
  const selectedLeverage = review?.leverage ?? Number(fields.leverage);
  const marketStatus = catalog.isPending || Boolean(teamDeployment && allowedMarkets.isPending && reportedMarkets.length) ? "Loading RISEx markets…"
    : teamDeployment && !markets.length ? "No approved markets are currently available."
    : catalog.isError && !catalog.data ? "RISEx catalog unavailable. Showing the deployed market."
    : catalog.isError || catalog.data?.stale ? "Showing the last reported RISEx market limits."
    : undefined;
  const steps = [
    { id: "setup", label: "Set up token" },
    { id: "review", label: isCreator ? "Review and sign" : "Launch review" },
    ...(isCreator ? [{ id: "launched", label: "Manage strategy" }] : []),
  ];

  return (
    <main className="strategy-pilot-page pilot-workspace-page">
      <div className="launch-layout strategy-pilot-layout pilot-workspace-layout">
        <header className="pilot-workspace-header">
          <h1>Launch with a perp strategy</h1>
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
                <p>{teamBinding ? "The strategy can be activated after the operator verifies and registers this launch." : "Fund the strategy in pilot controls, then use the dedicated wallet to submit the BTC/USDC order on RISEx."}</p>
                {!teamBinding && <button className="primary-button" type="button" onClick={() => setShowManagement(true)}>Fund strategy and open position</button>}
                <a className={teamBinding ? "primary-button" : undefined} href={"/markets/" + launchedToken}>Open token market</a>
                <a href={activeExplorerUrl + "/address/" + launchedToken}>View token on RISE Explorer</a>
              </section>
            ) : isCreator && pending && !review ? (
              <section className="strategy-pilot-panel pilot-workspace-review">
                <h2>{pending.action === "approval" ? "Confirm launch fee approval" : "Confirm token launch"}</h2>
                <p>{pending.action === "approval" ? "Once the approval confirms, you can sign the token launch." : "Once the launch confirms, you can open the market and manage the strategy."}</p>
                <a href={activeExplorerUrl + "/tx/" + pending.hash} target="_blank" rel="noreferrer">View submitted transaction</a>
                <button className="primary-button" disabled={busy || !client} onClick={checkReceipt}>Check confirmation</button>
              </section>
            ) : review ? (
              <section className="strategy-pilot-panel pilot-workspace-review" aria-label="Launch review">
                <button className="pilot-review-edit" type="button" disabled={busy} onClick={() => { setReview(undefined); setError(""); setStatus(""); }}>
                  <ArrowIcon direction="left" /> Edit launch details
                </button>
                <h2 ref={reviewHeading} tabIndex={-1}>Review {review.name} <small>${review.symbol}</small></h2>
                <dl className="pilot-workspace-data">
                  <div><dt>Strategy</dt><dd>{review.market.name} · {review.leverage}× {review.side}</dd></div>
                  <div><dt>Margin cap</dt><dd>{amount(review.marginCap)}</dd></div>
                  <div><dt>Position size at cap</dt><dd>{amount(review.marginCap * BigInt(review.leverage))}</dd></div>
                  <div><dt>Launch fee</dt><dd>{amount(review.fee)} · plus gas</dd></div>
                  <div><dt>Initial token buy and fee allocation</dt><dd>0</dd></div>
                </dl>
                {canSignReview ? (
                  <Dialog.Root open={walletDialogVisible} onOpenChange={open => {
                    if (!busy) setWalletDialogOpen(open);
                  }}>
                    <Dialog.Trigger className="primary-button">{pending ? "View transaction status" : "Continue to wallet"}</Dialog.Trigger>
                    <Dialog.Portal>
                      <Dialog.Backdrop className="launch-modal-backdrop" />
                      <Dialog.Popup className="launch-modal dismissible pilot-wallet-dialog">
                        <Dialog.Close type="button" className="launch-modal-close" aria-label="Close wallet dialog" disabled={busy}>×</Dialog.Close>
                          <Dialog.Title>Confirm launch</Dialog.Title>
                          <dl className="launch-fee-review-amounts pilot-wallet-cost">
                            <div><dt>Launch fee</dt><dd>{amount(review.fee)} + gas</dd></div>
                          </dl>
                          {pending ? (
                            <>
                              <p>{pending.action === "approval" ? "Confirm the fee approval before signing the launch." : "Check the launch transaction before funding the strategy."}</p>
                              <a href={activeExplorerUrl + "/tx/" + pending.hash} target="_blank" rel="noreferrer">View transaction</a>
                              <button className="primary-button" type="button" disabled={busy || !client} onClick={checkReceipt}>Check confirmation</button>
                            </>
                          ) : !wallet.address ? (
                            <button className="primary-button" onClick={login}>Connect creator wallet</button>
                          ) : !invitedWallet ? (
                            <p>Switch to the creator wallet shown under Wallets and contracts.</p>
                          ) : wallet.chainId !== deployment.chainId ? (
                            <button className="primary-button" disabled={switching} onClick={() => {
                              setError("");
                              void switchChainAsync({ chainId: deployment.chainId }).catch(() => setError("Switch to RISE Mainnet in your wallet and try again."));
                            }}>Switch to RISE Mainnet</button>
                          ) : allowance.isError ? (
                            <button className="primary-button" disabled={allowance.isFetching} onClick={() => void allowance.refetch()}>Retry allowance check</button>
                          ) : allowance.isPending ? (
                            <p role="status">Checking launch fee approval…</p>
                          ) : (
                            <>
                              <p>{feeApproved ? "Step 2 of 2 · Sign the token launch" : "Step 1 of 2 · Approve the launch fee"}</p>
                              <button className="primary-button" type="button" disabled={busy || !client} aria-busy={busy} onClick={submitLaunch}>
                                {busy ? "Waiting for confirmation…" : feeApproved ? "Sign launch in wallet" : "Approve launch fee in wallet"}
                              </button>
                            </>
                          )}
                        <span className="visually-hidden" role="alert">{error}</span>
                        <span className="visually-hidden" role="status">{error ? "" : status}</span>
                      </Dialog.Popup>
                      {(error || status) && (
                        <div className="toast-stack pilot-wallet-toasts" aria-hidden="true">
                          <ActionNotice key={error || status} message={error || status} error={Boolean(error)} onDone={error ? clearError : clearStatus} />
                        </div>
                      )}
                    </Dialog.Portal>
                  </Dialog.Root>
                ) : !teamDeployment ? (
                  <div className="pilot-workspace-sign">
                    {!wallet.address ? <button className="primary-button" type="button" onClick={login}>Connect creator wallet</button>
                      : !invitedWallet ? <p>Switch to the designated creator wallet to launch.</p>
                      : !matchesDeployedStrategy(review.market, review.leverage) ? <>
                        <p>The deployed pilot supports BTC/USDC at 1×.</p>
                        <button className="primary-button" type="button" disabled={busy} onClick={switchReviewToLivePilot}>Use BTC/USDC at 1×</button>
                      </> : <button className="primary-button" type="button" disabled={busy || !client} onClick={authorizeLaunch}>Continue to launch</button>}
                  </div>
                ) : null}
              </section>
            ) : (
              <form className="launch-form strategy-pilot-panel pilot-workspace-form" onSubmit={reviewLaunch} aria-label="Set up token launch">
                <PilotLaunchFields value={fields} onChange={setFields} disabled={busy} maxMarginRaw={maxMarginRaw} markets={markets}
                  marketStatus={marketStatus} catalog={catalog.data} artworkPreview={artworkPreview}
                  imageUploading={imageUploading} imageError={imageError} onRetryImage={() => {
                    setImageUpload(undefined);
                    setImageRetry(current => current + 1);
                  }} />
                <div className="launch-form-actions">
                  <button className="launch-button" type="submit" disabled={busy || imageUploading}>Review launch <ArrowIcon /></button>
                </div>
              </form>
            )}
            {tokenError && !error && <p className="strategy-pilot-feedback" role="status">The launch status could not be read from RISE Mainnet.</p>}
            {error && !walletDialogVisible && <p id="pilot-error" className="strategy-pilot-feedback" role="alert">{error}</p>}
            {status && !walletDialogVisible && <p className="strategy-pilot-feedback" role="status">{status}</p>}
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
