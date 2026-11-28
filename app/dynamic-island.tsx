"use client";

import {motion} from "motion/react";
import type {ReactNode} from "react";

// Adapted from Cult UI's DynamicContainer, MIT licensed.
export function DynamicIsland({children, reduced}: {children:ReactNode; reduced:boolean}) {
  return <motion.div initial={reduced ? false : {opacity:0, scale:.9, y:5}}
    animate={{opacity:1, scale:1, y:0}} exit={reduced ? undefined : {opacity:0, scale:.95, y:-4}}
    transition={reduced ? {duration:0} : {type:"spring", stiffness:400, damping:30}}>{children}</motion.div>;
}
