import { useEffect, useState, type ReactNode } from "react";
import { formatEther } from "viem";
import { tokenDescription } from "../lib/tokenMetadata";
import type { Token } from "../types";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="market-about-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function formatSupply(supply?: string | null) {
  if (!supply || !/^\d+$/.test(supply)) return "—";
  return Number(formatEther(BigInt(supply))).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
}

export function MarketAbout({
  token,
}: {
  token: Token;
}) {
  const [metadataDescription, setMetadataDescription] = useState<string | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    setMetadataDescription(null);
    if (token.metadataUri)
      void tokenDescription(token.metadataUri).then((value) => {
        if (active) setMetadataDescription(value);
      });
    return () => {
      active = false;
    };
  }, [token.metadataUri]);
  const created = new Date(token.createdAt);
  const createdLabel = Number.isNaN(created.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
        timeZoneName: "short",
      }).format(created);
  const description = token.description?.trim() || metadataDescription;

  return (
    <section className="market-about" aria-labelledby="market-about-title">
      <h2 id="market-about-title">About {token.name}</h2>
      {token.bio && <p className="market-about-bio">{token.bio}</p>}
      {description && <p>{description}</p>}
      <dl className="market-about-facts">
        <Fact label="Supply">
          {formatSupply(token.supply)} {token.symbol}
        </Fact>
        <Fact label="Created">{createdLabel}</Fact>
        <Fact label="Status">
          {token.graduated
            ? "Graduated"
            : token.pending
              ? "Ready to graduate"
              : "On the curve"}
        </Fact>
      </dl>
    </section>
  );
}
