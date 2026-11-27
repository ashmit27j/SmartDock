"use client";

import { useId, useState } from "react";

type Rec = { model: string; size: string; note: string; speed: string };

/**
 * Hardware → local model recommendation (§9 Models page). Rules of thumb for Q4-quantised
 * models: weights need roughly 0.6 GB per billion parameters, plus room for context.
 */
export function recommend(ramGb: number, vramGb: number): Rec {
  if (vramGb >= 20 || ramGb >= 48)
    return {
      model: "qwen3:32b",
      size: "≈ 20 GB",
      note: "The best plans you can get from a model on your own PC.",
      speed:
        vramGb >= 20 ? "Fast on your GPU" : "Works on CPU, but slowly (tens of seconds per plan)",
    };
  if (vramGb >= 10 || ramGb >= 24)
    return {
      model: "qwen3:14b",
      size: "≈ 9 GB",
      note: "A good step up from 8B for multi-step requests.",
      speed: vramGb >= 10 ? "Fast on your GPU" : "Usable on CPU (expect 10–30 s per plan)",
    };
  if (vramGb >= 6 || ramGb >= 16)
    return {
      model: "qwen3:8b",
      size: "≈ 5 GB",
      note: "The recommended default. Handles everyday requests; built-in tools cover the rest.",
      speed: vramGb >= 6 ? "Fast on your GPU" : "Usable on CPU (expect 10–20 s per plan)",
    };
  return {
    model: "qwen3:4b",
    size: "≈ 2.5 GB",
    note: "Fits small machines. For harder requests, add a free cloud model as a fallback.",
    speed: "Runs on CPU",
  };
}

const RAM = [8, 16, 24, 32, 48, 64];
const VRAM = [0, 4, 6, 8, 10, 12, 16, 24];

export function ModelPicker() {
  const [ram, setRam] = useState(16);
  const [vram, setVram] = useState(0);
  const ramId = useId();
  const vramId = useId();
  const r = recommend(ram, vram);
  const select =
    "h-9 w-full rounded-control border border-border bg-bg px-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-accent";
  return (
    <div className="grid gap-4 rounded-card border border-border bg-surface p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="space-y-3">
        <div>
          <label htmlFor={ramId} className="mb-1 block text-sm font-medium text-fg">
            Memory (RAM)
          </label>
          <select
            id={ramId}
            value={ram}
            onChange={(e) => setRam(Number(e.target.value))}
            className={select}
          >
            {RAM.map((g) => (
              <option key={g} value={g}>
                {g} GB
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={vramId} className="mb-1 block text-sm font-medium text-fg">
            Graphics card memory (VRAM)
          </label>
          <select
            id={vramId}
            value={vram}
            onChange={(e) => setVram(Number(e.target.value))}
            className={select}
          >
            {VRAM.map((g) => (
              <option key={g} value={g}>
                {g === 0 ? "No dedicated GPU" : `${g} GB`}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-muted">
          Find these in Task Manager → Performance (Memory, and GPU → Dedicated GPU memory).
        </p>
      </div>
      <output aria-live="polite" className="block rounded-control bg-bg p-4">
        <p className="text-xs uppercase tracking-wide text-muted">Recommended</p>
        <p className="mt-1 font-mono text-lg text-fg">{r.model}</p>
        <p className="mt-1 text-sm text-muted">
          Download {r.size} · {r.speed}
        </p>
        <p className="mt-2 text-sm text-muted">{r.note}</p>
        <p className="mt-3 text-sm text-fg">
          Then run{" "}
          <code className="rounded border border-border px-1 font-mono">ollama pull {r.model}</code>
        </p>
      </output>
    </div>
  );
}
