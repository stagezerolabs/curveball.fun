import type { Navigate } from "../types";
import { PulseNowCard } from "../social/PulseNowCard";
import { useNowPulse } from "../social/useNowPulse";

function FeedState({
  title,
  detail,
  retry,
}: {
  title: string;
  detail: string;
  retry?: () => void;
}) {
  return (
    <div className="social-feed-state" role={retry ? "alert" : "status"}>
      <strong>{title}</strong>
      <p>{detail}</p>
      {retry ? (
        <button type="button" onClick={retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

function LoadingState() {
  return (
    <div
      className="social-feed-skeleton"
      role="status"
      aria-label="Loading Pulse"
    >
      {Array.from({ length: 3 }, (_, index) => (
        <span className="skeleton" key={index} />
      ))}
    </div>
  );
}

export function SocialPage({ navigate }: { navigate: Navigate }) {
  const now = useNowPulse("24h");

  return (
    <main className="social-page wrap">
      <section
        className="pulse-content"
        aria-label="Markets being bought into"
        aria-busy={now.isPending}
      >
        {now.isPending ? (
          <LoadingState />
        ) : now.isError ? (
          <FeedState
            title="Pulse is unavailable."
            detail={now.error.message}
            retry={() => void now.refetch()}
          />
        ) : !now.data.length ? (
          <FeedState
            title="No markets are being bought into right now."
            detail="Markets show up here when buy value beats sell value."
          />
        ) : (
          <div className="pulse-moment-list pulse-now-list">
            {now.data.map(({ moment, token }) => (
              <PulseNowCard
                key={moment.tokenAddress}
                moment={moment}
                token={token}
                navigate={navigate}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
