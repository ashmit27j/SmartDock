"use client";

import { useEffect, useState } from "react";

const PAINS = [
  "manual data entry",
  "fixing #N/A by hand",
  "IFERROR, 400 times",
  "hunting hard-codes",
  "CSVs eating zeros",
  "rebuilding pivots",
  "F4, F4, F4…",
] as const;

/**
 * "Tired of ___?" with the pain point cycling: the old phrase blurs out upwards while the next
 * one rises in. The h1's accessible name is the static first sentence, so screen readers aren't
 * interrupted every few seconds.
 */
export function HeroHeadline() {
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => {
      setI((n) => {
        setPrev(n);
        return (n + 1) % PAINS.length;
      });
    }, 2600);
    return () => window.clearInterval(t);
  }, []);

  return (
    <h1
      aria-label={`Tired of ${PAINS[0]}? Just say it.`}
      className="text-balance text-[38px] font-semibold leading-[1.06] tracking-[-0.02em] text-fg sm:text-[64px]"
    >
      <span aria-hidden>
        {["Tired", "of"].map((w, n) => (
          <span key={w} className="blur-word" style={{ "--i": n } as React.CSSProperties}>
            {w}
            {n === 0 ? " " : ""}
          </span>
        ))}
        <span className="fade-up block" style={{ "--i": 2 } as React.CSSProperties}>
          <span className="rotator">
            {prev !== null && (
              <span key={`out-${prev}-${i}`} className="rot-out">
                <span className="text-shine">{PAINS[prev]}?</span>
              </span>
            )}
            <span key={`in-${i}`} className={prev === null ? undefined : "rot-in"}>
              <span className="text-shine">{PAINS[i]}?</span>
            </span>
          </span>
        </span>
        {["Just", "say", "it."].map((w, n) => (
          <span
            key={w}
            className="blur-word text-muted"
            style={{ "--i": n + 4 } as React.CSSProperties}
          >
            {w}
            {n < 2 ? " " : ""}
          </span>
        ))}
      </span>
    </h1>
  );
}
