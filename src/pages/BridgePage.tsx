import { useEffect } from "react";
import { officialRiseBridgeUrl } from "../bridge/official";

export function BridgePage() {
  useEffect(() => {
    window.location.replace(officialRiseBridgeUrl);
  }, []);

  return (
    <main className="page-main wrap" aria-label="Bridge assets">
      <p>Opening the RISE bridge…</p>
      <a href={officialRiseBridgeUrl}>Continue to the RISE bridge</a>
    </main>
  );
}
