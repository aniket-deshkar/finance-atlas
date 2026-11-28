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
        background.style.setProperty("--atlas-drift", preference.matches ? "0px" : Math.min(scroll * .18, 170) + "px");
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
    void import("three").then(THREE => {
      if (disposed) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {renderer = new THREE.WebGLRenderer({alpha:true, antialias:false, powerPreference:"low-power"});}
      catch {return;}
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.className = "atlas-atmosphere-canvas";
      host.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, .1, 100);
      camera.position.z = 8;
      const geometry = new THREE.IcosahedronGeometry(2.4, 3);
      const material = new THREE.MeshBasicMaterial({color:0x7f9bff, wireframe:true, transparent:true, opacity:.10, depthWrite:false});
      const mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);
      let frame = 0;
      const resize = () => {
        const width = host.clientWidth, height = host.clientHeight;
        if (!width || !height) return;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        mesh.position.x = width < 700 ? 2.1 : 3.3;
        mesh.position.y = .6;
      };
      const render = () => {
        if (document.hidden || preference.matches) {frame = 0;return;}
        mesh.rotation.y += .0008;
        mesh.rotation.x += .00025;
        renderer.render(scene, camera);
        frame = requestAnimationFrame(render);
      };
      const resume = () => {if (!frame && !document.hidden && !preference.matches) render();};
      resize();resume();
      window.addEventListener("resize", resize);
      document.addEventListener("visibilitychange", resume);
      preference.addEventListener("change", resume);
      cleanup = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener("resize", resize);
        document.removeEventListener("visibilitychange", resume);
        preference.removeEventListener("change", resume);
        geometry.dispose();material.dispose();renderer.dispose();renderer.domElement.remove();
      };
    }).catch(() => {});
    return () => {disposed = true;cleanup();};
  }, [reduced]);
  return <div className="atlas-atmosphere" ref={layer} aria-hidden="true" />;
}
