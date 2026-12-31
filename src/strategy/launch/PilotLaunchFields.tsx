import { useId, useRef } from "react";
import { formatUnits } from "viem";
import RubberSegment from "../../components/RubberSegment";
import type { RisexCatalog } from "../useRisexMarkets";
import { pilotLaunchMarket, type PilotMarket } from "./pilotPlan";
import { StrategyLaunchControls, type StrategyLaunchSelection } from "./StrategyLaunchReview";

export type PilotDraftFields = StrategyLaunchSelection & {
  name: string;
  symbol: string;
  margin: string;
  metadataMode: "artwork" | "uri";
  artwork: File | null;
  bio: string;
  uri: string;
};

export const emptyPilotDraft: PilotDraftFields = {
  name: "", symbol: "", marketId: pilotLaunchMarket.id, leverage: "1", side: "", margin: "", metadataMode: "artwork", artwork: null, bio: "", uri: "",
};

const marginPresets = [10_000_000n, 25_000_000n, 50_000_000n];

export function PilotLaunchFields({ value, onChange, disabled, maxMarginRaw, markets, marketStatus, catalog, artworkPreview }: {
  value: PilotDraftFields;
  onChange: (value: PilotDraftFields) => void;
  disabled?: boolean;
  maxMarginRaw: bigint;
  markets: PilotMarket[];
  marketStatus?: string;
  catalog?: RisexCatalog;
  artworkPreview?: string;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const marginInput = useRef<HTMLInputElement>(null);
  const marginHelp = useId();
  const artworkHelp = useId();

  const set = (patch: Partial<PilotDraftFields>) => onChange({ ...value, ...patch });
  const formattedMax = formatUnits(maxMarginRaw, 6);
  const presets = marginPresets.filter(preset => preset < maxMarginRaw).map(preset => {
    const amount = formatUnits(preset, 6);
    return { value: amount, label: amount };
  });
  const marginOptions = [...presets, { value: formattedMax, label: "Max" }];
  const selectedPreset = marginOptions.find(option => option.value === value.margin)?.value ?? "custom";

  return (
    <fieldset disabled={disabled} className="strategy-pilot-fields">
      <section className="launch-form-group pilot-workspace-field-section">
        <div className="launch-group-heading"><h2>Token details</h2></div>
        <div className="launch-fields">
          <label>
            <span>Token name</span>
            <input name="name" value={value.name} onChange={event => set({ name: event.target.value })}
              maxLength={64} required autoComplete="off" placeholder="Your token name" />
          </label>
          <label>
            <span>Ticker</span>
            <span className="symbol-input">
              <i aria-hidden="true">$</i>
              <input name="symbol" value={value.symbol} onChange={event => set({ symbol: event.target.value.toUpperCase() })}
                maxLength={12} spellCheck={false} required autoComplete="off" autoCapitalize="characters" placeholder="TOKEN" />
            </span>
          </label>
        </div>
        <label>Metadata source
          <select value={value.metadataMode} onChange={event => set({ metadataMode: event.target.value === "uri" ? "uri" : "artwork" })}>
            <option value="artwork">Use token artwork</option>
            <option value="uri">Use an existing metadata URL</option>
          </select>
        </label>
        {value.metadataMode === "artwork" ? (
          <>
            <div className="pilot-workspace-artwork">
              <label className="pilot-workspace-file-label">
                <input ref={fileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Artwork" aria-describedby={artworkHelp}
                  onChange={event => set({ artwork: event.target.files?.[0] ?? null })} />
                {artworkPreview && <img className="strategy-pilot-artwork" src={artworkPreview} alt="Selected token artwork" />}
                <span className="pilot-workspace-artwork-copy">
                  <strong>{value.artwork ? "Replace artwork" : "Choose artwork"}</strong>
                  <small id={artworkHelp}>{value.artwork?.name ?? "PNG, JPEG, or WebP · up to 2 MB"}</small>
                </span>
              </label>
              {value.artwork && <button className="launch-remove-image" type="button" onClick={() => {
                set({ artwork: null });
                if (fileInput.current) {
                  fileInput.current.value = "";
                  fileInput.current.focus();
                }
              }}>Remove artwork</button>}
            </div>
            <label>Token bio
              <textarea value={value.bio} onChange={event => set({ bio: event.target.value })} maxLength={160} placeholder="Optional" />
            </label>
          </>
        ) : (
          <label>Metadata URL
            <input value={value.uri} onChange={event => set({ uri: event.target.value })} spellCheck={false} required placeholder="ipfs://… or https://…" />
          </label>
        )}
      </section>

      <section className="launch-form-group pilot-workspace-field-section">
        <StrategyLaunchControls selection={value} onChange={set} catalog={catalog} markets={markets}
          status={marketStatus} disabled={disabled} />

        <div className="launch-buy-field">
          <label className="launch-buy-amount">
            <span>Margin cap</span>
            <span className="launch-buy-input-wrap">
              <input ref={marginInput} name="margin" aria-label="Margin cap" value={value.margin}
                onChange={event => set({ margin: event.target.value })} inputMode="decimal" autoComplete="off"
                required placeholder="0.00" aria-describedby={marginHelp} />
              <span>USDC.e</span>
            </span>
          </label>
          <RubberSegment className="launch-buy-options pilot-margin-options" aria-label="Margin presets"
            items={[...marginOptions, { value: "custom", label: "Custom" }]}
            value={selectedPreset} disabled={disabled} onChange={preset => {
              if (preset === "custom") marginInput.current?.focus();
              else set({ margin: preset });
            }}
            trackColor="var(--surface)" thumbColor="var(--lime)" textColor="var(--muted)"
            activeTextColor="#10170f" size="lg" radius={9} inset={4} equalSlots
            stretch={100} squash={3} speed={1} glide={75} draggable />
          <small className="launch-buy-help" id={marginHelp}>The margin cap limits how much collateral the position can use. Position size at the cap is margin × leverage.</small>
        </div>
      </section>
    </fieldset>
  );
}
