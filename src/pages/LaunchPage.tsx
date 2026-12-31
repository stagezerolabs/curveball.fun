import "./launchQuote.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { useWalletAuth } from "../lib/useWalletAuth";
import { ArrowIcon, InlineArrow } from "../components/ArrowIcon";
import { quoteAssets } from "../components/PaymentCurrencySelect";
import { LaunchPreview } from "../components/LaunchPreview";
import { UsdAmount } from "../components/UsdAmount";
import RubberSegment from "../components/RubberSegment";
import { useStore } from "../app/useStore.js";
import { useAccount, useBalance, useReadContract } from "wagmi";
import { formatEther, formatUnits, parseAbi } from "viem";
import { curveLaunchpadAbi, erc20Abi } from "../sdk/contracts";
import { maximumLaunchFee } from "../sdk/curveballSdk";
import {
  activeChainId,
  activeExplorerUrl,
  launchpadAddress as wethLaunchpadAddress,
  usdcLaunchpadAddress,
} from "../lib/web3";
import {
  canSubmitLaunch,
  firstBuySpendCap,
  initialBuyFromAvailableBalance,
  launchFundingState,
  LAUNCH_GAS_RESERVE,
  USDC_LAUNCH_ENABLED,
  percentToBps,
  type InitialBuyPercent,
} from "../lib/launchForm";
import { formatSignificantAmount } from "../lib/format.js";
import { publishTokenMetadata, uploadArtworkImage } from "../lib/artworkUpload";
import { normalizeLaunchDetails } from "../lib/launchDetails.js";
import { parsePaymentAmount } from "../lib/stablecoinTrading";
import type { Navigate } from "../types";

type LaunchPhase =
  | "preparing"
  | "wrapWallet"
  | "wrapConfirming"
  | "approveWallet"
  | "approveConfirming"
  | "wallet"
  | "confirming"
  | "pending"
  | "success"
  | "error";
type LaunchProgress = {
  phase: LaunchPhase;
  hash: string | null;
  error: string;
} | null;
type ImageUpload = {
  file: File;
  status: "uploading" | "ready" | "error";
  cid?: string;
  error?: string;
};
type MetadataUpload = {
  file: File;
  detailsKey: string;
  status: "publishing" | "ready" | "error";
  uri?: string;
  error?: string;
};

const phaseCopy: Record<
  Exclude<LaunchPhase, "error">,
  { title: string; detail: string }
> = {
  preparing: {
    title: "Preparing launch",
    detail: "Checking details and network.",
  },
  wrapWallet: {
    title: "Wrap ETH",
    detail: "Confirm the deposit in your wallet.",
  },
  wrapConfirming: {
    title: "Wrapping ETH",
    detail: "Waiting for network confirmation.",
  },
  approveWallet: {
    title: "Approve WETH",
    detail: "Confirm the allowance in your wallet.",
  },
  approveConfirming: {
    title: "Approving WETH",
    detail: "Waiting for network confirmation.",
  },
  wallet: {
    title: "Confirm launch",
    detail: "Review and confirm in your wallet.",
  },
  confirming: {
    title: "Launch submitted",
    detail:
      "Your wallet submitted the launch transaction. Waiting for a network receipt.",
  },
  pending: {
    title: "Confirmation taking longer",
    detail:
      "RISE has not returned a receipt for this transaction. Check it in the explorer before trying the launch again.",
  },
  success: { title: "Token launched", detail: "Opening markets…" },
};

function sliderFill(value: string, max: number): React.CSSProperties {
  const fill = max > 0 ? (Number(value) / max) * 100 : 0;
  return {
    "--range-fill": `${Math.max(0, Math.min(100, fill))}%`,
  } as React.CSSProperties;
}

const usdcFeeAbi = parseAbi(["function LAUNCH_FEE() view returns (uint256)"]);

export function LaunchPage({ navigate }: { navigate: Navigate }) {
  const [nowSeconds, setNowSeconds] = useState(() =>
    Math.floor(Date.now() / 1_000),
  );
  useEffect(() => {
    const timer = window.setInterval(
      () => setNowSeconds(Math.floor(Date.now() / 1_000)),
      5_000,
    );
    return () => window.clearInterval(timer);
  }, []);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const firstBuyInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const feeReviewConfirmed = useRef(false);
  const reviewedFeeCap = useRef<bigint | null>(null);
  const reviewedLaunchFee = useRef<bigint | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftSymbol, setDraftSymbol] = useState("");
  const [draftBio, setDraftBio] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftWebsite, setDraftWebsite] = useState("");
  const [draftXUrl, setDraftXUrl] = useState("");
  const [draftTelegramUrl, setDraftTelegramUrl] = useState("");
  const [draftDiscordUrl, setDraftDiscordUrl] = useState("");
  const [draftTaxPercent, setDraftTaxPercent] = useState("0");
  const [selectedBuyPercent, setSelectedBuyPercent] = useState<
    InitialBuyPercent | "custom"
  >(0);
  const [draftInitialBuy, setDraftInitialBuy] = useState("0");
  const [feeReviewOpen, setFeeReviewOpen] = useState(false);
  const [draftImageUrl, setDraftImageUrl] = useState<string>();
  const [artworkFile, setArtworkFile] = useState<File | null>(null);
  const [imageUpload, setImageUpload] = useState<ImageUpload | null>(null);
  const [metadataUpload, setMetadataUpload] = useState<MetadataUpload | null>(
    null,
  );
  const [imageRetry, setImageRetry] = useState(0);
  const metadataController = useRef<AbortController | null>(null);
  const submittingMetadata = useRef(false);
  const [imageError, setImageError] = useState("");
  const { address } = useAccount();
  const { ready: walletReady, authenticated, login } = useWalletAuth();
  const [usdcSelected, setUsesUsdc] = useState(false);
  const usdcLaunchAvailable = USDC_LAUNCH_ENABLED && Boolean(usdcLaunchpadAddress);
  const usesUsdc = usdcLaunchAvailable && usdcSelected;
  const launchpadAddress = usesUsdc ? usdcLaunchpadAddress : wethLaunchpadAddress;
  const quoteDecimals = usesUsdc ? 6 : 18;
  const quoteSymbol = usesUsdc ? "USDC.e" : "WETH";
  const displayQuote = (amount: bigint) =>
    formatSignificantAmount(Number(formatUnits(amount, quoteDecimals)));
  const launchpadRead = {
    address: launchpadAddress ?? undefined,
    abi: curveLaunchpadAbi,
    chainId: activeChainId,
    query: { enabled: Boolean(launchpadAddress) },
  } as const;
  const { data: tokenSupply, isError: supplyError } = useReadContract({
    ...launchpadRead,
    functionName: "SUPPLY",
  });
  const { data: curveSupply } = useReadContract({
    ...launchpadRead,
    functionName: "CURVE_SUPPLY",
  });
  const { data: walletCapBps } = useReadContract({
    ...launchpadRead,
    functionName: "walletCapBps",
  });
  const { data: feeDefaults, isError: feeDefaultsError } = useReadContract({
    ...launchpadRead,
    functionName: "feeDefaults",
  });
  const { data: paused } = useReadContract({
    ...launchpadRead,
    functionName: "paused",
  });
  const {
    data: oracleQuote,
    isError: oracleQuoteError,
    isFetching: oracleQuoteFetching,
  } = useReadContract({
    ...launchpadRead,
    functionName: "quoteLaunchFee",
    query: {
      enabled: Boolean(launchpadAddress && !usesUsdc),
      refetchInterval: 10_000,
    },
  });
  const fixedFee = useReadContract({
    ...launchpadRead,
    abi: usdcFeeAbi,
    functionName: "LAUNCH_FEE",
    query: { enabled: Boolean(launchpadAddress && usesUsdc) },
  });
  const { data: graduationTarget } = useReadContract({
    ...launchpadRead,
    functionName: "graduationTarget",
  });
  const { data: quoteToken } = useReadContract({
    ...launchpadRead,
    functionName: "quoteToken",
  });
  const { data: wethBalance, isError: wethBalanceError } = useReadContract({
    address: quoteToken ?? undefined,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: activeChainId,
    query: {
      enabled: Boolean(quoteToken && address),
      refetchInterval: 15_000,
    },
  });
  const { data: nativeBalance, isError: nativeBalanceError } = useBalance({
    address,
    chainId: activeChainId,
    query: { enabled: Boolean(address), refetchInterval: 15_000 },
  });
  const quoteTimestamp = !usesUsdc && oracleQuote
    ? Number(oracleQuote[2] / 1_000_000_000n)
    : undefined;
  const quoteTooOld =
    quoteTimestamp !== undefined &&
    (quoteTimestamp > nowSeconds || nowSeconds - quoteTimestamp > 1770);
  const launchFee =
    usesUsdc ? fixedFee.data : quoteTooOld || oracleQuoteError ? undefined : oracleQuote?.[0];
  const launchFeeCap =
    launchFee === undefined ? undefined : usesUsdc ? launchFee : maximumLaunchFee(launchFee);
  const reviewQuoteReady = launchFeeCap !== undefined && !(usesUsdc ? fixedFee.isFetching : oracleQuoteFetching);
  const launchFeeError = usesUsdc ? fixedFee.isError : oracleQuoteError;
  const buybackShareBps = feeDefaults?.[2];
  const creatorTaxCapBps = feeDefaults?.[3];
  // The guardian's pause stops new launches (and buys); nothing else gates who may launch.
  const canCreate = Boolean(address) && paused === false;
  const {
    createToken: create,
    isPending,
    launchProgress,
    clearLaunchProgress,
  } = useStore() as {
    createToken: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
    isPending: boolean;
    launchProgress: LaunchProgress;
    clearLaunchProgress: () => void;
  };
  useEffect(() => {
    if (launchProgress) dialogHeading.current?.focus();
  }, [launchProgress?.phase]);
  useEffect(
    () => () => {
      if (draftImageUrl) URL.revokeObjectURL(draftImageUrl);
    },
    [draftImageUrl],
  );
  useEffect(() => {
    if (!artworkFile) return;
    const controller = new AbortController();
    let active = true;
    setImageUpload({ file: artworkFile, status: "uploading" });
    console.log("Uploading image to IPFS…");
    void uploadArtworkImage(artworkFile, { signal: controller.signal })
      .then((cid: string) => {
        if (active) {
          console.log("Image uploaded to IPFS.");
          setImageUpload({ file: artworkFile, status: "ready", cid });
        }
      })
      .catch((cause: unknown) => {
        if (active && !controller.signal.aborted)
          setImageUpload({
            file: artworkFile,
            status: "error",
            error:
              cause instanceof Error
                ? cause.message
                : "Artwork upload failed. Try again.",
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [artworkFile, imageRetry]);
  const nameForMetadata = draftName.trim();
  const symbolForMetadata = draftSymbol.trim().toUpperCase();
  const launchDetails = useMemo(() => {
    try {
      return {
        value: normalizeLaunchDetails({
          bio: draftBio,
          description: draftDescription,
          website: draftWebsite,
          xUrl: draftXUrl,
          telegramUrl: draftTelegramUrl,
          discordUrl: draftDiscordUrl,
        }),
        error: "",
      };
    } catch (error) {
      return {
        value: null,
        error:
          error instanceof Error
            ? error.message
            : "Check the optional launch details.",
      };
    }
  }, [
    draftBio,
    draftDescription,
    draftWebsite,
    draftXUrl,
    draftTelegramUrl,
    draftDiscordUrl,
  ]);
  const metadataDetailsKey = JSON.stringify({
    name: nameForMetadata,
    symbol: symbolForMetadata,
    ...launchDetails.value,
  });
  const imageCid =
    imageUpload?.file === artworkFile && imageUpload.status === "ready"
      ? imageUpload.cid
      : undefined;
  const metadataDetailsValid =
    nameForMetadata.length > 0 &&
    new TextEncoder().encode(nameForMetadata).length <= 64 &&
    /^[A-Z0-9]{1,12}$/.test(symbolForMetadata) &&
    launchDetails.value !== null;
  const currentArtwork = useRef({ file: artworkFile, detailsKey: metadataDetailsKey });
  currentArtwork.current = { file: artworkFile, detailsKey: metadataDetailsKey };
  useEffect(() => {
    setMetadataUpload(null);
    return () => metadataController.current?.abort();
  }, [artworkFile, metadataDetailsKey]);
  const publishedUri =
    artworkFile &&
    metadataUpload?.file === artworkFile &&
    metadataUpload.detailsKey === metadataDetailsKey &&
    metadataUpload.status === "ready"
      ? (metadataUpload.uri ?? "")
      : "";
  const artworkStatus = !artworkFile
    ? "idle"
    : imageUpload?.file !== artworkFile || imageUpload.status === "uploading"
      ? "uploading"
      : imageUpload.status === "error"
        ? "error"
        : metadataUpload?.file === artworkFile &&
            metadataUpload.detailsKey === metadataDetailsKey &&
            metadataUpload.status === "publishing"
          ? "publishing"
          : metadataUpload?.file === artworkFile &&
              metadataUpload.detailsKey === metadataDetailsKey &&
              metadataUpload.status === "error"
            ? "error"
            : "ready";
  const artworkStatusMessage =
    artworkStatus === "error"
      ? imageUpload?.status === "error"
        ? imageUpload.error
        : metadataUpload?.error
      : undefined;
  useEffect(() => {
    if (launchProgress?.phase !== "success") return;
    setSelectedBuyPercent(0);
    setDraftInitialBuy("0");
    setDraftBio("");
    setDraftDescription("");
    setDraftWebsite("");
    setDraftXUrl("");
    setDraftTelegramUrl("");
    setDraftDiscordUrl("");
    setArtworkFile(null);
    setImageUpload(null);
    setMetadataUpload(null);
    setDraftImageUrl(undefined);
    if (imageInput.current) imageInput.current.value = "";
    const timer = window.setTimeout(() => {
      clearLaunchProgress();
      navigate("markets");
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [launchProgress?.phase, navigate, clearLaunchProgress]);

  const phase = launchProgress?.phase;
  let initialBuyWei: bigint | undefined;
  try {
    initialBuyWei = parsePaymentAmount(draftInitialBuy.trim() || "0", quoteDecimals);
    if (initialBuyWei < 0n) initialBuyWei = undefined;
  } catch {
    initialBuyWei = undefined;
  }
  const fundingFeeCap = feeReviewOpen
    ? (reviewedFeeCap.current ?? launchFeeCap)
    : launchFeeCap;
  const funding =
    wethBalance !== undefined &&
    nativeBalance !== undefined &&
    fundingFeeCap !== undefined &&
    initialBuyWei !== undefined
      ? launchFundingState(
          wethBalance,
          nativeBalance.value,
          fundingFeeCap,
          initialBuyWei,
          !usesUsdc,
        )
      : null;
  const receiptFeeCap = reviewedFeeCap.current ?? launchFeeCap;
  const receiptTotal = (receiptFeeCap ?? 0n) + (initialBuyWei ?? 0n);
  const draftTaxBps = percentToBps(draftTaxPercent || "0") ?? 0;
  const taxCap = creatorTaxCapBps;
  const taxInvalid =
    draftTaxPercent.trim() !== "" &&
    (percentToBps(draftTaxPercent) === null ||
      (taxCap !== undefined && draftTaxBps > taxCap));
  const firstBuyLimitWei =
    graduationTarget !== undefined &&
    tokenSupply !== undefined &&
    curveSupply !== undefined &&
    walletCapBps !== undefined &&
    feeDefaults !== undefined &&
    !taxInvalid
      ? firstBuySpendCap({
          graduationTarget,
          tokenSupply,
          curveSupply,
          walletCapBps: Number(walletCapBps),
          feeBps: Number(feeDefaults[0]),
          creatorTaxBps: draftTaxBps,
        })
      : undefined;
  const formReady =
    !imageError &&
    Boolean(imageCid) &&
    metadataDetailsValid &&
    artworkStatus !== "publishing" &&
    funding?.canFund === true &&
    (initialBuyWei === 0n ||
      (firstBuyLimitWei !== undefined &&
        initialBuyWei !== undefined &&
        initialBuyWei <= firstBuyLimitWei)) &&
    canSubmitLaunch({
      name: draftName,
      symbol: draftSymbol,
      initialBuy: draftInitialBuy,
      launchFee: launchFeeCap,
      artworkUri: imageCid ? `ipfs://${imageCid}` : "",
      taxPercent: draftTaxPercent,
      taxCapBps: creatorTaxCapBps,
    });
  const submitLaunch = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submittedForm = event.currentTarget;
    if (submittingMetadata.current) return;
    if (
      !formReady ||
      !canCreate ||
      (feeReviewConfirmed.current && !reviewQuoteReady)
    ) {
      event.preventDefault();
      return;
    }
    if (
      launchFeeCap !== undefined &&
      initialBuyWei !== undefined &&
      launchFeeCap + initialBuyWei > 0n &&
      !feeReviewConfirmed.current
    ) {
      event.preventDefault();
      reviewedFeeCap.current = launchFeeCap;
      reviewedLaunchFee.current = launchFee ?? null;
      setFeeReviewOpen(true);
      return;
    }
    feeReviewConfirmed.current = false;
    if (!artworkFile || !imageCid) return;
    const file = artworkFile;
    const detailsKey = metadataDetailsKey;
    const formSnapshot = () => JSON.stringify(
      Array.from(new FormData(submittedForm).entries()).filter(([key]) => key !== "uri"),
    );
    const snapshot = formSnapshot();
    const controller = new AbortController();
    metadataController.current = controller;
    submittingMetadata.current = true;
    try {
      let uri = publishedUri;
      if (!uri) {
        setMetadataUpload({ file, detailsKey, status: "publishing" });
        uri = await publishTokenMetadata(imageCid, {
          name: nameForMetadata,
          symbol: symbolForMetadata,
          ...(launchDetails.value ?? {}),
          signal: controller.signal,
        });
      }
      if (controller.signal.aborted ||
          currentArtwork.current.file !== file ||
          currentArtwork.current.detailsKey !== detailsKey) return;
      setMetadataUpload({ file, detailsKey, status: "ready", uri });
      if (snapshot !== formSnapshot()) return;
      const uriInput = submittedForm.elements.namedItem("uri");
      if (!(uriInput instanceof HTMLInputElement)) return;
      uriInput.value = uri;
      await create({
        ...event,
        preventDefault: () => event.preventDefault(),
        currentTarget: submittedForm,
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setMetadataUpload({
          file,
          detailsKey,
          status: "error",
          error: cause instanceof Error ? cause.message : "Token metadata upload failed. Try again.",
        });
      }
    } finally {
      submittingMetadata.current = false;
    }
  };

  const selectImage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size === 0 ||
      file.size > 2_000_000
    ) {
      setArtworkFile(null);
      setImageUpload(null);
      setMetadataUpload(null);
      setDraftImageUrl(undefined);
      setImageError("Choose a PNG, JPEG, or WebP image under 2 MB.");
      event.target.value = "";
      return;
    }
    setImageError("");
    setArtworkFile(file);
    setImageUpload(null);
    setMetadataUpload(null);
    setDraftImageUrl(URL.createObjectURL(file));
  };
  const retryArtwork = () => {
    if (imageUpload?.file === artworkFile && imageUpload.status === "error") {
      setImageUpload(null);
      setMetadataUpload(null);
      setImageRetry((attempt) => attempt + 1);
    } else {
      setMetadataUpload(null);
    }
  };
  const removeImage = () => {
    setDraftImageUrl(undefined);
    setArtworkFile(null);
    setImageUpload(null);
    setMetadataUpload(null);
    setImageError("");
    if (imageInput.current) imageInput.current.value = "";
  };

  return (
    <main className="launch-page">
      <h1 id="launch-title" className="visually-hidden">
        Launch a token
      </h1>
      <section className="launch-layout" aria-labelledby="launch-title">
        <div className="launch-preview-column">
          <LaunchPreview
            name={draftName}
            symbol={draftSymbol}
            creatorTaxBps={draftTaxBps}
            quoteSymbol={quoteSymbol}
            walletCapBps={
              walletCapBps === undefined ? undefined : Number(walletCapBps)
            }
            buybackShareBps={
              buybackShareBps === undefined
                ? undefined
                : Number(buybackShareBps)
            }
            buybackUnavailable={feeDefaultsError}
            imageUrl={draftImageUrl}
            onChooseImage={() => imageInput.current?.click()}
            onRemoveImage={removeImage}
            supply={tokenSupply}
            curveSupply={curveSupply}
            supplyUnavailable={supplyError || !launchpadAddress}
          />
          {(artworkFile || imageError) && (
            <div className="launch-preview-upload-state">
              {artworkFile && artworkStatusMessage && (
                <p
                  id="launch-image-status"
                  className="launch-field-error"
                  role="alert"
                >
                  {artworkStatusMessage}
                </p>
              )}
              {artworkStatus === "error" && (
                <button
                  className="launch-remove-image"
                  type="button"
                  onClick={retryArtwork}
                >
                  Retry upload
                </button>
              )}
              {imageError && (
                <p
                  id="launch-image-error"
                  className="launch-field-error"
                  role="alert"
                >
                  {imageError}
                </p>
              )}
            </div>
          )}
        </div>
        <form ref={formRef} className="launch-form" onSubmit={submitLaunch}>
          <input
            ref={imageInput}
            className="visually-hidden"
            tabIndex={-1}
            name="artwork"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={selectImage}
            aria-label="Token artwork image"
            aria-describedby={[
              artworkFile && artworkStatusMessage && "launch-image-status",
              imageError && "launch-image-error",
            ]
              .filter(Boolean)
              .join(" ")}
            aria-invalid={Boolean(imageError)}
          />
          <div className="launch-form-section">
            <div className="launch-form-group">
              <div className="launch-group-heading">
                <h2>Token details</h2>
              </div>
              <div className="launch-fields">
                <label>
                  <span>Token name</span>
                  <input
                    name="name"
                    required
                    placeholder="Your token name"
                    autoComplete="off"
                    maxLength={64}
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                  />
                </label>
                <label>
                  <span>Ticker</span>
                  <span className="symbol-input">
                    <i>$</i>
                    <input
                      name="symbol"
                      required
                      placeholder="TOKEN"
                      autoComplete="off"
                      autoCapitalize="characters"
                      maxLength={12}
                      value={draftSymbol}
                      onChange={(event) => setDraftSymbol(event.target.value)}
                    />
                  </span>
                </label>
              </div>
            </div>

            <div className="launch-form-group">
              <details className="launch-about" onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
                <summary className="launch-group-heading">
                  <h2>About and links</h2>
                  <span className="launch-about-toggle" aria-hidden="true">+</span>
                </summary>
                <div className="launch-about-content">
                  <p className="launch-field-help">
                    Everything here is optional and appears on your market page.
                  </p>
                  <div className="launch-fields">
                    <label className="launch-field-wide">
                      <span>Short bio</span>
                      <input
                        name="bio"
                        placeholder="One line about your token"
                        maxLength={160}
                        value={draftBio}
                        onChange={(event) => setDraftBio(event.target.value)}
                      />
                    </label>
                    <label className="launch-field-wide">
                      <span>Description</span>
                      <textarea
                        name="description"
                        placeholder="Tell people more about your launch"
                        maxLength={1000}
                        rows={4}
                        value={draftDescription}
                        onChange={(event) =>
                          setDraftDescription(event.target.value)
                        }
                      />
                    </label>
                    <label className="launch-field-wide">
                      <span>Website</span>
                      <input
                        type="url"
                        name="website"
                        placeholder="https://example.com"
                        value={draftWebsite}
                        onChange={(event) => setDraftWebsite(event.target.value)}
                      />
                    </label>
                    <label className="launch-field-wide">
                      <span>X</span>
                      <input
                        type="url"
                        name="xUrl"
                        placeholder="https://x.com/yourtoken"
                        value={draftXUrl}
                        onChange={(event) => setDraftXUrl(event.target.value)}
                      />
                    </label>
                    <label className="launch-field-wide">
                      <span>Telegram</span>
                      <input
                        type="url"
                        name="telegramUrl"
                        placeholder="https://t.me/yourtoken"
                        value={draftTelegramUrl}
                        onChange={(event) =>
                          setDraftTelegramUrl(event.target.value)
                        }
                      />
                    </label>
                    <label className="launch-field-wide">
                      <span>Discord</span>
                      <input
                        type="url"
                        name="discordUrl"
                        placeholder="https://discord.gg/invite"
                        value={draftDiscordUrl}
                        onChange={(event) => setDraftDiscordUrl(event.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </details>
              {launchDetails.error && (
                <p className="launch-field-error" role="alert">
                  {launchDetails.error}
                </p>
              )}
            </div>

            {usdcLaunchAvailable ? (
              <fieldset className="launch-quote" disabled={isPending || feeReviewOpen}>
                <legend>Market quote asset</legend>
                <div className="launch-quote-options">
                  {quoteAssets.map((option) => (
                    <label className="launch-quote-option" key={option.value}>
                      <input
                        className="visually-hidden"
                        type="radio"
                        name="launchQuoteOption"
                        value={option.value}
                        checked={option.value === (usesUsdc ? "usdc" : "weth")}
                        onChange={() => {
                          setUsesUsdc(option.value === "usdc");
                          setSelectedBuyPercent(0);
                          setDraftInitialBuy("0");
                        }}
                      />
                      <span className="launch-quote-card">
                        <img className="launch-quote-icon" src={option.icon} alt="" width="28" height="28" />
                        <span className="launch-quote-name">{option.label}</span>
                        <span className="launch-quote-description">{option.description}</span>
                        <span className="launch-quote-indicator" aria-hidden="true" />
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <fieldset className="launch-quote">
                <legend>Market quote asset</legend>
                <div className="launch-quote-card launch-quote-card-fixed">
                  <img className="launch-quote-icon" src={quoteAssets[0].icon} alt="" width="28" height="28" />
                  <span className="launch-quote-name">{quoteAssets[0].label}</span>
                  <span className="launch-quote-description">{quoteAssets[0].description}</span>
                </div>
              </fieldset>
            )}
            <div className="launch-form-group launch-buy-group">
              <div className="launch-buy-field">
                <div className="launch-buy-heading">
                  <span>Initial buy</span>
                  <strong>
                    {initialBuyWei === undefined ? "—" : usesUsdc ? `${displayQuote(initialBuyWei)} USDC.e` : <UsdAmount weth={Number(formatEther(initialBuyWei))} />}
                  </strong>
                </div>
                <label className="launch-buy-amount">
                  <span>Amount</span>
                  <span className="launch-buy-input-wrap">
                    <input
                      ref={firstBuyInput}
                      name="initialBuy"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.0"
                      value={draftInitialBuy}
                      aria-invalid={initialBuyWei === undefined}
                      onChange={(event) => {
                        setSelectedBuyPercent("custom");
                        setDraftInitialBuy(event.target.value);
                      }}
                    />
                    <span>{usesUsdc ? "USDC.e" : "ETH"}</span>
                  </span>
                </label>
                <RubberSegment
                  className="launch-buy-options"
                  aria-label={`Initial buy using available ${quoteSymbol}`}
                  items={[
                    ...([0, 25, 50, 100] as const).map((percent) => ({
                      value: String(percent),
                      label:
                        percent === 0
                          ? "None"
                          : percent === 100
                            ? "Max"
                            : `${percent}%`,
                      disabled:
                        percent !== 0 &&
                        (wethBalance === undefined ||
                          nativeBalance === undefined ||
                          nativeBalance.value < LAUNCH_GAS_RESERVE ||
                          launchFeeCap === undefined ||
                          firstBuyLimitWei === undefined ||
                          initialBuyFromAvailableBalance(
                            wethBalance,
                            nativeBalance.value,
                            launchFeeCap,
                            percent,
                            firstBuyLimitWei,
                            !usesUsdc,
                          ) === 0n),
                    })),
                    { value: "custom", label: "Custom" },
                  ]}
                  value={String(selectedBuyPercent)}
                  onChange={(next) => {
                    if (next === "custom") {
                      setSelectedBuyPercent("custom");
                      firstBuyInput.current?.focus();
                      return;
                    }
                    const percent = Number(next) as InitialBuyPercent;
                    const amount =
                      percent === 0 ||
                      wethBalance === undefined ||
                      nativeBalance === undefined ||
                      launchFeeCap === undefined ||
                      firstBuyLimitWei === undefined
                        ? 0n
                        : initialBuyFromAvailableBalance(
                            wethBalance,
                            nativeBalance.value,
                            launchFeeCap,
                            percent,
                            firstBuyLimitWei,
                            !usesUsdc,
                          );
                    setSelectedBuyPercent(percent);
                    setDraftInitialBuy(formatUnits(amount, quoteDecimals));
                  }}
                  trackColor="var(--surface)"
                  thumbColor="var(--lime)"
                  textColor="var(--muted)"
                  activeTextColor="#10170f"
                  size="lg"
                  radius={9}
                  inset={4}
                  equalSlots
                  stretch={100}
                  squash={3}
                  speed={1}
                  glide={75}
                  draggable
                />
                {address && (
                  <small className="launch-buy-help" role="status">
                    {wethBalanceError || nativeBalanceError || launchFeeError
                      ? "Could not read your launch funding. Try again."
                      : initialBuyWei === undefined
                        ? `Enter a valid first buy amount (up to ${quoteDecimals} decimals).`
                        : funding === null
                          ? `Checking ${quoteSymbol} balance and the launch fee…`
                          : initialBuyWei > 0n && firstBuyLimitWei === undefined
                            ? "Checking the first-buy wallet limit…"
                            : initialBuyWei > 0n &&
                                firstBuyLimitWei !== undefined &&
                                initialBuyWei > firstBuyLimitWei
                              ? `First buy exceeds this wallet's opening limit of ${displayQuote(firstBuyLimitWei)} ${quoteSymbol}.`
                              : nativeBalance !== undefined &&
                                  nativeBalance.value < LAUNCH_GAS_RESERVE
                                ? `Keep at least ${formatEther(LAUNCH_GAS_RESERVE)} ETH for network gas.`
                                : !funding.canFund
                                  ? `Not enough ${usesUsdc ? "USDC.e" : "ETH and WETH"} for the launch fee and first buy.`
                                  : funding.ethToWrap > 0n
                                    ? `Curveball will wrap ${displayQuote(funding.ethToWrap)} ETH before launch. Your wallet may ask for separate wrap, approval, and launch confirmations.`
                                    : `Your ${quoteSymbol} covers this launch. Keep ETH for network gas.`}
                  </small>
                )}
              </div>
            </div>

            <label className="launch-field-wide launch-range-field launch-tax-field">
              <span className="launch-range-heading">
                <span>Creator tax</span>
                <strong>{draftTaxPercent}%</strong>
              </span>
              <input
                type="range"
                min="0"
                max={Number(taxCap ?? 50) / 100}
                step="0.01"
                value={draftTaxPercent}
                style={sliderFill(
                  draftTaxPercent,
                  Number(taxCap ?? 50) / 100,
                )}
                disabled={creatorTaxCapBps === undefined}
                aria-invalid={taxInvalid}
                onChange={(event) => setDraftTaxPercent(event.target.value)}
              />
              {taxInvalid && (
                <small className="launch-field-error" role="alert">
                  Creator tax must be 0–
                  {Number(taxCap ?? 50) / 100}%.
                </small>
              )}
            </label>
            <input type="hidden" name="launchQuote" value={usesUsdc ? "usdc" : "weth"} />
            <input type="hidden" name="creatorTaxBps" value={draftTaxBps} />
            <input type="hidden" name="uri" value={publishedUri} />
            <input
              type="hidden"
              name="maxLaunchFeeWei"
              value={launchFeeCap?.toString() ?? ""}
            />

            {address && paused === true && (
              <p className="notice" role="status">
                New launches are paused by the guardian. Existing markets keep
                trading.
              </p>
            )}
            {launchFeeError && (
              <p className="notice" role="alert">
                Could not verify the onchain launch fee. Try again before
                launching.
              </p>
            )}
            {quoteTooOld && (
              <p className="notice" role="alert">
                The oracle quote expired. Wait for a fresh price before
                launching.
              </p>
            )}
            {feeDefaultsError && (
              <p className="notice" role="alert">
                Could not read the launch limits. Retry before launching.
              </p>
            )}
            {launchFee === undefined && !launchFeeError && (
              <p className="launch-field-help" role="status">
                Checking launch fee…
              </p>
            )}
            <div className="launch-form-actions">
              <button
                className="launch-button"
                type={address ? "submit" : "button"}
                onClick={!address && !authenticated ? login : undefined}
                disabled={
                  !walletReady ||
                  (authenticated && !address) ||
                  isPending ||
                  (Boolean(address) && (!canCreate || !formReady))
                }
              >
                {isPending
                  ? "Launching…"
                  : !address
                    ? authenticated
                      ? "Connecting session…"
                      : "Connect wallet to launch"
                    : artworkStatus === "uploading"
                      ? "Uploading artwork…"
                      : artworkStatus === "publishing"
                        ? "Publishing artwork…"
                        : artworkStatus === "error"
                          ? "Artwork unavailable"
                          : paused === true
                            ? "Launches paused"
                            : !canCreate
                              ? "Checking launch status…"
                              : funding !== null && !funding.canFund
                                ? `Add ${usesUsdc ? "USDC.e" : "ETH or WETH"} to launch`
                                : !formReady
                                  ? "Complete form to launch"
                                  : "Launch token"}{" "}
                <ArrowIcon />
              </button>
            </div>
          </div>
        </form>
      </section>
      <Dialog.Root open={feeReviewOpen} onOpenChange={setFeeReviewOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="launch-modal-backdrop" />
          <Dialog.Popup className="launch-modal launch-fee-review dismissible">
            <Dialog.Close
              className="launch-modal-close"
              aria-label="Close fee review"
            >
              ×
            </Dialog.Close>
            <Dialog.Title>Review launch cost</Dialog.Title>
            <dl className="launch-fee-review-amounts">
              {initialBuyWei !== undefined && initialBuyWei > 0n && (
                <div>
                  <dt>Initial buy</dt>
                  <dd title={`${formatUnits(initialBuyWei, quoteDecimals)} ${quoteSymbol}`}>
                    {usesUsdc ? `${displayQuote(initialBuyWei)} USDC.e` : <UsdAmount weth={Number(formatEther(initialBuyWei))} />}
                    {!usesUsdc && <small>{displayQuote(initialBuyWei)} WETH</small>}
                  </dd>
                </div>
              )}
              <div>
                <dt>Launch fee</dt>
                <dd
                  title={`${formatUnits(reviewedLaunchFee.current ?? launchFee ?? 0n, quoteDecimals)} ${quoteSymbol}`}
                >
                  {usesUsdc ? "1 USDC.e" : "$1.00"}
                  {!usesUsdc && <small>
                    {displayQuote(reviewedLaunchFee.current ?? launchFee ?? 0n)}{" "}
                    WETH
                  </small>}
                </dd>
              </div>
              <div className="launch-fee-review-total">
                <dt>Total (up to)</dt>
                <dd title={`${formatUnits(receiptTotal, quoteDecimals)} ${quoteSymbol}`}>
                  {usesUsdc ? `${displayQuote(receiptTotal)} USDC.e` : <>
                    <UsdAmount weth={Number(formatEther(receiptTotal))} />
                    <small>{displayQuote(receiptTotal)} WETH</small>
                  </>}
                </dd>
              </div>
              {funding && (
                <>
                  <div className="launch-funding-breakdown">
                    <dt>From your {quoteSymbol}</dt>
                    <dd>{displayQuote(funding.wethUsed)} {quoteSymbol}</dd>
                  </div>
                  {funding.ethToWrap > 0n && (
                    <div>
                      <dt>ETH to wrap</dt>
                      <dd>{displayQuote(funding.ethToWrap)} ETH</dd>
                    </div>
                  )}
                </>
              )}
            </dl>
            <p className="launch-fee-review-note">
              The launch may spend less than this limit. Any {quoteSymbol} left after
              launch stays in your wallet.
              <br />
              At least {formatEther(LAUNCH_GAS_RESERVE)} ETH is kept available
              for gas.
            </p>
            <div className="launch-fee-review-actions">
              <Dialog.Close className="launch-fee-review-cancel">
                Cancel
              </Dialog.Close>
              <button
                type="button"
                className="launch-modal-action"
                disabled={
                  !formReady || !canCreate || isPending || !reviewQuoteReady
                }
                onClick={() => {
                  if (
                    !reviewQuoteReady ||
                    !formReady ||
                    !canCreate ||
                    isPending
                  )
                    return;
                  const form = formRef.current;
                  if (!form || !form.reportValidity()) return;
                  const capField = form.elements.namedItem("maxLaunchFeeWei");
                  if (
                    capField instanceof HTMLInputElement &&
                    reviewedFeeCap.current !== null
                  )
                    capField.value = reviewedFeeCap.current.toString();
                  setFeeReviewOpen(false);
                  feeReviewConfirmed.current = true;
                  try {
                    form.requestSubmit();
                  } finally {
                    feeReviewConfirmed.current = false;
                  }
                }}
              >
                {reviewQuoteReady
                  ? "Continue to wallet"
                  : launchFeeError
                    ? "Fee unavailable"
                    : "Checking launch fee…"}
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root
        open={Boolean(launchProgress)}
        onOpenChange={(open) => {
          if (
            !open &&
            (phase === "error" || phase === "pending" || phase === "success")
          ) {
            clearLaunchProgress();
            if (phase === "success") navigate("markets");
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="launch-modal-backdrop" />
          <Dialog.Popup
            className={`launch-modal ${phase === "error" || phase === "pending" || phase === "success" ? "dismissible" : ""}`}
          >
            {(phase === "error" ||
              phase === "pending" ||
              phase === "success") && (
              <Dialog.Close
                className="launch-modal-close"
                aria-label="Close launch status"
              >
                ×
              </Dialog.Close>
            )}
            {phase !== "error" &&
              phase !== "pending" &&
              phase !== "success" && (
                <span className="launch-modal-spinner" aria-hidden="true" />
              )}
            <Dialog.Title
              id="launch-modal-title"
              ref={dialogHeading}
              tabIndex={-1}
            >
              {phase === "error" ? "Launch stopped" : (usesUsdc && phase === "approveWallet" ? "Approve USDC.e" : usesUsdc && phase === "approveConfirming" ? "Approving USDC.e" : phaseCopy[phase!]?.title)}
            </Dialog.Title>
            <Dialog.Description id="launch-modal-detail">
              {phase === "error"
                ? launchProgress?.error
                : phaseCopy[phase!]?.detail}
            </Dialog.Description>
            {phase === "error" && (
              <p className="launch-retry-note">
                {usesUsdc
                  ? "Any approval you already confirmed remains onchain."
                  : "If you already confirmed a wrap or approval, it remains onchain."}
                Retrying uses your current {quoteSymbol} balance.
              </p>
            )}
            {launchProgress?.hash && (
              <a
                className="launch-tx-link"
                href={`${activeExplorerUrl}/tx/${launchProgress.hash}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                View transaction <InlineArrow />
              </a>
            )}
            {phase === "error" && (
              <button
                type="button"
                className="launch-modal-action"
                onClick={clearLaunchProgress}
              >
                Back to form
              </button>
            )}
            {phase === "pending" && (
              <button
                type="button"
                className="launch-modal-action"
                onClick={clearLaunchProgress}
              >
                Close
              </button>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}
