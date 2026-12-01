import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Token } from "../types";
import { MarketHeader } from "./MarketHeader";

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

test("headline progress is total deposits toward the WETH target", () => {
  const html = renderToStaticMarkup(<MarketHeader token={token} />);
  expect(html).toContain("Total deposits");
  expect(html).toContain("0.7584 / 4 WETH to graduation");
  expect(html).toContain('value="18.96"');
  expect(html).not.toContain("Curve sold");
  expect(html).not.toContain("53.9%");
});

test("a graduated market shows a full bar and its status", () => {
  const html = renderToStaticMarkup(
    <MarketHeader
      token={{ ...token, graduated: true, lifecycle: "graduated" }}
    />,
  );
  expect(html).toContain("Total deposits");
  expect(html).toContain('value="100"');
  expect(html).toContain("Graduated");
});
