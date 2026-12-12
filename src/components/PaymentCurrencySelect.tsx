import { Select } from "@base-ui/react/select";
import "./tradePayment.css";

export type PaymentCurrency = "weth" | "usdc";

export const quoteAssets = [
  { value: "weth", label: "WETH", icon: "/eth.svg", description: "Wrapped Ether" },
  { value: "usdc", label: "USDC.e", icon: "/usdc.svg", description: "Bridged USDC" },
] as const;

export function MarketQuoteAssetSelect({
  value,
  onChange,
}: {
  value: PaymentCurrency;
  onChange: (value: PaymentCurrency) => void;
}) {
  return (
    <div className="market-quote-filter">
      <span>Quote asset</span>
      <PaymentCurrencySelect
        value={value}
        quoteSymbol="WETH"
        disabled={false}
        stablecoinAvailable
        onChange={onChange}
        label="Quote asset"
      />
    </div>
  );
}

export function PaymentCurrencySelect({
  value,
  quoteSymbol,
  disabled,
  stablecoinAvailable,
  onChange,
  label = "Payment currency",
}: {
  value: PaymentCurrency;
  quoteSymbol: string;
  disabled: boolean;
  stablecoinAvailable: boolean;
  label?: string;
  onChange: (value: PaymentCurrency) => void;
}) {
  const items = [
    { ...quoteAssets[0], label: quoteSymbol },
    quoteAssets[1],
  ];
  const selected = value === "usdc" ? items[1] : items[0];
  return (
    <Select.Root
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next === "weth" || next === "usdc") onChange(next);
      }}
    >
      <Select.Trigger
        className="payment-currency-trigger"
        aria-label={label}
      >
        <img src={selected.icon} alt="" width="22" height="22" />
        <span>{selected.label}</span>
        <Select.Icon className="payment-currency-chevron">
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="m3 4.5 3 3 3-3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          side="bottom"
          align="end"
          sideOffset={8}
          alignItemWithTrigger={false}
          className="payment-currency-positioner"
        >
          <Select.Popup className="payment-currency-menu">
            <Select.List>
              {items.map((item) => (
                <Select.Item
                  key={item.value}
                  value={item.value}
                  disabled={item.value === "usdc" && !stablecoinAvailable}
                  className="payment-currency-option"
                >
                  <img src={item.icon} alt="" width="28" height="28" />
                  <Select.ItemText>{item.label}</Select.ItemText>
                  <Select.ItemIndicator className="payment-currency-check">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="m3.5 8 3 3 6-6"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
