"use client";

import { useEffect } from "react";

/**
 * Feeds the pointer position to every `[data-pointer]` element as `--mx` / `--my` (px, relative
 * to the element), once per frame. CSS does the rest: the hero spotlight, glowing card borders.
 * No-op for touch-only devices and reduced motion.
 */
export function PointerFx() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      for (const el of document.querySelectorAll<HTMLElement>("[data-pointer]")) {
        const r = el.getBoundingClientRect();
        // Skip far-away elements: cheap, and keeps off-screen layers idle.
        if (r.bottom < -300 || r.top > window.innerHeight + 300) continue;
        el.style.setProperty("--mx", `${x - r.left}px`);
        el.style.setProperty("--my", `${y - r.top}px`);
      }
    };
    const onMove = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("scroll", () => !frame && (frame = requestAnimationFrame(paint)), {
      passive: true,
    });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
