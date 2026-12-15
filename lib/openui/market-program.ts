import type { MarketSnapshot } from "@/lib/server/market-service";

export function buildMarketOpenUiProgram(snapshot: MarketSnapshot) {
  const { chart } = snapshot;
  const quote = snapshot.assets.find((asset) => asset.symbol === chart.symbol);
  const last = chart.points.at(-1);
  const dollars = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
  const price = quote?.priceUsd ?? last?.p;
  const change = quote?.change24hPct;
  const priceLabel = price == null ? "Price unavailable" : dollars.format(price);
  const changeLabel = change == null ? "" : (change > 0 ? "+" : "") + change.toFixed(2) + "% today";
  const status = chart.stale || quote?.priceStale ? "Cached market data" : chart.error ? "Chart unavailable" : "";
  const strings = [chart.symbol, chart.range, priceLabel, changeLabel, status, chart.attribution];
  const rangeActions = ["24h", "7d", "30d"].map((range) =>

    "@ChangeRange(" + JSON.stringify(chart.symbol) + ", " + JSON.stringify(range) + ")",
  );

  return {
    kind: "market" as const,
    program: "root = MarketCard(" + [...strings.map((value) => JSON.stringify(value)), ...rangeActions].join(", ") + ")",
  };
}
