import { useEffect, useRef, useState } from "react";
import { officialRiseBridgeUrl } from "../bridge/official";
import "./bridge-handoff.css";

function hasReturnedFromBridge() {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null &&
    "bridgeReturn" in state && state.bridgeReturn === true;
}

export function BridgePage() {
  const [returning, setReturning] = useState(hasReturnedFromBridge);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (returning) return;
    timeoutRef.current = window.setTimeout(() => {
      window.history.replaceState({ bridgeReturn: true }, "");
      setReturning(true);
      window.location.assign(officialRiseBridgeUrl);
    }, 2000);
    return () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    };
  }, [returning]);

  function goNow() {
    if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    window.history.replaceState({ bridgeReturn: true }, "");
    setReturning(true);
  }

  return (
    <main className="page-main wrap bridge-handoff" aria-label="Bridge to RISE">
      <div className="bridge-handoff-content">
        <h1>{returning ? "Welcome back—ready to explore?" : "Go fuel up—we’ll be here when you’re back."}</h1>
        {returning ? (
          <div className="bridge-handoff-actions">
            <a className="bridge-handoff-primary" href="/markets">Explore markets</a>
            <a className="bridge-handoff-secondary" href={officialRiseBridgeUrl}>Back to RISE bridge</a>
          </div>
        ) : (
          <>
            <span className="bridge-handoff-progress" aria-hidden="true" />
            <a className="bridge-handoff-secondary" href={officialRiseBridgeUrl} onClick={goNow}>Go now</a>
          </>
        )}
      </div>
    </main>
  );
}
