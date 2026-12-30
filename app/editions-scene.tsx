"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { field, type Account } from "../lib/ledger";
import type { IconTone } from "../lib/navigation";
import { institutionFor, networkFor } from "../lib/brands";
import { Editor } from "./feature-ui";

let activeWebglCount = 0;
const MAX_WEBGL_CONTEXTS = 4;

function acquireWebglSlot(): boolean {
  if (activeWebglCount >= MAX_WEBGL_CONTEXTS) return false;
  activeWebglCount++;
  return true;
}

function releaseWebglSlot() {
  activeWebglCount = Math.max(0, activeWebglCount - 1);
}

function hasWebGL(canvas: HTMLCanvasElement): boolean {
  try {
    return Boolean(
      canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" }) ||
        canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power" })
    );
  } catch {
    return false;
  }
}

export function EditionsOrbCanvas({
  variant = "assistant",
  reduced = false,
  className = "",
}: {
  variant?: "assistant" | "brief" | "settings" | "hero";
  reduced?: boolean;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !acquireWebglSlot()) {
      setFallback(true);
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.className = "atlas-editions-orb-canvas";
    canvas.setAttribute("aria-hidden", "true");
    if (!hasWebGL(canvas)) {
      releaseWebglSlot();
      setFallback(true);
      return;
    }

    let renderer: THREE.WebGLRenderer | undefined;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    } catch {
      releaseWebglSlot();
      setFallback(true);
      return;
    }
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.set(0, 0, variant === "settings" ? 4.4 : 3.9);

    const group = new THREE.Group();
    scene.add(group);

    const isDark = () =>
      document.documentElement.dataset.theme === "dark" ||
      document.querySelector(".workspace")?.getAttribute("data-theme") === "dark";

    const coreGeo = variant === "settings"
      ? new THREE.OctahedronGeometry(0.95, 1)
      : variant === "brief"
        ? new THREE.DodecahedronGeometry(0.88, 0)
        : new THREE.IcosahedronGeometry(0.92, 1);

    const coreMat = new THREE.MeshBasicMaterial({
      color: isDark() ? 0x6ee7b7 : 0x0b6078,
      wireframe: true,
      transparent: true,
      opacity: variant === "assistant" ? 0.56 : 0.42,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    group.add(core);

    const ringGeo = new THREE.TorusGeometry(1.38, 0.025, 12, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isDark() ? 0x38bdf8 : 0x0284c7,
      transparent: true,
      opacity: 0.5,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI * 0.36;
    ring.rotation.y = Math.PI * 0.18;
    group.add(ring);

    const ring2Geo = new THREE.TorusGeometry(1.62, 0.015, 10, 56);
    const ring2Mat = new THREE.MeshBasicMaterial({
      color: isDark() ? 0xa78bfa : 0x7c3aed,
      transparent: true,
      opacity: 0.32,
    });
    const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2.rotation.x = -Math.PI * 0.28;
    ring2.rotation.z = Math.PI * 0.24;
    group.add(ring2);

    const dustGeo = new THREE.BufferGeometry();
    const count = 36;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 1.45 + (i % 3) * 0.24;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = Math.sin(a * 2) * 0.45;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    dustGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: isDark() ? 0xa7f3d0 : 0x0f766e,
      size: 0.055,
      transparent: true,
      opacity: 0.65,
    });
    const dust = new THREE.Points(dustGeo, dustMat);
    group.add(dust);

    const resize = () => {
      if (!renderer || !host) return;
      const w = Math.max(host.clientWidth, 44);
      const h = Math.max(host.clientHeight, 44);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();

    const pointer = { rx: 0, ry: 0 };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.ry = ((e.clientX - rect.left) / rect.width - 0.5) * 0.65;
      pointer.rx = ((e.clientY - rect.top) / rect.height - 0.5) * 0.45;
    };
    host.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("resize", resize);

    let disposed = false;
    let raf = 0;
    const motionOff = () => reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const render = (now: number) => {
      if (disposed || !renderer) return;
      const t = now * 0.001;
      const dark = isDark();
      coreMat.color.setHex(dark ? 0x6ee7b7 : 0x0b6078);
      ringMat.color.setHex(dark ? 0x38bdf8 : 0x0284c7);
      ring2Mat.color.setHex(dark ? 0xa78bfa : 0x7c3aed);
      dustMat.color.setHex(dark ? 0xa7f3d0 : 0x0f766e);

      if (!motionOff()) {
        core.rotation.y = t * 0.42 + pointer.ry;
        core.rotation.x = Math.sin(t * 0.5) * 0.22 + pointer.rx;
        ring.rotation.z = t * 0.28;
        ring2.rotation.y = -t * 0.22;
        dust.rotation.y = -t * 0.16;
      }
      renderer.render(scene, camera);
      if (!motionOff()) raf = requestAnimationFrame(render);
    };
    render(400);
    if (!motionOff()) raf = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      host.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", resize);
      coreGeo.dispose();
      coreMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      ring2Geo.dispose();
      ring2Mat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      renderer?.dispose();
      canvas.remove();
      releaseWebglSlot();
    };
  }, [variant, reduced]);

  return (
    <div ref={hostRef} className={`atlas-editions-orb atlas-editions-orb--${variant} ${className}`.trim()} aria-hidden="true">
      {fallback && <span className="atlas-editions-orb-fallback" />}
    </div>
  );
}

export function AtlasEditionsLogo({
  size = "md",
  className = "",
}: {
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span className={`atlas-editions-logo atlas-editions-logo--${size} ${className}`.trim()} aria-hidden="true">
      <svg viewBox="0 0 36 36" fill="none">
        <defs>
          <linearGradient id="atlas-editions-foil" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6ee7b7" />
            <stop offset="48%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="32" height="32" rx="10" fill="url(#atlas-editions-foil)" fillOpacity="0.16" stroke="url(#atlas-editions-foil)" strokeWidth="1.5" />
        <path d="M18 6.5L26.5 14.5L18 29.5L9.5 14.5Z" stroke="url(#atlas-editions-foil)" strokeWidth="1.6" strokeLinejoin="round" />
        <polygon points="22.8,13.2 19.6,20.2 13.2,22.8 16.4,15.8" fill="url(#atlas-editions-foil)" fillOpacity="0.88" />
        <circle cx="18" cy="18" r="1.6" fill="#ffffff" />
      </svg>
    </span>
  );
}

export function EditionsAssistantStageCanvas({
  reduced = false,
  thinking = false,
  className = "",
}: {
  reduced?: boolean;
  thinking?: boolean;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const thinkingRef = useRef(thinking);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    thinkingRef.current = thinking;
  }, [thinking]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !acquireWebglSlot()) {
      setFallback(true);
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.className = "atlas-editions-stage-canvas";
    canvas.setAttribute("aria-hidden", "true");
    if (!hasWebGL(canvas)) {
      releaseWebglSlot();
      setFallback(true);
      return;
    }

    let renderer: THREE.WebGLRenderer | undefined;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    } catch {
      releaseWebglSlot();
      setFallback(true);
      return;
    }
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(0, 0.12, 4.9);

    const root = new THREE.Group();
    scene.add(root);

    // Shopify Editions Obsidian-Aurora Crystal Core (faceted prism + wireframe shell + dual gyro rings + satellites)
    const prismGeo = new THREE.IcosahedronGeometry(0.68, 0);
    const prismMat = new THREE.MeshBasicMaterial({
      color: 0x0f766e,
      transparent: true,
      opacity: 0.34,
    });
    const prism = new THREE.Mesh(prismGeo, prismMat);
    root.add(prism);

    const shellGeo = new THREE.IcosahedronGeometry(1.04, 1);
    const shellMat = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      wireframe: true,
      transparent: true,
      opacity: 0.62,
    });
    const shell = new THREE.Mesh(shellGeo, shellMat);
    root.add(shell);

    const gyro1Geo = new THREE.TorusGeometry(1.48, 0.022, 12, 72);
    const gyro1Mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.66,
    });
    const gyro1 = new THREE.Mesh(gyro1Geo, gyro1Mat);
    gyro1.rotation.x = Math.PI * 0.34;
    gyro1.rotation.y = -Math.PI * 0.16;
    root.add(gyro1);

    const gyro2Geo = new THREE.TorusGeometry(1.78, 0.015, 10, 64);
    const gyro2Mat = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.45,
    });
    const gyro2 = new THREE.Mesh(gyro2Geo, gyro2Mat);
    gyro2.rotation.x = -Math.PI * 0.28;
    gyro2.rotation.z = Math.PI * 0.22;
    root.add(gyro2);

    const nodeGeo = new THREE.SphereGeometry(0.062, 12, 12);
    const nodeMat1 = new THREE.MeshBasicMaterial({ color: 0xa7f3d0 });
    const nodeMat2 = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });
    const sat1 = new THREE.Mesh(nodeGeo, nodeMat1);
    const sat2 = new THREE.Mesh(nodeGeo, nodeMat2);
    gyro1.add(sat1);
    gyro2.add(sat2);
    sat1.position.set(1.48, 0, 0);
    sat2.position.set(-1.78, 0, 0);

    const starGeo = new THREE.BufferGeometry();
    const starCount = 54;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const phi = (i / starCount) * Math.PI * 2;
      const rad = 1.65 + (i % 5) * 0.34;
      starPos[i * 3] = Math.cos(phi) * rad;
      starPos[i * 3 + 1] = ((i % 7) - 3) * 0.28;
      starPos[i * 3 + 2] = Math.sin(phi) * rad - 0.5;
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xc4b5fd,
      size: 0.045,
      transparent: true,
      opacity: 0.72,
    });
    const stars = new THREE.Points(starGeo, starMat);
    root.add(stars);

    let raf = 0;
    let disposed = false;
    const tilt = { x: 0, y: 0, tx: 0, ty: 0 };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const rect = host.getBoundingClientRect();
      const nx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      tilt.tx = Math.max(-1, Math.min(1, nx)) * 0.34;
      tilt.ty = Math.max(-1, Math.min(1, ny)) * 0.24;
    };
    const onPointerLeave = () => {
      tilt.tx = 0;
      tilt.ty = 0;
    };

    const resize = () => {
      if (!renderer || !host) return;
      const w = Math.max(120, host.clientWidth);
      const h = Math.max(100, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    host.addEventListener("pointermove", onPointerMove, { passive: true });
    host.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("resize", resize);

    const motionOff = () =>
      reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let phase = 0;
    let prev = 400;
    const render = (now: number) => {
      if (disposed || !renderer) return;
      const dt = Math.min(0.05, Math.max(0.004, (now - prev) * 0.001));
      prev = now;
      const speed = thinkingRef.current ? 2.4 : 1;
      if (!motionOff()) {
        phase += dt * speed;
        tilt.x += (tilt.tx - tilt.x) * 0.08;
        tilt.y += (tilt.ty - tilt.y) * 0.08;
        root.rotation.y = tilt.x + Math.sin(phase * 0.35) * 0.14;
        root.rotation.x = tilt.y + Math.cos(phase * 0.28) * 0.06;
        prism.rotation.y = -phase * 0.45;
        prism.rotation.x = phase * 0.3;
        shell.rotation.y = phase * 0.32;
        shell.rotation.z = phase * 0.18;
        gyro1.rotation.z = phase * 0.55;
        gyro2.rotation.z = -phase * 0.42;
        sat1.position.set(Math.cos(phase * 1.1) * 1.48, Math.sin(phase * 1.1) * 1.48, 0);
        sat2.position.set(Math.cos(-phase * 0.9) * 1.78, Math.sin(-phase * 0.9) * 1.78, 0);
        stars.rotation.y = phase * 0.14;
      } else {
        prism.rotation.set(0.3, 0.5, 0);
        shell.rotation.set(0.2, 0.4, 0.1);
      }
      renderer.render(scene, camera);
      if (!motionOff()) raf = requestAnimationFrame(render);
    };

    render(400);
    if (!motionOff()) raf = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", resize);
      prismGeo.dispose();
      prismMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      gyro1Geo.dispose();
      gyro1Mat.dispose();
      gyro2Geo.dispose();
      gyro2Mat.dispose();
      nodeGeo.dispose();
      nodeMat1.dispose();
      nodeMat2.dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer?.dispose();
      canvas.remove();
      releaseWebglSlot();
    };
  }, [reduced]);

  return (
    <div ref={hostRef} className={`atlas-editions-stage-canvas-wrap ${className}`.trim()} aria-hidden="true">
      {fallback && <span className="atlas-editions-stage-fallback" />}
    </div>
  );
}

const TONE_SCENE_HEX: Record<IconTone, { light: number; dark: number; dustDark: number }> = {
  indigo: { light: 0x4f46e5, dark: 0x818cf8, dustDark: 0xc7d2fe },
  teal: { light: 0x0f766e, dark: 0x5eead4, dustDark: 0x99f6e4 },
  emerald: { light: 0x0d6b61, dark: 0x7ce3bd, dustDark: 0xa6f0d3 },
  sky: { light: 0x0284c7, dark: 0x38bdf8, dustDark: 0xbae6fd },
  cyan: { light: 0x0891b2, dark: 0x22d3ee, dustDark: 0xa5f3fc },
  amber: { light: 0xb45309, dark: 0xfbbf24, dustDark: 0xfde68a },
  violet: { light: 0x7c3aed, dark: 0xa78bfa, dustDark: 0xddd6fe },
  rose: { light: 0xbe123c, dark: 0xfb7185, dustDark: 0xfecdd3 },
  pink: { light: 0xdb2777, dark: 0xf472b6, dustDark: 0xfbcfe8 },
  cobalt: { light: 0x2563eb, dark: 0x60a5fa, dustDark: 0xbfdbfe },
  orange: { light: 0xc2410c, dark: 0xfb923c, dustDark: 0xfed7aa },
};

export function EditionsHorizonCanvas({
  variant = "welcome",
  reduced = false,
  tone = "emerald",
}: {
  variant?: "welcome" | "workspace";
  reduced?: boolean;
  tone?: IconTone;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const toneRef = useRef<IconTone>(tone);
  const redrawRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    toneRef.current = tone;
    redrawRef.current?.();
  }, [tone]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasWebGL(canvas)) return;

    let renderer: THREE.WebGLRenderer | undefined;
    let raf = 0;
    let disposed = false;

    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    } catch {
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 1.65, 6.2);
    camera.lookAt(0, 0, 0);

    const cols = variant === "welcome" ? 44 : 36;
    const rows = variant === "welcome" ? 24 : 18;
    const geo = new THREE.PlaneGeometry(14, 8, cols, rows);
    geo.rotateX(-Math.PI * 0.44);

    const basePos = geo.attributes.position.array.slice() as Float32Array;
    const isDark = () =>
      variant === "welcome" ||
      document.documentElement.dataset.theme === "dark" ||
      document.querySelector(".workspace")?.getAttribute("data-theme") === "dark";

    const meshMat = new THREE.MeshBasicMaterial({
      color: isDark() ? 0x7ce3bd : 0x0b6078,
      wireframe: true,
      transparent: true,
      opacity: variant === "welcome" ? 0.16 : isDark() ? 0.085 : 0.055,
    });
    const waveMesh = new THREE.Mesh(geo, meshMat);
    waveMesh.position.set(0, -0.55, -1.2);
    scene.add(waveMesh);

    const particleCount = variant === "welcome" ? 72 : 42;
    const ptsGeo = new THREE.BufferGeometry();
    const pts = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      pts[i * 3] = (Math.random() - 0.5) * 12;
      pts[i * 3 + 1] = Math.random() * 2.6 - 0.4;
      pts[i * 3 + 2] = (Math.random() - 0.5) * 6 - 1;
    }
    ptsGeo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
    const ptsMat = new THREE.PointsMaterial({
      color: isDark() ? 0xa6f0d3 : 0x0b6078,
      size: variant === "welcome" ? 0.048 : 0.036,
      transparent: true,
      opacity: variant === "welcome" ? 0.48 : 0.25,
    });
    const stars = new THREE.Points(ptsGeo, ptsMat);
    scene.add(stars);

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.tx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 0.7;
      pointer.ty = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 0.35;
    };

    const resize = () => {
      if (!renderer || !canvas.parentElement) return;
      const w = Math.max(canvas.parentElement.clientWidth, 320);
      const h = Math.max(canvas.parentElement.clientHeight, 240);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();

    const prefersReduced = () =>
      reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const deform = (t: number) => {
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const bx = basePos[i * 3];
        const bz = basePos[i * 3 + 2];
        const wave = Math.sin(bx * 0.55 + t * 0.6) * 0.22 + Math.cos(bz * 0.75 + t * 0.45) * 0.16;
        pos.setY(i, basePos[i * 3 + 1] + wave);
      }
      pos.needsUpdate = true;
    };

    const renderFrame = (timeMs: number) => {
      if (disposed || !renderer) return;
      const t = timeMs * 0.001;
      const dark = isDark();
      const palette = variant === "welcome" ? TONE_SCENE_HEX.emerald : TONE_SCENE_HEX[toneRef.current] || TONE_SCENE_HEX.emerald;
      meshMat.color.setHex(dark ? palette.dark : palette.light);
      meshMat.opacity = variant === "welcome" ? 0.16 : dark ? 0.085 : 0.055;
      ptsMat.color.setHex(dark ? palette.dustDark : palette.light);
      ptsMat.opacity = variant === "welcome" ? 0.48 : 0.25;

      if (!prefersReduced()) {
        deform(t);
        pointer.x += (pointer.tx - pointer.x) * 0.06;
        pointer.y += (pointer.ty - pointer.y) * 0.06;
        camera.position.x = pointer.x * 0.85;
        camera.position.y = 1.65 - pointer.y * 0.45;
        camera.lookAt(0, 0, -0.4);
        stars.rotation.y = t * 0.025;
      } else {
        deform(0.4);
      }
      renderer.render(scene, camera);
    };

    redrawRef.current = () => renderFrame(performance.now());
    renderFrame(400);
    window.addEventListener("resize", resize);
    if (!prefersReduced()) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      const loop = (now: number) => {
        if (disposed) return;
        if (!document.hidden) renderFrame(now);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      disposed = true;
      redrawRef.current = null;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      geo.dispose();
      meshMat.dispose();
      ptsGeo.dispose();
      ptsMat.dispose();
      renderer?.dispose();
    };
  }, [variant, reduced]);

  return <canvas ref={canvasRef} className="atlas-webgl-canvas" aria-hidden="true" />;
}

export function ThreeCardInspector({
  account,
  balanceText,
  limitText,
  reduced,
  close,
}: {
  account: Account;
  balanceText: string;
  limitText?: string;
  reduced: boolean;
  close: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallbackMode, setFallbackMode] = useState(false);
  const bank = institutionFor(account);
  const net = networkFor(account);
  const ending = field(account, "messageEnding");

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    const canvas = document.createElement("canvas");
    canvas.className = "atlas-3d-card-canvas";
    if (!hasWebGL(canvas)) {
      setFallbackMode(true);
      return;
    }

    let renderer: THREE.WebGLRenderer | undefined;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(container.clientWidth || 460, container.clientHeight || 280);
    } catch {
      setFallbackMode(true);
      return;
    }
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, (container.clientWidth || 460) / (container.clientHeight || 280), 0.1, 100);
    camera.position.set(0, 0.15, 5.4);

    const ambient = new THREE.AmbientLight(0xffffff, 1.35);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.9);
    keyLight.position.set(3.5, 4, 5);
    const rimLight = new THREE.DirectionalLight(0x8ee8c5, 0.95);
    rimLight.position.set(-4, -2, 3);
    scene.add(ambient, keyLight, rimLight);

    // Draw sharp procedural card face texture onto offscreen 2D canvas
    const texCanvas = document.createElement("canvas");
    texCanvas.width = 1024;
    texCanvas.height = 640;
    const ctx = texCanvas.getContext("2d");
    const accentHex = bank?.creditAccent ?? "#8ee8c5";
    const baseHex = bank?.debitTint ?? "#0f2d38";

    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 1024, 640);
      grad.addColorStop(0, baseHex);
      grad.addColorStop(0.65, "#0b1926");
      grad.addColorStop(1, "#061018");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1024, 640);

      // Subtle Editions contour arcs
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 2;
      for (let r = 180; r <= 780; r += 90) {
        ctx.beginPath();
        ctx.arc(880, 120, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Top accent edge
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, 1024, 14);

      // EMV metallic chip
      const chipGrad = ctx.createLinearGradient(84, 210, 196, 290);
      chipGrad.addColorStop(0, "#f5d788");
      chipGrad.addColorStop(1, "#b88a34");
      ctx.fillStyle = chipGrad;
      ctx.beginPath();
      ctx.roundRect(84, 210, 114, 82, 14);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 42px Inter, Segoe UI, sans-serif";
      ctx.fillText(bank?.name ?? (account.type === "credit" ? "Credit Card" : "Debit Account"), 84, 120);

      ctx.fillStyle = "rgba(255,255,255,0.72)";
      ctx.font = "600 24px Inter, Segoe UI, sans-serif";
      ctx.fillText(account.type.toUpperCase(), 84, 162);

      ctx.fillStyle = "#ffffff";
      ctx.font = "600 38px Inter, Segoe UI, sans-serif";
      ctx.fillText(account.name, 84, 385);

      ctx.fillStyle = "rgba(255,255,255,0.82)";
      ctx.font = "500 32px monospace";
      ctx.fillText(ending ? `••••  ••••  ••••  ${ending}` : "••••  ••••  ••••  ••••", 84, 452);

      ctx.fillStyle = "rgba(255,255,255,0.68)";
      ctx.font = "500 22px Inter, Segoe UI, sans-serif";
      ctx.fillText(account.type === "credit" ? "OUTSTANDING" : "BALANCE", 84, 522);

      ctx.fillStyle = "#ffffff";
      ctx.font = "700 40px Inter, Segoe UI, sans-serif";
      ctx.fillText(balanceText, 84, 574);

      if (net) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 36px Inter, Segoe UI, sans-serif";
        ctx.fillText(net.name.toUpperCase(), 940, 568);
        ctx.textAlign = "left";
      }
    }

    const frontTex = new THREE.CanvasTexture(texCanvas);
    frontTex.colorSpace = THREE.SRGBColorSpace;

    const backCanvas = document.createElement("canvas");
    backCanvas.width = 1024;
    backCanvas.height = 640;
    const bctx = backCanvas.getContext("2d");
    if (bctx) {
      bctx.fillStyle = "#0c1721";
      bctx.fillRect(0, 0, 1024, 640);
      bctx.fillStyle = "#04080d";
      bctx.fillRect(0, 88, 1024, 104);
      bctx.fillStyle = "rgba(255,255,255,0.12)";
      bctx.fillRect(84, 260, 620, 74);
      bctx.fillStyle = "#ffffff";
      bctx.font = "500 26px Inter, Segoe UI, sans-serif";
      bctx.fillText("Encrypted on this device · Finance Atlas", 84, 560);
    }
    const backTex = new THREE.CanvasTexture(backCanvas);
    backTex.colorSpace = THREE.SRGBColorSpace;

    const cardGeo = new THREE.BoxGeometry(3.38, 2.12, 0.055);
    const edgeMat = new THREE.MeshPhysicalMaterial({ color: accentHex, metalness: 0.72, roughness: 0.25 });
    const frontMat = new THREE.MeshPhysicalMaterial({ map: frontTex, metalness: 0.22, roughness: 0.34, clearcoat: 0.65 });
    const backMat = new THREE.MeshPhysicalMaterial({ map: backTex, metalness: 0.2, roughness: 0.45 });
    const cardMesh = new THREE.Mesh(cardGeo, [edgeMat, edgeMat, edgeMat, edgeMat, frontMat, backMat]);
    cardMesh.rotation.set(0.08, -0.22, 0);
    scene.add(cardMesh);

    let rotX = 0.08;
    let rotY = -0.22;
    let targetX = 0.08;
    let targetY = -0.22;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      targetY += (e.clientX - lastX) * 0.012;
      targetX = Math.max(-0.75, Math.min(0.75, targetX + (e.clientY - lastY) * 0.008));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => { dragging = false; };

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    let disposed = false;
    let raf = 0;
    const render = (time: number) => {
      if (disposed || !renderer) return;
      if (!dragging && !reduced && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        targetY += 0.003;
        rotX += (Math.sin(time * 0.0012) * 0.08 + targetX - rotX) * 0.08;
      } else {
        rotX += (targetX - rotX) * 0.14;
      }
      rotY += (targetY - rotY) * 0.12;
      cardMesh.rotation.set(rotX, rotY, 0);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      cardGeo.dispose();
      edgeMat.dispose();
      frontMat.dispose();
      backMat.dispose();
      frontTex.dispose();
      backTex.dispose();
      renderer?.dispose();
      canvas.remove();
    };
  }, [account, bank, balanceText, ending, net, reduced]);

  return (
    <Editor title={account.name + " · 3D Card"} close={close} busy={false} className="atlas-3d-dialog">
      <div className="atlas-3d-stage" ref={mountRef}>
        {fallbackMode && (
          <div className="atlas-3d-fallback">
            <strong>{bank?.name ?? account.name}</strong>
            <p>{balanceText}</p>
            {limitText && <small>{limitText}</small>}
          </div>
        )}
      </div>
      <div className="atlas-3d-meta">
        <span>Drag card to inspect in 360°</span>
        {limitText && <strong>{limitText}</strong>}
      </div>
    </Editor>
  );
}
