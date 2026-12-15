"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Tilt from 16 degrees to flat as the frame scrolls into view.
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
    offset: ["start start", "end 48%"],
  });

  const rotate = useTransform(scrollYProgress, [0, 1], [16, 0]);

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
