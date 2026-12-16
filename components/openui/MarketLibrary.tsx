"use client";

import { createContext, useContext, useId, useState } from "react";
import { action, createLibrary, defineAction, defineComponent, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";

const ranges = ["24h", "7d", "30d"] as const;
export const MarketPoints = createContext<readonly { t: number; p: number }[]>([]);

const ChangeRange = defineAction({
  name: "ChangeRange",
  description: "Show market prices over a different time range.",
  params: z.object({ symbol: z.enum(["SOL", "JUP", "USDC"]), range: z.enum(ranges) }),
});

export function PriceChart({ symbol }: { symbol: string }) {
  const points = useContext(MarketPoints);
  const [active, setActive] = useState<number | null>(null);
  const gradient = useId();
  if (points.length < 2) return <p className="chart-empty">Price history is unavailable.</p>;

  const low = Math.min(...points.map(({ p }) => p));
  const high = Math.max(...points.map(({ p }) => p));
  const width = 480;
  const height = 150;
  const span = high - low;
  const start = points[0].t;
  const duration = Math.max(points.at(-1)!.t - start, 1);
  const plotted = points.map(({ p, t }) => [
    8 + ((t - start) / duration) * (width - 16),
    span === 0 ? height / 2 : height - 12 - ((p - low) / span) * (height - 25),
  ]);
  const line = plotted.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" ");
  const index = active == null ? points.length - 1 : Math.min(active, points.length - 1);
  const point = points[index];
  const [x, y] = plotted[index];

  const formatPrice = (value: number) => value.toLocaleString("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 5,
  });

  return (
    <>
        <div className="market-plot">
      {active != null && (
        <div className="market-tooltip" aria-hidden="true" style={{ insetInlineStart: (x / width > 0.66 ? "auto" : "10px"), insetInlineEnd: (x / width > 0.66 ? "10px" : "auto") }}>
          <strong>{formatPrice(point.p)}</strong>
          <time dateTime={new Date(point.t).toISOString()}>{new Date(point.t).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC</time>
        </div>
      )}
      <svg
        className="market-svg"
        viewBox={"0 0 " + width + " " + height}
        role="slider"
        tabIndex={0}
        aria-label={symbol + " price history in USD"}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={point.p + " USD, " + new Date(point.t).toUTCString()}
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - bounds.left) / bounds.width;
          const mouseX = ratio * width;
          const nearest = plotted.reduce((best, item, i) =>
            Math.abs(item[0] - mouseX) < Math.abs(plotted[best][0] - mouseX) ? i : best, 0);
          setActive(nearest);
        }}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive(index)}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          const next = {
            ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
            Home: 0, End: points.length - 1,
          }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          setActive(Math.max(0, Math.min(points.length - 1, next)));
        }}
      >
        <defs>
          <linearGradient id={gradient} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[26, 70, 114].map((level) => <line key={level} x1="8" x2={width - 8} y1={level} y2={level} className="market-grid" />)}
        <polygon points={"8," + height + " " + line + " " + (width - 8) + "," + height} fill={"url(#" + gradient + ")"} />
        <polyline points={line} stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" strokeLinecap="round" />
        {active != null && <>
          <line x1={x} x2={x} y1="8" y2={height} className="market-crosshair" />
          <circle cx={x} cy={y} r="4" fill="currentColor" />
        </>}
      </svg>
    </div>
    <dl className="market-range-stats">
      <div><dt>Range high</dt><dd>{formatPrice(high)}</dd></div>
      <div><dt>Range low</dt><dd>{formatPrice(low)}</dd></div>
      <div><dt>Range change</dt><dd>{((points.at(-1)!.p / points[0].p - 1) * 100).toFixed(2)}%</dd></div>
    </dl>
    </>
  );
}

const MarketCard = defineComponent({
  name: "MarketCard",
  description: "Interactive Patok market chart backed by CoinGecko.",
  props: z.object({
    symbol: z.enum(["SOL", "JUP", "USDC"]),
    range: z.enum(ranges),
    price: z.string(),
    change: z.string(),
    status: z.string(),
    attribution: z.string(),
    day: action(),
    week: action(),
    month: action(),
  }),
  component: ({ props }) => {
    const trigger = useTriggerAction();
    const actions = { "24h": props.day, "7d": props.week, "30d": props.month };
    return (
      <section className="market-card" aria-label={props.symbol + " market"} data-openui-component="MarketCard">
        <header className="market-head">
          <div>
            <h1>{props.symbol} / USD</h1>
            <div className="market-price">{props.price}</div>
            {props.change && <div className={props.change.startsWith("-") ? "price-down" : "price-up"}>{props.change}</div>}
          </div>
          <div className="market-ranges" role="group" aria-label="Price history range">
            {ranges.map((range) => (
              <button key={range} type="button" aria-pressed={range === props.range} onClick={() => {
                if (range !== props.range) trigger(range, undefined, actions[range]);
              }}>{range.toUpperCase()}</button>
            ))}
          </div>
        </header>
        <PriceChart key={props.symbol + props.range} symbol={props.symbol} />
        <footer>{props.attribution}{props.status && <span>{props.status}</span>}</footer>
      </section>
    );
  },
});

export const marketOpenUiLibrary = createLibrary({
  root: "MarketCard",
  components: [MarketCard],
  actions: [ChangeRange],
});
