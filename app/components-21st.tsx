"use client";

import {animate, motion} from "motion/react";
import {useEffect, useId, useRef, useState, type PointerEvent, type ReactNode} from "react";
import {Icon, type IconName} from "./icons";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const EASE_GLIDE = [0.32, 0.72, 0, 1] as const;

/**
 * 21st.dev animated tabular currency counter: springs smoothly toward updated values
 * while keeping DOM text clean for copy-paste, Ctrl+F, and assistive tech.
 */
export function SlidingNumber({
  value,
  format,
  reduced,
}: {
  value: number;
  format: (n: number) => string;
  reduced: boolean;
}) {
  const [display, setDisplay] = useState(value);
  const previous = useRef(value);

  useEffect(() => {
    if (reduced || !Number.isFinite(value)) {
      previous.current = value;
      setDisplay(value);
      return;
    }
    const start = Number.isFinite(previous.current) ? previous.current : 0;
    if (start === value) return;
    const controls = animate(start, value, {
      duration: 0.45,
      ease: EASE_OUT,
      onUpdate: latest => {
        const rounded = Math.round(latest);
        previous.current = rounded;
        setDisplay(rounded);
      },
      onComplete: () => {
        previous.current = value;
        setDisplay(value);
      },
    });
    return () => controls.stop();
  }, [value, reduced]);

  const text = format(reduced ? value : display);
  if (reduced) return <span className="atlas-21-number">{text}</span>;

  return (
    <motion.span
      key={value}
      className="atlas-21-number"
      initial={{y: 4, opacity: 0.72}}
      animate={{y: 0, opacity: 1}}
      transition={{type: "spring", stiffness: 320, damping: 28}}
    >
      {text}
    </motion.span>
  );
}

/**
 * 21st.dev @henriquegpb Glide Pill Tabs / @emiralbayrak038 Segmented Tabs / @shadcnstore Sliding Tabs.
 */
export function SlidingTabs<T extends string>({
  items,
  value,
  onChange,
  label,
  reduced,
  variant = "neutral",
  roleMode = "group",
}: {
  items: readonly {id: T; label: string; count?: number; ariaLabel?: string; icon?: IconName}[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  reduced: boolean;
  variant?: "neutral" | "hero" | "capsule";
  roleMode?: "group" | "tablist";
}) {
  const layoutId = useId();
  const [hovered, setHovered] = useState<T | null>(null);
  return (
    <div
      className={"atlas-21-tabs is-" + variant}
      role={roleMode}
      aria-label={label}
      onMouseLeave={() => setHovered(null)}
    >
      {items.map(item => {
        const active = item.id === value;
        const showHover = !reduced && hovered === item.id && !active;
        return (
          <button
            key={item.id}
            type="button"
            role={roleMode === "tablist" ? "tab" : undefined}
            aria-label={item.ariaLabel}
            aria-selected={roleMode === "tablist" ? active : undefined}
            aria-pressed={roleMode === "group" ? active : undefined}
            data-active={active}
            onMouseEnter={() => setHovered(item.id)}
            onClick={() => onChange(item.id)}
          >
            {showHover && (
              <motion.span
                layoutId={`hover-${layoutId}`}
                className="atlas-21-tab-hover"
                aria-hidden="true"
                transition={{duration: 0.24, ease: EASE_GLIDE}}
              />
            )}
            {active && (
              <motion.span
                layoutId={reduced ? undefined : `tab-${layoutId}`}
                className="atlas-21-tab-thumb"
                aria-hidden="true"
                transition={reduced ? {duration: 0} : {duration: 0.34, ease: EASE_GLIDE}}
              />
            )}
            <span className="atlas-21-tab-label">
              {item.icon && <Icon name={item.icon} />}
              {item.label}
              {typeof item.count === "number" && item.count > 0 && (
                <span className="atlas-21-tab-count">{item.count}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Minimal 21st.dev pointer-reactive spotlight surface with hairline edge.
 */
export function SpotlightSurface({
  className = "",
  reduced,
  children,
  label,
}: {
  className?: string;
  reduced: boolean;
  children: ReactNode;
  label?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (reduced || event.pointerType !== "mouse" || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    ref.current.style.setProperty("--spot-x", `${Math.round(event.clientX - rect.left)}px`);
    ref.current.style.setProperty("--spot-y", `${Math.round(event.clientY - rect.top)}px`);
  }
  return (
    <section
      ref={ref}
      aria-label={label}
      className={"atlas-21-spotlight " + className}
      onPointerMove={onPointerMove}
    >
      {children}
    </section>
  );
}

/**
 * Semantic status pill inspired by Shopify Polaris 2 `s-badge` tones.
 */
export function StatusBadge({
  tone = "neutral",
  dot = false,
  children,
}: {
  tone?: "neutral" | "success" | "info" | "warning" | "critical";
  dot?: boolean;
  children: ReactNode;
}) {
  return (
    <span className="atlas-21-badge" data-tone={tone}>
      {dot && <i className="atlas-21-badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
