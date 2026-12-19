/** Only tag the known instruments in generated tape commentary and spread labels.
 * Capitalized terms like CPI or AI in the same sentence are not tickers. */
export function TapeSymbols({ text }: { text: string }) {
  return text.split(/\b(SPY|QQQ|IWM|HYG|LQD|TLT|VIXY)\b/g).map((part, index) =>
    index % 2 ? (
      <span key={index} data-chart-symbol={part}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}
