import {useEffect, useRef} from "react";

export function WorkspaceAtmosphere({reduced}: {reduced: boolean}) {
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

  useEffect(() => {
    const host = layer.current;
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    if (!host || reduced || preference.matches) return;
    let disposed = false;
    let cleanup = () => {};

    void import("three")
      .then(THREE => {
        if (disposed) return;
        let renderer: InstanceType<typeof THREE.WebGLRenderer>;
        try {
          renderer = new THREE.WebGLRenderer({
            alpha: true,
            antialias: true,
            powerPreference: "low-power",
          });
        } catch {
          return;
        }
        renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
        renderer.setClearColor(0x000000, 0);
        renderer.domElement.className = "atlas-atmosphere-canvas";
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
        camera.position.z = 8.5;

        const isDark = () =>
          document.documentElement.dataset.theme === "dark" ||
          host.parentElement?.getAttribute("data-theme") === "dark";

        const orbGeometry = new THREE.IcosahedronGeometry(2.35, 3);
        const orbMaterial = new THREE.MeshBasicMaterial({
          color: isDark() ? 0x5eead4 : 0x0f766e,
          wireframe: true,
          transparent: true,
          opacity: isDark() ? 0.14 : 0.085,
          depthWrite: false,
        });
        const orb = new THREE.Mesh(orbGeometry, orbMaterial);
        scene.add(orb);

        const particleCount = 64;
        const positions = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
          positions[i * 3] = (Math.sin(i * 12.9898) * 0.5) * 14;
          positions[i * 3 + 1] = (Math.cos(i * 78.233) * 0.5) * 9;
          positions[i * 3 + 2] = (Math.sin(i * 37.719) * 0.5) * 4 - 1.5;
        }
        const particleGeometry = new THREE.BufferGeometry();
        particleGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        const particleMaterial = new THREE.PointsMaterial({
          color: isDark() ? 0xa6e2c9 : 0x195e4d,
          size: 0.055,
          transparent: true,
          opacity: isDark() ? 0.38 : 0.24,
          depthWrite: false,
        });
        const particles = new THREE.Points(particleGeometry, particleMaterial);
        scene.add(particles);

        let pointerX = 0;
        let pointerY = 0;
        const onPointer = (event: PointerEvent) => {
          pointerX = (event.clientX / Math.max(window.innerWidth, 1) - 0.5) * 0.6;
          pointerY = (event.clientY / Math.max(window.innerHeight, 1) - 0.5) * 0.45;
        };

        let frame = 0;
        const resize = () => {
          const width = host.clientWidth;
          const height = host.clientHeight;
          if (!width || !height) return;
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          orb.position.x = width < 700 ? 2.15 : 3.6;
          orb.position.y = 0.7;
        };

        const render = () => {
          if (document.hidden || preference.matches) {
            frame = 0;
            return;
          }
          const dark = isDark();
          orbMaterial.color.setHex(dark ? 0x5eead4 : 0x0f766e);
          orbMaterial.opacity = dark ? 0.14 : 0.085;
          particleMaterial.color.setHex(dark ? 0xa6e2c9 : 0x195e4d);
          particleMaterial.opacity = dark ? 0.36 : 0.22;

          orb.rotation.y += 0.0011;
          orb.rotation.x += 0.00035;
          particles.rotation.y -= 0.00045;
          scene.rotation.y += (pointerX * 0.14 - scene.rotation.y) * 0.04;
          scene.rotation.x += (-pointerY * 0.1 - scene.rotation.x) * 0.04;

          renderer.render(scene, camera);
          frame = requestAnimationFrame(render);
        };

        const resume = () => {
          if (!frame && !document.hidden && !preference.matches) render();
        };

        resize();
        resume();
        window.addEventListener("pointermove", onPointer, {passive: true});
        window.addEventListener("resize", resize);
        document.addEventListener("visibilitychange", resume);
        preference.addEventListener("change", resume);

        cleanup = () => {
          cancelAnimationFrame(frame);
          window.removeEventListener("pointermove", onPointer);
          window.removeEventListener("resize", resize);
          document.removeEventListener("visibilitychange", resume);
          preference.removeEventListener("change", resume);
          orbGeometry.dispose();
          orbMaterial.dispose();
          particleGeometry.dispose();
          particleMaterial.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        };
      })
      .catch(() => {});

    return () => {
      disposed = true;
      cleanup();
    };
  }, [reduced]);

  return <div className="atlas-atmosphere" ref={layer} aria-hidden="true" />;
}
