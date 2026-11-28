"use client";

import {motion} from "motion/react";

// Adapted from motion-primitives AnimatedBackground, MIT licensed.
export function AnimatedBackground({reduced, id}: {reduced: boolean; id: string}) {
  return <motion.span aria-hidden="true" className="atlas-section-indicator"
    layoutId={reduced ? undefined : `background-${id}`} transition={{type:"spring", stiffness:420, damping:35}} />;
}
