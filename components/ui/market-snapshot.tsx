"use client";

import { useId, useState, type PointerEvent } from "react";
import { chartTick, fmtAxisPrice, fmtPriceUsd, wibDateTime } from "@/lib/client/format";
import type { RangeKey } from "@/lib/domain/schemas";

type Point = { t: number; p: number };
const WIDTH = 640;
const HEIGHT = 244;
const RIGHT = 574;
const TOP = 14;
const BOTTOM = 216;

export function MarketSnapshot({ points, range, symbol }: {
  points: readonly Point[];
  range: RangeKey;
  symbol: string;
}) {
  const gradient = useId();
  const [active, setActive] = useState<number | null>(null);
  if (points.length < 2) return null;

  const first = points[0].t;
  const last = points[points.length - 1].t;
  const x = (t: number) => 4 + (t - first) / Math.max(1, last - first) * (RIGHT - 4);
  const prices = points.map(({ p }) => p);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const padding = (max - min || Math.max(max * 0.01, 0.00001)) * 0.15;
  const low = Math.max(0, min - padding);
  const high = max + padding;
  const y = (p: number) => BOTTOM - (p - low) / (high - low) * (BOTTOM - TOP);

  const intervals = points.slice(1).map(({ t }, i) => t - points[i].t).filter((n) => n > 0);
  const sorted = intervals.toSorted((a, b) => a - b);
  const gapLimit = (sorted[Math.floor(sorted.length / 2)] ?? Infinity) * 2.5;
  const segments: Point[][] = [[points[0]]];
  points.slice(1).forEach((point, i) => {
    if (point.t - points[i].t > gapLimit) segments.push([]);
    segments[segments.length - 1].push(point);
  });

  const index = Math.min(active ?? points.length - 1, points.length - 1);
  const selected = points[index];
  const timestamp = wibDateTime(new Date(selected.t).toISOString());
  const elapsed = index > 0 ? selected.t - points[index - 1].t : null;
  const gap = elapsed !== null && elapsed > gapLimit;

  function scrub(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const nearest = points.reduce((best, point, i) =>
      Math.abs(x(point.t) - position.x) < Math.abs(x(points[best].t) - position.x) ? i : best, 0);
    setActive(nearest);
  }

  return (
    <div className="market-snapshot">
      <div className="snapshot-reading" aria-hidden="true">
        <strong>{fmtPriceUsd(selected.p)}</strong>
        <span>{timestamp}{gap ? " · gap before this point" : ""}</span>
      </div>
      <div
        className="snapshot-scrubber"
        role="slider"
        tabIndex={0}
        aria-label={`${symbol} price history, ${range}. Use arrow keys to inspect observations.`}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${fmtPriceUsd(selected.p)} at ${timestamp}${gap ? ", gap before this point" : ""}`}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          let next: number;
          switch (event.key) {
            case "ArrowLeft": case "ArrowDown": next = index - 1; break;
            case "ArrowRight": case "ArrowUp": next = index + 1; break;
            case "Home": next = 0; break;
            case "End": next = points.length - 1; break;
            default: return;
          }
          event.preventDefault();
          setActive(Math.max(0, Math.min(points.length - 1, next)));
        }}
      >
        <svg className="chart-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true"
          onPointerMove={scrub} onPointerDown={scrub}
          onPointerLeave={(event) => {
            if (!document.activeElement?.contains(event.currentTarget)) setActive(null);
          }}>
          <defs>
            <linearGradient id={gradient} x2="0" y2="1">
              <stop stopColor="var(--chart-1)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((fraction) => {
            const price = low + (high - low) * fraction;
            return <g key={fraction}>
              <line x1="4" x2={RIGHT} y1={y(price)} y2={y(price)} stroke="var(--separator)" strokeDasharray="3 4" />
              <text className="chart-axis-label" x={RIGHT + 8} y={y(price) + 4}>{fmtAxisPrice(price)}</text>
            </g>;
          })}
          {segments.map((segment) => {
            const start = segment[0];
            const end = segment[segment.length - 1];
            if (segment.length === 1) return <circle key={start.t} cx={x(start.t)} cy={y(start.p)} r="2" fill="var(--chart-1)" />;
            const line = segment.map(({ t, p }, i) => `${i ? "L" : "M"}${x(t)},${y(p)}`).join(" ");
            return <g key={start.t}>
              <path d={`${line} L${x(end.t)},${BOTTOM} L${x(start.t)},${BOTTOM} Z`} fill={`url(#${gradient})`} />
              <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" />
            </g>;
          })}
          <line x1={x(selected.t)} x2={x(selected.t)} y1={TOP} y2={BOTTOM} stroke="var(--muted)" strokeDasharray="3 4" />
          <circle cx={x(selected.t)} cy={y(selected.p)} r="4" fill="var(--canvas)" stroke="var(--chart-1)" strokeWidth="2" />
          {[0, 0.5, 1].map((fraction) => {
            const t = first + (last - first) * fraction;
            return <text key={fraction} className="chart-axis-label" x={x(t)} y={HEIGHT - 7}
              textAnchor={fraction === 0 ? "start" : fraction === 1 ? "end" : "middle"}>{chartTick(t, range)}</text>;
          })}
        </svg>
      </div>
    </div>
  );
}
