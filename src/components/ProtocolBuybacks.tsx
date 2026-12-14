import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatEther } from "viem";
import { formatAddress, formatSignificantAmount } from "../lib/format.js";
import { eth, fetchProtocolBuybacks } from "../lib/platformAnalytics";
import { activeChainId, activeExplorerUrl } from "../lib/web3";
import { socialApiBaseUrl } from "../social/config";
import { InlineArrow } from "./ArrowIcon";

export function ProtocolBuybacks() {
  const [cursors, setCursors] = useState<Array<string | null>>([null]);
  const cursor = cursors.at(-1) ?? null;
  const query = useQuery({
    queryKey: ["protocol-buybacks", activeChainId, cursor],
    queryFn: ({ signal }) => fetchProtocolBuybacks(cursor, signal),
    enabled: Boolean(socialApiBaseUrl),
    staleTime: 15_000,
    refetchInterval: cursor === null ? 30_000 : false,
    retry: 1,
  });
  const buybacks = query.data?.items;
  const nextCursor = query.data?.nextCursor;
  const loading = query.isPending && Boolean(socialApiBaseUrl);
  return (
    <section className="stats-buybacks" aria-labelledby="stats-buybacks-heading">
      <div className="stats-section-heading">
        <h2 id="stats-buybacks-heading">$CURVE buybacks</h2>
      </div>
      <p className="stats-buyback-description">
        A share of market fees funds $CURVE buybacks. Each burn permanently reduces total supply.
      </p>
      {buybacks?.length ? (
        <div className="stats-table-scroll">
          <table>
            <caption className="visually-hidden">Confirmed $CURVE buybacks, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Transaction</th>
                <th scope="col">WETH spent</th>
                <th scope="col">WETH per 1M $CURVE</th>
                <th scope="col">$CURVE burned</th>
              </tr>
            </thead>
            <tbody>
              {buybacks.map((execution) => {
                const burned = eth(execution.burnedCurveWei);
                const spent = eth(execution.spentWethWei);
                const rate = burned > 0 ? spent / burned * 1_000_000 : null;
                return (
                  <tr key={execution.id}>
                    <td>
                      <a
                        className="text-link"
                        href={`${activeExplorerUrl}/tx/${execution.transactionHash}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`View buyback transaction ${execution.transactionHash}`}
                      >
                        {formatAddress(execution.transactionHash)} <InlineArrow />
                      </a>
                    </td>
                    <td title={formatEther(BigInt(execution.spentWethWei))}>
                      {formatSignificantAmount(spent)}
                    </td>
                    <td>{formatSignificantAmount(rate)}</td>
                    <td>
                      <strong title={formatEther(BigInt(execution.burnedCurveWei))}>
                        {formatSignificantAmount(burned)}
                      </strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="stats-empty" role="status">
          {loading
            ? "Loading buybacks…"
            : buybacks ? "No confirmed buybacks yet." : "Buyback data unavailable."}
        </p>
      )}
      {(cursors.length > 1 || nextCursor) && (
        <nav className="stats-buyback-pages" aria-label="Buyback history pages">
          <button
            type="button"
            disabled={cursors.length === 1 || loading}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            <InlineArrow direction="left" /> Previous
          </button>
          <span aria-live="polite">Page {cursors.length}</span>
          <button
            type="button"
            disabled={!nextCursor || loading}
            onClick={() => nextCursor && setCursors([...cursors, nextCursor])}
          >
            Next <InlineArrow direction="right" />
          </button>
        </nav>
      )}
    </section>
  );
}
