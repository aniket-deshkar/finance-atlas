"use client";

import {AnimatePresence, motion, animate} from "motion/react";
import {useEffect, useRef, useState, type ReactNode} from "react";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export function AnimatedNumber({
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
      onUpdate: latest => setDisplay(Math.round(latest)),
      onComplete: () => {
        previous.current = value;
        setDisplay(value);
      },
    });
    return () => controls.stop();
  }, [value, reduced]);

  return <>{format(reduced ? value : display)}</>;
}

export function ViewStage({
  viewKey,
  reduced,
  className = "",
  children,
}: {
  viewKey: string;
  reduced: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      key={viewKey}
      className={className}
      initial={reduced ? false : {opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={reduced ? {duration: 0} : {duration: 0.24, ease: EASE_OUT}}
    >
      {children}
    </motion.div>
  );
}

export function StaggerTile({
  index = 0,
  reduced,
  className = "",
  children,
}: {
  index?: number;
  reduced: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      className={className}
      initial={reduced ? false : {opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={
        reduced
          ? {duration: 0}
          : {duration: 0.26, delay: Math.min(index * 0.04, 0.2), ease: EASE_OUT}
      }
    >
      {children}
    </motion.div>
  );
}

export function DisclosureDrawer({
  open,
  reduced,
  children,
}: {
  open: boolean;
  reduced: boolean;
  children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className="atlas-disclosure-body"
          initial={reduced ? false : {opacity: 0, height: 0, y: -4}}
          animate={{opacity: 1, height: "auto", y: 0}}
          exit={reduced ? undefined : {opacity: 0, height: 0, y: -4}}
          transition={reduced ? {duration: 0} : {duration: 0.2, ease: EASE_OUT}}
          style={{overflow: "hidden"}}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function AnimatedBar({
  value,
  max,
  label,
  reduced,
}: {
  value: number;
  max: number;
  label: string;
  reduced: boolean;
}) {
  const safeMax = Math.max(1, max);
  const pct = Math.min(100, Math.max(0, (value / safeMax) * 100));
  return (
    <div
      className="atlas-bar-track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.max(0, Math.min(safeMax, value))}
    >
      <motion.div
        className="atlas-bar-fill"
        initial={reduced ? {width: `${pct}%`} : {width: "0%"}}
        animate={{width: `${pct}%`}}
        transition={reduced ? {duration: 0} : {duration: 0.55, ease: EASE_OUT}}
      />
    </div>
  );
}
