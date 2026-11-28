"use client";

import {AnimatePresence, motion} from "motion/react";

// Adapted from Kokonut UI's MIT-licensed Save Status pill.
export function SaveStatus({message, reduced}: {message: string; reduced: boolean}) {
  return <motion.div className="atlas-status-island" role="status" layout={!reduced}
    style={{borderRadius:999}} transition={{type:"spring", stiffness:500, damping:40}}>
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span key={message} className="atlas-status-content" layout={reduced ? false : "position"}
        initial={reduced ? false : {opacity:0, y:8}} animate={{opacity:1, y:0}}
        exit={reduced ? undefined : {opacity:0, y:-8}} transition={{duration:.2, ease:[.23,1,.32,1]}}>
        <svg aria-hidden="true" viewBox="0 0 14 14" className="atlas-save-check">
          <motion.path d="M2.8 7.3l2.7 2.6 5.7-5.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            initial={reduced ? false : {pathLength:0}} animate={{pathLength:1}} transition={{duration:.25}} />
        </svg>{message}
      </motion.span>
    </AnimatePresence>
  </motion.div>;
}
