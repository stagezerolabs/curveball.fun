import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Token } from "../types";
import { MarketHeader } from "./MarketHeader";
const navigate = () => {};

const token: Token = {
  address: "0x65014eDD6ea4A53152780742360Fb4685Abab689",
  creator: "0x1111111111111111111111111111111111111111",
  name: "Curveball",
  symbol: "CURVE",
  createdAt: "2026-11-25T00:00:00.000Z",
  graduated: false,
  lifecycle: "trading",
  progress: 53.9,
  curveLiquidityWeth: 0.7584,
  graduationTargetWeth: "4",
};

function renderHeader(props: ComponentProps<typeof MarketHeader>, primaryName?: string) {
  const queryClient = new QueryClient();
  if (primaryName) {
    queryClient.setQueryData(["rns", "primary", props.token.creator.toLowerCase()], primaryName);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <MarketHeader {...props} />
    </QueryClientProvider>,
  );
}

test("clips the CURVE logo without applying the crop to other tokens", () => {
  const withArtwork = { ...token, imageUrl: "https://example.com/logo.png" };
  expect(renderHeader({ token: withArtwork, navigate })).toContain("market-avatar-curve");
  expect(renderHeader({
    token: { ...withArtwork, address: "0x1111111111111111111111111111111111111111" },
    navigate,
  })).not.toContain("market-avatar-curve");
});

test("headline progress is total deposits toward the WETH target", () => {
  const html = renderHeader({ token, navigate });
  expect(html).toContain("$CURVE");
  expect(html).toContain("CA");
  expect(html).toContain("Copy token contract address");
  expect(html).toContain("by");
  expect(html).toContain("TRADERS");
  expect(html).toContain("Total deposits");
  expect(html).toContain("Token price");
  expect(html).toContain("0.7584 / 4 WETH to graduation");
  expect(html).toContain('value="18.96"');
  expect(html).not.toContain("Curve sold");
  expect(html).not.toContain("53.9%");
});

test("market header shows the creator's cached .rise primary name", () => {
  const html = renderHeader({ token, navigate }, "curveball.rise");
  expect(html).toContain("curveball.rise");
  expect(html).toContain(`title="${token.creator}"`);
});

test("a graduated market shows FDV and pool price without curve deposits", () => {
  const html = renderHeader({
    token: { ...token, graduated: true, lifecycle: "graduated", price: 999 },
    navigate,
    poolPrice: 0,
  });
  expect(html).toContain(">FDV<");
  expect(html).toContain("Token price");
  expect(html).toContain("$0.00");
  expect(html).not.toContain("On Icarus");
  expect(html).not.toContain("Total deposits");
  expect(html).not.toContain("<progress");
  expect(html).not.toContain("TRADERS");
  expect(html).not.toContain("FDV ATH");
});

test("the headline uses the same 24-hour change as the activity summary", () => {
  const html = renderHeader({
    token,
    navigate,
    marketCapChange: { percent: 8, period: "24h" },
    activityStats: {
      athMarketCap: null,
      transactions: 12,
      traders: 4,
      volume24h: 2,
      change1h: 0,
      change6h: -2,
      change24h: -4,
    },
  });
  expect(html).toContain("Price in WETH down 4.00 percent in the last 24 hours");
  expect(html).toContain("-4.0%");
});

test("24-hour volume reveals buy and sell totals in USD", () => {
  const html = renderHeader({
    token: { ...token, quoteSymbol: "USDC.e" },
    navigate,
    activityStats: {
      athMarketCap: null,
      transactions: 12,
      traders: 4,
      volume24h: 3,
      buyVolume24h: 2,
      sellVolume24h: 1,
      change1h: null,
      change6h: null,
      change24h: null,
    },
  });
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain("Buys <strong>$2.00</strong>");
  expect(html).toContain("Sells <strong>$1.00</strong>");
  expect(html).not.toContain("Gross volume across");
});

test("a graduated market without a pool price does not show the old curve price", () => {
  const html = renderHeader({
    token: { ...token, graduated: true, lifecycle: "graduated", price: 999 },
    navigate,
  });
  expect(html).toContain("Token price");
  expect(html).toContain("—");
  expect(html).not.toContain("999");
  expect(html).not.toContain("Total deposits");
});
