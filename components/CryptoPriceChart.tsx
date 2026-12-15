"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { fmtAxisPrice, fmtCompactUsd, fmtPriceUsd, wibDateTime } from "@/lib/client/format";
import type { CryptoChartPoint } from "@/lib/server/crypto-market";
import styles from "./CryptoPriceChart.module.css";

const WIDTH = 720;
const HEIGHT = 268;
const LEFT = 8;
const RIGHT = 612;
const TOP = 14;
const BOTTOM = 226;

function tickLabel(ms: number, range: string): string {
  const date = new Date(ms);
  if (range === "24h") {
    return `${new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date).replace(".", ":")} WIB`;
  }
  if (range === "7d") {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta",
      weekday: "short",
      day: "2-digit",
    }).format(date);
  }
  if (range === "30d" || range === "90d") {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
    }).format(date);
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    month: "short",
    year: "2-digit",
  }).format(date);
}

export function CryptoPriceChart({
  points,
  range,
  symbol,
}: {
  points: readonly CryptoChartPoint[];
  range: string;
  symbol: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gradientId = useMemo(() => `crypto-chart-fill-${Math.random().toString(36).slice(2, 9)}`, []);

  useEffect(() => {
    setActive(null);
  }, [points, range]);

  if (points.length < 2) return null;

  const first = points[0].t;
  const last = points[points.length - 1].t;
  const x = (t: number) => LEFT + ((t - first) / Math.max(1, last - first)) * (RIGHT - LEFT);

  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    if (point.price < min) min = point.price;
    if (point.price > max) max = point.price;
  }
  const padding = (max - min || Math.max(max * 0.01, 0.000001)) * 0.14;
  const low = Math.max(0, min - padding);
  const high = max + padding;
  const y = (price: number) => BOTTOM - ((price - low) / Math.max(1e-12, high - low)) * (BOTTOM - TOP);

  const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.t).toFixed(2)},${y(point.price).toFixed(2)}`).join(" ");
  const area = `${line} L${x(points[points.length - 1].t).toFixed(2)},${BOTTOM} L${x(points[0].t).toFixed(2)},${BOTTOM} Z`;
  const positive = points[points.length - 1].price >= points[0].price;

  const index = Math.min(active ?? points.length - 1, points.length - 1);
  const selected = points[index];
  const selectedIso = new Date(selected.t).toISOString();
  const selectedTime = wibDateTime(selectedIso);
  const selectedVolume = fmtCompactUsd(selected.volume);
  const selectedPrice = fmtPriceUsd(selected.price);

  function scrub(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (position.x < LEFT - 12 || position.x > RIGHT + 12) return;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
      const distance = Math.abs(x(points[i].t) - position.x);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    setActive(best);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        next = index - 1;
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = index + 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = points.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActive(Math.max(0, Math.min(points.length - 1, next)));
  }

  return (
    <div className={styles.chart} ref={containerRef}>
      <div className={styles.readout} aria-live="off">
        <span>
          <small>Time (WIB)</small>
          <strong>{selectedTime}</strong>
        </span>
        <span>
          <small>Price</small>
          <strong>{selectedPrice}</strong>
        </span>
        <span>
          <small>Volume</small>
          <strong>{selected.volume === null ? "—" : selectedVolume}</strong>
        </span>
        <span className={styles.hint}>{active === null ? "Hover or tap the chart to inspect" : `Point ${index + 1} of ${points.length}`}</span>
      </div>
      <div
        className={styles.scrubber}
        role="slider"
        tabIndex={0}
        aria-label={`${symbol} price and volume history, ${range}. Use arrow keys to inspect points.`}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${selectedPrice} at ${selectedTime}${selected.volume === null ? ", volume unavailable" : `, volume ${selectedVolume}`}`}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        <svg
          className={styles.svg}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="presentation"
          onPointerMove={scrub}
          onPointerDown={scrub}
          onPointerLeave={(event) => {
            if (!containerRef.current?.contains(document.activeElement)) setActive(null);
          }}
        >
          <defs>
            <linearGradient id={gradientId} x2="0" y2="1">
              <stop stopColor={positive ? "var(--chart-5)" : "var(--danger)"} stopOpacity="0.22" />
              <stop offset="100%" stopColor={positive ? "var(--chart-5)" : "var(--danger)"} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((fraction) => {
            const price = low + (high - low) * fraction;
            return (
              <g key={fraction}>
                <line x1={LEFT} x2={RIGHT} y1={y(price)} y2={y(price)} stroke="var(--separator)" strokeDasharray="3 4" />
                <text className={styles.axis} x={RIGHT + 8} y={y(price) + 4}>{fmtAxisPrice(price)}</text>
              </g>
            );
          })}
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} fill="none" stroke={positive ? "var(--chart-5)" : "var(--danger)"} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <line x1={x(selected.t)} x2={x(selected.t)} y1={TOP} y2={BOTTOM} stroke="var(--muted)" strokeDasharray="3 4" />
          <circle cx={x(selected.t)} cy={y(selected.price)} r="4" fill="var(--canvas)" stroke={positive ? "var(--chart-5)" : "var(--danger)"} strokeWidth="2" />
          {[0, 0.5, 1].map((fraction) => {
            const t = first + (last - first) * fraction;
            return (
              <text
                key={fraction}
                className={styles.axis}
                x={x(t)}
                y={HEIGHT - 8}
                textAnchor={fraction === 0 ? "start" : fraction === 1 ? "end" : "middle"}
              >
                {tickLabel(t, range)}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
