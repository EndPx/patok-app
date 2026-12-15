"use client";

import { useRef, useState, type ReactNode } from "react";
import { motion, useAnimationFrame, useMotionValue, useReducedMotion } from "framer-motion";
import { Pause, Play } from "lucide-react";
import useMeasure from "react-use-measure";
import { cn } from "@/lib/utils";

/**
 * Seamless logo strip built from two identical copies. Speed is pixels per
 * second; motion pauses on hover, on keyboard focus, via the Pause button, and
 * under prefers-reduced-motion. The duplicate copy is inert and hidden from
 * assistive tech so logos are announced once.
 */
export function InfiniteSlider({
  children,
  speed = 42,
  gap = 20,
  reverse = false,
  className,
  ariaLabel = "Patok integrations and assets",
}: {
  children: ReactNode;
  speed?: number;
  gap?: number;
  reverse?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const [measureRef, { width }] = useMeasure();
  const x = useMotionValue(0);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const runningRef = useRef(false);
  runningRef.current = !paused && !hovered && !focused && !reduced && width > 0;

  useAnimationFrame((_time, delta) => {
    if (!runningRef.current || width <= 0) return;
    const step = (speed * Math.min(delta, 64)) / 1000;
    let next = x.get() + (reverse ? step : -step);
    // Keep the offset inside (-width, 0] so the two copies always overlap the viewport.
    next = ((next % width) + width) % width;
    if (next > 0) next -= width;
    x.set(next);
  });

  return (
    <div className={cn("patok-slider", className)}>
      <div
        className="patok-slider-viewport"
        role="group"
        aria-label={ariaLabel}
        onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        <motion.div className="patok-slider-track" style={{ x }}>
          <div
            ref={measureRef}
            className="patok-slider-group"
            style={{ gap: `${gap}px`, paddingRight: `${gap}px` }}
          >
            {children}
          </div>
          <div
            className="patok-slider-group patok-slider-clone"
            style={{ gap: `${gap}px`, paddingRight: `${gap}px` }}
            aria-hidden="true"
            inert
          >
            {children}
          </div>
        </motion.div>
      </div>

      <div className="patok-slider-controls">
        <button
          type="button"
          className="patok-slider-toggle"
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          {paused ? "Play motion" : "Pause motion"}
        </button>
        <span className="patok-slider-caption">Pauses on hover, focus, or reduced motion</span>
      </div>
    </div>
  );
}

export default InfiniteSlider;
