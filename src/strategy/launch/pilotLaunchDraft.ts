import { parseUnits } from "viem";
import { MAX_ARTWORK_BYTES } from "../../lib/artworkRules";

export function pilotLaunchDraft(input: {
  name: string; symbol: string; side: string; margin: string; uri: string; artwork: File | null;
}, maximumMargin: bigint) {
  const name = input.name.trim();
  const symbol = input.symbol.trim().toUpperCase();
  const uri = input.uri.trim();
  const { side, artwork } = input;
  if (!name || name.length > 64) throw new Error("Enter a token name with up to 64 characters.");
  if (!/^[A-Z0-9]{1,12}$/.test(symbol)) throw new Error("Use 1–12 letters or digits for the ticker.");
  if (side !== "long" && side !== "short") throw new Error("Choose a position direction.");
  const margin = input.margin.trim();
  if (!/^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,6})?$/.test(margin)) throw new Error("Enter the USDC.e margin cap with up to 6 decimals.");
  const marginCap = parseUnits(margin, 6);
  if (marginCap <= 0n || marginCap > maximumMargin) throw new Error("Enter a positive margin cap within the pilot limit.");
  if (artwork && (artwork.size === 0 || artwork.size > MAX_ARTWORK_BYTES || !["image/png", "image/jpeg", "image/webp"].includes(artwork.type))) {
    throw new Error("Choose a PNG, JPEG, or WebP image under 2 MB.");
  }
  if (!artwork) {
    let url: URL;
    try { url = new URL(uri); } catch { throw new Error("Upload artwork or enter an IPFS or HTTPS metadata URL."); }
    if (!["https:", "ipfs:"].includes(url.protocol) || !url.hostname || url.username || url.password ||
        new TextEncoder().encode(uri).length > 2048) throw new Error("Use a public IPFS or HTTPS metadata URL.");
  }
  return { name, symbol, side, marginCap, uri };
}
