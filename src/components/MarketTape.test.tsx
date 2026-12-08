import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketTape } from "./MarketTape";

test("CURVE tape shows market cap, volume and burns without historical sales", () => {
  const html = renderToStaticMarkup(
    <MarketTape
      curveStats={{ volume24h: "$570", marketCap: "$33.5K", burnedTotal: "40M" }}
    />,
  );
  expect(html).toContain("$570");
  expect(html).toContain("Market cap");
  expect(html).toContain("$33.5K");
  expect(html).toContain("40M");
  expect(html).not.toContain("Net sold");
  expect(html).not.toContain("current");
  expect(html).not.toContain("Bought");
});
