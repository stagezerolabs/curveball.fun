import type { RisexMarket } from "../useRisexMarkets";
export type StrategyMonitoring = {
  environment: string;
  checkedAt: string;
  enabled: boolean;
  collector: null | {
    started_at: string;
    heartbeat_at: string;
    lease_until: string;
    connection_state: string;
    connected_at: string | null;
    last_message_at: string | null;
    last_oracle_at: string | null;
    reconnect_count: number;
    last_error: string | null;
    leaseActive: boolean;
  };
  catalog: { observedAt: string | null; stale: boolean; lastError: string | null; marketCount: number };
  marketIds: string[];
  markets: RisexMarket[];
  samples: Array<{ source: string; samples: string; oldest: string; newest: string }>;
  storageBytes: string;
  retentionDays: number;
  sampleIntervalSeconds: number;
  freshWithinSeconds: number;
};
