"use client";

import { useEffect, useRef } from "react";

/** Decorative geometry only: no market data, AI state, or performance input. */
export function ParticleSphere({ paused = false }: { paused?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const points = Array.from({ length: 170 }, (_, i) => {
      const y = 1 - (i / 169) * 2;
      const radius = Math.sqrt(1 - y * y);
      const angle = i * Math.PI * (3 - Math.sqrt(5));
      return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius };
    });
    let frame = 0, last = 0, angle = 0, visible = true;
    const draw = (time: number) => {
      frame = 0;
      if (time - last < 33 && !motion.matches && !paused) { frame = requestAnimationFrame(draw); return; }
      last = time;
      const width = el.clientWidth, height = el.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (el.width !== Math.round(width * dpr) || el.height !== Math.round(height * dpr)) {
        el.width = Math.round(width * dpr); el.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const radius = Math.min(width, height) * 0.36;
      const glow = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, radius * 1.6);
      glow.addColorStop(0, "rgba(115,156,255,.12)"); glow.addColorStop(1, "rgba(115,156,255,0)");
      ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
      const projected = points.map((p) => {
        const x = p.x * Math.cos(angle) - p.z * Math.sin(angle);
        const z = p.x * Math.sin(angle) + p.z * Math.cos(angle);
        const scale = 3 / (3 - z * 0.45);
        return { x: width / 2 + x * radius * scale, y: height / 2 + p.y * radius * scale, z };
      });
      projected.forEach((p, i) => {
        for (let j = i + 1; j < projected.length; j++) {
          const q = projected[j];
          const distance = Math.hypot(p.x - q.x, p.y - q.y);
          if (distance < radius * .28 && Math.abs(p.z - q.z) < .4) {
            ctx.strokeStyle = `rgba(115,156,255,${(.035 + (p.z + 1) * .055) * (1 - distance / (radius * .28))})`;
            ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
          }
        }
        ctx.fillStyle = i % 13 === 0 ? `rgba(212,183,122,${.4 + (p.z + 1) * .25})` : `rgba(153,183,255,${.2 + (p.z + 1) * .35})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, .7 + (p.z + 1) * .65, 0, Math.PI * 2); ctx.fill();
      });
      if (!motion.matches && !paused && visible && !document.hidden) { angle += .002; frame = requestAnimationFrame(draw); }
    };
    const restart = () => { cancelAnimationFrame(frame); frame = 0; if (visible && !document.hidden) draw(performance.now()); };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; restart(); });
    observer.observe(el);
    const resize = new ResizeObserver(restart); resize.observe(el);
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    restart();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); resize.disconnect(); motion.removeEventListener("change", restart); document.removeEventListener("visibilitychange", restart); };
  }, [paused]);
  return <div className="particle-sphere" aria-hidden="true"><div className="sphere-fallback" /><canvas ref={canvas} /></div>;
}
