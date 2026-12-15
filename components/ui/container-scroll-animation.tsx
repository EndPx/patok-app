"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Perspective scroll frame: 1000px perspective, tilt 20deg -> 0 on scroll,
 * with a gentle rise and scale. The frame stays in normal document flow, so
 * mobile gets its natural content height instead of a fixed viewport spacer.
 */
export function ContainerScroll({
  titleComponent,
  children,
  className,
}: {
  titleComponent: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 0.95", "start 0.28"],
  });

  const rotate = useTransform(scrollYProgress, [0, 1], [20, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.93, 1]);
  const y = useTransform(scrollYProgress, [0, 1], [52, 0]);

  return (
    <div
      ref={ref}
      className={cn("patok-scroll", className)}
      style={{ perspective: "1000px" }}
      data-container-scroll
    >
      <div className="patok-scroll-title">{titleComponent}</div>
      <motion.div
        className="patok-scroll-card"
        style={
          reduced
            ? undefined
            : {
                rotateX: rotate,
                scale,
                y,
                transformOrigin: "50% 50%",
                transformStyle: "preserve-3d",
              }
        }
      >
        {children}
      </motion.div>
    </div>
  );
}

export default ContainerScroll;
