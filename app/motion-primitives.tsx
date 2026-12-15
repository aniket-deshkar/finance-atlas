"use client";

import {AnimatePresence, motion} from "motion/react";
import type {ReactNode} from "react";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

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
      initial={reduced ? false : {opacity: 0, y: 10, scale: 0.994}}
      animate={{opacity: 1, y: 0, scale: 1}}
      transition={reduced ? {duration: 0} : {duration: 0.28, ease: EASE_OUT}}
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
      initial={reduced ? false : {opacity: 0, y: 12, scale: 0.988}}
      animate={{opacity: 1, y: 0, scale: 1}}
      transition={
        reduced
          ? {duration: 0}
          : {duration: 0.32, delay: Math.min(index * 0.045, 0.24), ease: EASE_OUT}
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
