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

test("headline progress is total deposits toward the WETH target", () => {
  const html = renderHeader({ token, navigate });
  expect(html).toContain("$CURVE");
  expect(html).toContain("CA");
  expect(html).toContain("Copy token contract address");
  expect(html).toContain("by");
  expect(html).toContain("TRADERS");
  expect(html).toContain("Total deposits");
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

test("a graduated market keeps market cap and replaces deposits with Icarus price", () => {
  const html = renderHeader({
    token: { ...token, graduated: true, lifecycle: "graduated", price: 999 },
    navigate,
    poolPrice: 0,
  });
  expect(html).toContain("Market cap");
  expect(html).toContain("Token price");
  expect(html).toContain("$0.00");
  expect(html).not.toContain("On Icarus");
  expect(html).not.toContain("Total deposits");
  expect(html).not.toContain("<progress");
  expect(html).not.toContain("TRADERS");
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
