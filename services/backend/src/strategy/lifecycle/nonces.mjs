import { randomUUID } from "node:crypto";
import { address, fail, raw } from "./domain.mjs";

function domainIdentity(domain, row, namespace) {
  if (!domain || domain.chainId !== Number(row.chain_id) || typeof domain.version !== "string" || domain.version.length < 1 || domain.version.length > 32) fail("Signing domain does not match strategy.");
  const names = namespace === "trading" ? ["RISEx"] : ["RISEx.TokenManager","RISEx.CollateralManager"];
  if (!names.includes(domain.name)) fail("Invalid signing domain namespace.");
  return JSON.stringify([row.environment,domain.chainId,domain.name,domain.version,address(domain.verifyingContract)]);
}
export function createNonceReservations({ transaction, locked, now }) {
  async function reserve({ strategyId,operationId,owner,domain,observed,namespace }) {
    return transaction(async db => {
      const row=await locked(db,strategyId);
      if (row.lease_owner !== owner || !owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.",409);
      const domainKey=domainIdentity(domain,row,namespace);
      const operation=(await db.query("SELECT * FROM strategy_operations WHERE id=$1 AND strategy_id=$2 FOR UPDATE",[operationId,strategyId])).rows[0];
      if (!operation || operation.policy_hash !== row.policy_hash) fail("Matching policy operation required.",409);
      if (["resume","restart"].includes(operation.action) && (operation.risk_generation !== row.risk_generation || row.new_risk_paused)) fail("Risk approval invalidated by pause or liquidation.",409);
      if (operation.epoch_id) {
        const epoch=(await db.query("SELECT * FROM strategy_epochs WHERE id=$1 AND strategy_id=$2 AND policy_hash=$3",[operation.epoch_id,strategyId,row.policy_hash])).rows[0];
        if (!epoch || epoch.settled_at) fail("Active matching epoch required.",409);
      }
      const previous=(await db.query("SELECT * FROM strategy_nonce_reservations WHERE operation_id=$1 AND namespace=$2",[operationId,namespace])).rows[0];
      if (previous) {
        if(previous.domain_key !== domainKey) fail("Reserved operation domain cannot change.",409);
        return {namespace,nonce:previous.nonce,anchor:previous.anchor,bitIndex:previous.bit_index};
      }
      if (!["approved","pending"].includes(operation.status)) fail("Operation must be approved before nonce reservation.",409);
      let anchor=null,bitIndex=null,nonce;
      const existing=(await db.query("SELECT nonce,anchor,bit_index FROM strategy_nonce_reservations WHERE strategy_id=$1 AND namespace=$2 AND domain_key=$3 ORDER BY nonce DESC LIMIT 416",[strategyId,namespace,domainKey])).rows;
      if (namespace === "trading") {
        if (!observed || typeof observed.anchor !== "string" || !/^(0|[1-9]\d*)$/.test(observed.anchor) || BigInt(observed.anchor) >= 2n**48n || !Number.isInteger(observed.currentBitmapIndex) || observed.currentBitmapIndex < 0 || observed.currentBitmapIndex > 207 || typeof observed.bitmap !== "string" || !/^0x[\da-f]{1,64}$/i.test(observed.bitmap)) fail("Invalid trading nonce observation.");
        const current=BigInt(observed.anchor), bitmap=BigInt(observed.bitmap);
        if (bitmap >> 208n) fail("Trading bitmap exceeds supported range.");
        // Keep reservations in an accepted anchor; never advance past current+1.
        const highest=existing[0]?.anchor === undefined ? current : BigInt(existing[0].anchor);
        if(highest > current+1n) fail("Refresh nonce observation before reservation.",409);
        const chosen=highest > current ? highest : current;
        const used=new Set(existing.filter(r=>BigInt(r.anchor) === chosen).map(r=>r.bit_index));
        let bit=-1;
        for(let i=0;i<=207;i++) if(!used.has(i) && (chosen !== current || (bitmap & (1n << BigInt(i))) === 0n)) {bit=i;break;}
        let selected=chosen;
        if(bit === -1 && chosen === current && current+1n < 2n**48n) {
          const outstanding=await db.query("SELECT 1 FROM strategy_nonce_reservations r JOIN strategy_operations o ON o.id=r.operation_id WHERE r.strategy_id=$1 AND r.namespace='trading' AND r.domain_key=$2 AND r.anchor=$3 AND o.status NOT IN ('confirmed','rejected') LIMIT 1",[strategyId,domainKey,current.toString()]);
          if(outstanding.rowCount) fail("Resolve outstanding anchor permits before advancing.",409);
          selected=current+1n;
          const nextUsed=new Set(existing.filter(r=>BigInt(r.anchor)===selected).map(r=>r.bit_index));
          for(let i=0;i<=207;i++) if(!nextUsed.has(i)) {bit=i;break;}
        }
        if(bit === -1) fail("Refresh nonce state; accepted anchor capacity exhausted.",409);
        anchor=selected.toString();bitIndex=bit;nonce=(selected*208n+BigInt(bit)).toString();
      } else {
        const counter=raw(observed?.counter);
        if (existing.some(reservation => BigInt(reservation.nonce) >= counter)) fail("Observed manager nonce is already reserved; reconcile or explicitly recover the unconsumed reservation before another transfer.",409);
        nonce=counter.toString();
      }
      await db.query("INSERT INTO strategy_nonce_reservations (id,strategy_id,operation_id,namespace,domain_key,nonce,anchor,bit_index) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",[randomUUID(),strategyId,operationId,namespace,domainKey,nonce,anchor,bitIndex]);
      return {namespace,nonce,anchor,bitIndex};
    });
  }
  return {
    reserveTradingNonce: input => reserve({...input,namespace:"trading"}),
    reserveTransferNonce: input => reserve({...input,namespace:"transfer"}),
  };
}
