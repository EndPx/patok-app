"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";

export interface OrbitNode {
  id: string;
  title: string;
  /** Local image URL or any node; missing falls back to initials. */
  logo?: ReactNode;
  /** Extra words for screen readers, after the title. */
  meta?: string;
  live?: boolean;
}

export interface OrbitHub {
  logo?: ReactNode;
  label?: string;
  caption?: string;
}

export interface RadialOrbitProps {
  nodes: OrbitNode[];
  rings?: 1 | 2;
  hub?: OrbitHub;
  activeId?: string;
  defaultActiveId?: string;
  onActiveChange?: (id: string) => void;
  /** Nodes drawn with a soft ring, for the ones connected to the active node. */
  relatedIds?: string[];
  autoRotate?: boolean;
  className?: string;
}

export interface OrbitItem extends OrbitNode {
  subtitle?: string;
  description?: string;
  content?: ReactNode;
}

export interface RadialOrbitalTimelineProps {
  items: OrbitItem[];
  eyebrow?: string;
  title?: string;
  description?: string;
  hub?: OrbitHub;
  rings?: 1 | 2;
  autoRotate?: boolean;
  defaultActiveId?: string;
  onActiveChange?: (id: string) => void;
  className?: string;
}

const SOFT = "ease-[cubic-bezier(0.22,1,0.36,1)]";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SURFACE =
  "shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-16px_rgba(0,0,0,0.18)]";

const RINGS = {
  outer: { radius: 41, single: 34, node: "size-12 sm:size-14", seconds: 110, dir: 1, offset: 0 },
  inner: { radius: 23, single: 23, node: "size-10 sm:size-12", seconds: 82, dir: -1, offset: 60 },
} as const;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION).matches;
}

/** Observe an element once / continuously with IntersectionObserver. */
function useInView<T extends Element>(
  ref: RefObject<T | null>,
  options: { amount?: number; once?: boolean } = {},
) {
  const { amount = 0.15, once = false } = options;
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { threshold: amount },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, amount, once]);

  return inView;
}

export function LogoPlate({
  title,
  logo,
  className,
}: {
  title: string;
  logo?: ReactNode;
  className?: string;
}) {
  if (logo) {
    return (
      <span
        className={cn(
          "grid place-items-center overflow-hidden rounded-full bg-[#eef2f8]",
          className,
        )}
      >
        {logo}
      </span>
    );
  }
  const initials = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
  return (
    <span
      className={cn(
        "grid place-items-center rounded-full bg-[#1c2740] text-xs font-semibold text-[#dfe4ff]",
        className,
      )}
    >
      {initials || "?"}
    </span>
  );
}

/**
 * Orbit stage adapted from the Avara RadialOrbitalTimeline reference: nodes sit
 * on one or two rings, turn upright as the rings rotate, and are buttons, so
 * every agent is reachable by pointer and keyboard. Rotation pauses on hover,
 * focus, when off-screen, and for prefers-reduced-motion.
 */
export function RadialOrbit({
  nodes,
  rings = 2,
  hub = { label: "Hub" },
  activeId,
  defaultActiveId,
  onActiveChange,
  relatedIds,
  autoRotate = true,
  className,
}: RadialOrbitProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const spins = useRef<Animation[]>([]);
  const intro = useRef<Animation[]>([]);
  const [own, setOwn] = useState(defaultActiveId ?? nodes[0]?.id ?? "");
  const [still, setStill] = useState(false);
  const current = activeId ?? own;

  const inView = useInView(stageRef, { amount: 0.15 });
  const introSeen = useInView(stageRef, { amount: 0.15, once: true });

  const related = useMemo(() => new Set(relatedIds), [relatedIds]);

  const orbits = useMemo(() => {
    const outer: OrbitNode[] = [];
    const inner: OrbitNode[] = [];
    nodes.forEach((node, index) =>
      (rings === 2 && index % 2 === 1 ? inner : outer).push(node),
    );
    return { outer, inner };
  }, [nodes, rings]);

  const select = useCallback(
    (id: string) => {
      setOwn(id);
      onActiveChange?.(id);
    },
    [onActiveChange],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !autoRotate || prefersReducedMotion() || typeof stage.animate !== "function") return;
    const made: Animation[] = [];
    stage.querySelectorAll<HTMLElement>("[data-ring]").forEach((ring) => {
      const turn = 360 * Number(ring.dataset.dir);
      const options = { duration: Number(ring.dataset.seconds) * 1000, iterations: Infinity };
      made.push(ring.animate([{ rotate: "0deg" }, { rotate: `${turn}deg` }], options));
      ring.querySelectorAll<HTMLElement>("[data-counter]").forEach((node) => {
        made.push(node.animate([{ rotate: "0deg" }, { rotate: `${-turn}deg` }], options));
      });
    });
    spins.current = made;
    return () => made.forEach((animation) => animation.cancel());
  }, [autoRotate, orbits]);

  useEffect(() => {
    const run = inView && !still;
    spins.current.forEach((animation) => (run ? animation.play() : animation.pause()));
  }, [inView, still, autoRotate, orbits]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || prefersReducedMotion() || typeof stage.animate !== "function") return;
    const made = Array.from(stage.querySelectorAll<HTMLElement>("[data-face]")).map((element, index) =>
      element.animate(
        [
          { opacity: 0, transform: "scale(0.5)", filter: "blur(6px)" },
          { opacity: 1, transform: "none", filter: "blur(0px)" },
        ],
        {
          duration: 450,
          delay: index * 55,
          easing: "cubic-bezier(0.215, 0.61, 0.355, 1)",
          fill: "backwards",
        },
      ),
    );
    made.forEach((animation) => animation.pause());
    intro.current = made;
    return () => made.forEach((animation) => animation.cancel());
  }, []);

  useEffect(() => {
    if (introSeen) intro.current.forEach((animation) => animation.play());
  }, [introSeen]);

  const ringList = [
    { key: "outer" as const, list: orbits.outer },
    ...(rings === 2 ? [{ key: "inner" as const, list: orbits.inner }] : []),
  ];

  return (
    <div
      ref={stageRef}
      onPointerEnter={(event) => event.pointerType !== "touch" && setStill(true)}
      onPointerLeave={() => setStill(false)}
      onFocus={() => setStill(true)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setStill(false)}
      className={cn("relative mx-auto aspect-square w-full max-w-[min(100%,30rem)]", className)}
    >
      <div
        aria-hidden
        className="absolute inset-[8%] rounded-full bg-[radial-gradient(circle,rgba(76,96,240,0.18),transparent_68%)]"
      />
      <svg viewBox="0 0 100 100" aria-hidden className="absolute inset-0 size-full text-foreground/15">
        {ringList.map(({ key }) => (
          <circle
            key={key}
            cx="50"
            cy="50"
            r={rings === 1 ? RINGS[key].single : RINGS[key].radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            strokeDasharray="1 5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>

      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <div
          data-face
          className={cn(
            "flex size-[4.75rem] flex-col items-center justify-center gap-0.5 rounded-full bg-card text-center sm:size-24",
            SURFACE,
          )}
        >
          {hub.logo !== undefined ? (
            <LogoPlate title={hub.label ?? ""} logo={hub.logo} className="size-10 sm:size-12" />
          ) : (
            <span className="text-base font-semibold tracking-tight text-foreground sm:text-xl">
              {hub.label}
            </span>
          )}
          {hub.caption && (
            <span className="text-[10px] text-muted-foreground sm:text-xs">{hub.caption}</span>
          )}
        </div>
      </div>

      {ringList.map(({ key, list }) => {
        const ring = RINGS[key];
        const radius = rings === 1 ? ring.single : ring.radius;
        return (
          <div
            key={key}
            data-ring
            data-dir={ring.dir}
            data-seconds={ring.seconds}
            className="pointer-events-none absolute inset-0"
          >
            {list.map((node, index) => {
              const angle = ((index / list.length) * 360 - 90 + ring.offset) * (Math.PI / 180);
              const on = node.id === current;
              return (
                <div
                  key={node.id}
                  className={cn("absolute", on ? "z-20" : "z-10")}
                  style={{
                    left: `${50 + radius * Math.cos(angle)}%`,
                    top: `${50 + radius * Math.sin(angle)}%`,
                    transform: "translate(-50%, -50%)",
                  }}
                >
                  <span data-counter className="group/node relative block">
                    <button
                      type="button"
                      data-face
                      aria-label={node.meta ? `${node.title}, ${node.meta}` : node.title}
                      aria-pressed={on}
                      onClick={() => select(node.id)}
                      className={cn(
                        "pointer-events-auto relative grid cursor-pointer place-items-center rounded-full transition-[transform,opacity,box-shadow] duration-500",
                        SOFT,
                        FOCUS,
                        ring.node,
                        on
                          ? "scale-110 ring-2 ring-primary/45 ring-offset-2 ring-offset-card"
                          : related.has(node.id)
                            ? "ring-2 ring-primary/25 ring-offset-2 ring-offset-card"
                            : "hover:scale-105",
                        SURFACE,
                      )}
                    >
                      <LogoPlate title={node.title} logo={node.logo} className="size-full" />
                      {node.live && (
                        <span className="absolute -right-0.5 -top-0.5 grid size-3 place-items-center rounded-full bg-card">
                          <span className="relative inline-flex size-2">
                            <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/40 motion-reduce:animate-none" />
                            <span className="relative size-2 rounded-full bg-emerald-400" />
                          </span>
                        </span>
                      )}
                    </button>
                    <span
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-[opacity,filter,translate] duration-500 sm:text-xs",
                        SOFT,
                        SURFACE,
                        on
                          ? "translate-y-0 opacity-100"
                          : "translate-y-1 opacity-0 blur-sm group-hover/node:translate-y-0 group-hover/node:opacity-100 group-hover/node:blur-none",
                      )}
                    >
                      {node.title}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Full orbital tutorial card adapted from Avara's RadialOrbitalTimeline.
 * Pick a node on the orbit or from the list to show that agent's setup steps.
 */
export default function RadialOrbitalTimeline({
  items,
  eyebrow = "Agent setup",
  title = "Connect an agent to Patok",
  description = "Pick a client on the orbit or from the list to see its MCP setup command.",
  hub = { label: "Patok", caption: "MCP" },
  rings = 2,
  autoRotate = true,
  defaultActiveId,
  onActiveChange,
  className,
}: RadialOrbitalTimelineProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState(defaultActiveId ?? items[0]?.id ?? "");
  const introSeen = useInView(rootRef, { amount: 0.15, once: true });
  const intro = useRef<Animation[]>([]);

  const active = items.find((item) => item.id === activeId) ?? items[0];
  const nodes = useMemo<OrbitNode[]>(
    () =>
      items.map((item, index) => ({
        id: item.id,
        title: item.title,
        logo: item.logo,
        meta: item.subtitle,
        live: index === 0,
      })),
    [items],
  );

  const select = useCallback(
    (id: string) => {
      setActiveId(id);
      onActiveChange?.(id);
    },
    [onActiveChange],
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion() || typeof root.animate !== "function") return;
    const made = Array.from(root.querySelectorAll<HTMLElement>("[data-intro]")).map((element, index) =>
      element.animate(
        [
          { opacity: 0, transform: "translateY(14px)", filter: "blur(10px)" },
          { opacity: 1, transform: "none", filter: "blur(0px)" },
        ],
        {
          duration: 450,
          delay: 200 + Math.min(index, 12) * 45,
          easing: "cubic-bezier(0.215, 0.61, 0.355, 1)",
          fill: "backwards",
        },
      ),
    );
    made.forEach((animation) => animation.pause());
    intro.current = made;
    return () => made.forEach((animation) => animation.cancel());
  }, []);

  useEffect(() => {
    if (introSeen) intro.current.forEach((animation) => animation.play());
  }, [introSeen]);

  if (!active) return null;

  return (
    <div
      ref={rootRef}
      className={cn(
        "mx-auto w-full max-w-5xl rounded-[1.75rem] bg-card p-4 ring-1 ring-border shadow-[0_1px_2px_rgb(0_0_0/0.04),0_18px_40px_-24px_rgb(0_0_0/0.22)] sm:p-6 lg:p-8",
        className,
      )}
    >
      <header className="flex flex-col gap-2">
        <p data-intro className="m-0 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
          {eyebrow}
        </p>
        <h2 data-intro className="m-0 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {title}
        </h2>
        <p data-intro className="m-0 max-w-2xl text-sm text-muted-foreground">
          {description}
        </p>
      </header>

      <div className="mt-5 grid gap-5 sm:mt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-center lg:gap-8">
        <RadialOrbit
          nodes={nodes}
          rings={rings}
          hub={hub}
          activeId={active.id}
          onActiveChange={select}
          autoRotate={autoRotate}
        />

        <div className="flex min-w-0 flex-col gap-3">
          <section
            aria-live="polite"
            data-intro
            className="flex min-h-[17.5rem] min-w-0 flex-col gap-3 rounded-[1.25rem] bg-[#0b1019] p-4 ring-1 ring-border/70 sm:p-5"
          >
            <div className="flex items-start gap-3">
              <LogoPlate
                title={active.title}
                logo={active.logo}
                className={cn("size-11 shrink-0 sm:size-12", SURFACE)}
              />
              <div className="min-w-0 flex-1">
                <h3 className="m-0 truncate text-base font-semibold text-foreground">{active.title}</h3>
                {active.subtitle && (
                  <p className="m-0 text-xs text-muted-foreground">{active.subtitle}</p>
                )}
              </div>
            </div>
            {active.description && (
              <p className="m-0 text-sm leading-relaxed text-muted-foreground">{active.description}</p>
            )}
            {active.content}
          </section>

          <div className="flex flex-col gap-2" role="group" aria-label="Agent clients">
            {items.map((item) => {
              const on = item.id === active.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-intro
                  aria-pressed={on}
                  onClick={() => select(item.id)}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-2xl px-2 py-1.5 text-left transition-colors duration-300",
                    SOFT,
                    FOCUS,
                    on ? "bg-[#151d2c]" : "hover:bg-[#111827]",
                  )}
                >
                  <LogoPlate
                    title={item.title}
                    logo={item.logo}
                    className={cn("size-8 shrink-0", SURFACE)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{item.title}</span>
                    {item.subtitle && (
                      <span className="block truncate text-xs text-muted-foreground">{item.subtitle}</span>
                    )}
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 rounded-full",
                      on ? "bg-primary" : "bg-foreground/20",
                    )}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

