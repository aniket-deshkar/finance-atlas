"use client";

import {useEffect, useRef} from "react";
import type {IconTone} from "../lib/navigation";
import {EditionsHorizonCanvas} from "./editions-scene";

export function WorkspaceAtmosphere({reduced, tone = "emerald"}: {reduced: boolean; tone?: IconTone}) {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const background = layer.current;
    const content = background?.parentElement?.querySelector<HTMLElement>(":scope > .content");
    if (!background || !content || reduced) return;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const scroll = content.scrollTop || document.documentElement.scrollTop;
        background.style.setProperty(
          "--atlas-drift",
          preference.matches ? "0px" : `${Math.min(scroll * 0.22, 180)}px`
        );
      });
    };
    schedule();
    content.addEventListener("scroll", schedule, {passive: true});
    document.addEventListener("scroll", schedule, {passive: true});
    window.addEventListener("resize", schedule);
    preference.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      content.removeEventListener("scroll", schedule);
      document.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      preference.removeEventListener("change", schedule);
      background.style.removeProperty("--atlas-drift");
    };
  }, [reduced]);

  return (
    <div className="atlas-atmosphere" ref={layer} aria-hidden="true">
      <EditionsHorizonCanvas variant="workspace" reduced={reduced} tone={tone} />
      <div className="atlas-atmosphere-grid" />
      <div className="atlas-atmosphere-orbit" />
    </div>
  );
}
