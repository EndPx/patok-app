"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { fmtAxisPrice, fmtCompactUsd, fmtPriceUsd, wibDateTime } from "@/lib/client/format";
import type { CryptoChartPoint } from "@/lib/server/crypto-market";
import styles from "./CryptoPriceChart.module.css";

const HEIGHT = 320;
const LEFT = 8;
const TOP = 14;
const BOTTOM = HEIGHT - 34;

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
  const [pointerY, setPointerY] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gradientId = useId();
  const [width, setWidth] = useState(720);
  const right = Math.max(LEFT + 1, width - 76);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(container);
    return () => observer.disconnect();
  }, [points.length >= 2]);

  useEffect(() => {
    setActive(null);
  }, [points, range]);

  if (points.length < 2) return null;

  const first = points[0].t;
  const last = points[points.length - 1].t;
  const x = (t: number) => LEFT + ((t - first) / Math.max(1, last - first)) * (right - LEFT);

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
  const pointY = y(selected.price);
  const tooltipHeight = 80;
  const tooltipAbove = Math.max(4, pointY - tooltipHeight - 14);
  const overlapsPointer = pointerY !== null && pointerY >= tooltipAbove - 8 && pointerY <= tooltipAbove + tooltipHeight + 8;
  const belowPointer = Math.max(pointY, pointerY ?? 0) + 14;
  const tooltipTop = overlapsPointer
    ? belowPointer <= HEIGHT - tooltipHeight - 4
      ? belowPointer
      : Math.max(4, pointerY - tooltipHeight - 14)
    : tooltipAbove;

  function scrub(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (event.pointerType === "touch" && event.type === "pointermove" && !event.buttons) return;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
      const distance = Math.abs(x(points[i].t) - position.x);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    setPointerY(position.y);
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
    setPointerY(null);
    setActive(Math.max(0, Math.min(points.length - 1, next)));
  }

  return (
    <div className={styles.chart} ref={containerRef}>
      <div
        className={styles.scrubber}
        role="slider"
        tabIndex={0}
        aria-label={`${symbol} price and volume history, ${range}. Use arrow keys to inspect points.`}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${selectedPrice} at ${selectedTime}${selected.volume === null ? ", volume unavailable" : `, volume ${selectedVolume}`}`}
        onFocus={() => setActive((current) => current ?? points.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        <svg
          className={styles.svg}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="presentation"
          onPointerMove={scrub}
          onPointerDown={scrub}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") setActive(null);
          }}
          onPointerCancel={() => setActive(null)}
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
                <line x1={LEFT} x2={right} y1={y(price)} y2={y(price)} stroke="var(--separator)" strokeDasharray="3 4" />
                <text className={styles.axis} x={right + 8} y={y(price) + 4}>{fmtAxisPrice(price)}</text>
              </g>
            );
          })}
          <path d={area} fill={`url(#${gradientId})`} />
          <path d={line} fill="none" stroke={positive ? "var(--chart-5)" : "var(--danger)"} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {active !== null && (
            <g pointerEvents="none">
              <line x1={x(selected.t)} x2={x(selected.t)} y1={TOP} y2={BOTTOM} stroke="var(--muted)" strokeDasharray="3 4" />
              <line x1={LEFT} x2={right} y1={y(selected.price)} y2={y(selected.price)} stroke="var(--muted)" strokeDasharray="3 4" />
              <circle cx={x(selected.t)} cy={y(selected.price)} r="4" fill="var(--canvas)" stroke={positive ? "var(--chart-5)" : "var(--danger)"} strokeWidth="2" />
            </g>
          )}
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
        {active !== null && (
          <div
            className={styles.tooltip}
            aria-hidden="true"
            style={{
              left: Math.max(4, Math.min(width - 190, x(selected.t) + (x(selected.t) > width / 2 ? -200 : 14))),
              top: tooltipTop,
            }}
          >
            <time dateTime={selectedIso}>{selectedTime}</time>
            <span>Price <strong>{selectedPrice}</strong></span>
            <span>Volume <strong>{selectedVolume}</strong></span>
          </div>
        )}

      </div>
    </div>
  );
}
