import type { Navigate } from "../types";
import { TraderIdentity } from "./TraderIdentity";
import type {
  LeaderboardCategory,
  LeaderboardSnapshot,
  LeaderboardTrader,
} from "./types";

const RANKING_LABELS: Record<LeaderboardCategory, string> = {
  consistent: "Track record ranking",
  new: "Emerging trader ranking",
  trending: "Trending trader ranking",
  followers: "Most followed traders",
};

function percent(bps: number | null | undefined) {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  return `${bps >= 0 ? "+" : ""}${(bps / 100).toFixed(1)}%`;
}

function TraderRow({
  trader,
  rank,
  category,
  navigate,
}: {
  trader: LeaderboardTrader;
  rank: number;
  category: LeaderboardCategory;
  navigate: Navigate;
}) {
  const metrics = trader.publishedMetrics || {};
  const isFollowers = category === "followers";
  const returnBps = metrics.returnBps;
  return (
    <li className={`pulse-leader${rank <= 3 ? " is-podium" : ""}`}>
      <span className="pulse-leader-rank" aria-label={`Rank ${rank}`}>
        {rank}
      </span>
      <TraderIdentity address={trader.address} navigate={navigate} />
      <div className="pulse-leader-return">
        {isFollowers ? (
          <>
            <strong>{metrics.eligibleFollowerCount ?? trader.followers ?? 0}</strong>
            <span>followers</span>
          </>
        ) : (
          <strong
            className={returnBps != null && returnBps < 0 ? "negative" : ""}
            title="Return on peak capital deployed. Highest return ranks first."
          >
            {percent(returnBps)}
          </strong>
        )}
      </div>
    </li>
  );
}

export function PulseTraders({
  category,
  data,
  navigate,
}: {
  category: LeaderboardCategory;
  data: LeaderboardSnapshot;
  navigate: Navigate;
}) {
  const ranked = [...(data.items || [])]
    .map((trader, index) => ({
      trader,
      rank:
        Number.isFinite(trader.rank) && trader.rank > 0
          ? trader.rank
          : index + 1,
    }))
    .sort((a, b) => a.rank - b.rank);

  let body;
  if (data.paused) {
    body = (
      <div className="social-feed-state">
        <strong>Rankings paused</strong>
        <p>Rankings will return once fresh results are published.</p>
      </div>
    );
  } else if (data.status === "pending") {
    body = (
      <div className="social-feed-state">
        <strong>Rankings are being calculated.</strong>
      </div>
    );
  } else if (data.status === "ranked" && ranked.length) {
    body = (
      <ol className="pulse-leader-list" aria-label={RANKING_LABELS[category]}>
        {ranked.map(({ trader, rank }) => (
          <TraderRow
            key={trader.address}
            trader={trader}
            rank={rank}
            category={category}
            navigate={navigate}
          />
        ))}
      </ol>
    );
  } else {
    body = (
      <div className="social-feed-state">
        <strong>No traders qualify yet</strong>
      </div>
    );
  }

  return (
    <>
      {data.stale && !data.paused && data.ageMinutes !== null ? (
        <p className="pulse-leader-freshness" role="status">
          Updated {data.ageMinutes} min ago
        </p>
      ) : null}
      {body}
    </>
  );
}
