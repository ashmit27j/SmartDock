import { useCallback, useEffect, useRef, useState } from "react";
import {
  type DownloadProgress,
  type MicPhase,
  onNative,
  type Transcript,
  type VoiceStatus,
  voice,
} from "./lib/native";
import { loadMicDevice } from "./lib/storage";

const LEVEL_BARS = 28;
/** A click shorter than this toggles recording; holding longer is push-to-talk. */
const TAP_MS = 350;

export interface VoiceHandlers {
  /** Recording started: a good moment to prefetch the workbook snapshot. */
  onListen?: () => void;
  onTranscript: (t: Transcript) => void;
  onError: (kind: string, message: string) => void;
}

/**
 * Voice input state for the pill. Rust owns the mic and the model; this mirrors its events so the
 * mic button and the global push-to-talk key (Ctrl+Alt+Space) look and behave the same.
 */
export function useVoice(handlers: VoiceHandlers) {
  const [mic, setMic] = useState<MicPhase>("idle");
  const [source, setSource] = useState("");
  const [levels, setLevels] = useState<number[]>(() => Array(LEVEL_BARS).fill(0));
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [download, setDownload] = useState<DownloadProgress | null>(null);
  const h = useRef(handlers);
  h.current = handlers;
  const pressedAt = useRef(0);
  const latched = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await voice.status());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    const device = loadMicDevice();
    void voice.setDevice(device).then(refresh);
    const offs = [
      onNative("voice-state", ({ state, source }) => {
        setMic(state);
        setSource(source);
        if (state === "listening") {
          setLevels(Array(LEVEL_BARS).fill(0));
          h.current.onListen?.();
        }
        if (state === "idle") latched.current = false;
      }),
      onNative("voice-level", (level) =>
        setLevels((prev) => [...prev.slice(1), Math.min(1, Math.max(0, level))]),
      ),
      onNative("voice-transcript", (t) => h.current.onTranscript(t)),
      onNative("voice-error", ({ kind, message }) => {
        if (kind === "no_model") void refresh();
        h.current.onError(kind, message);
      }),
      onNative("voice-engine", (engine) => {
        setStatus((s) => (s ? { ...s, engine } : s));
        // A failed load may have removed damaged model files: re-read what's installed.
        if (engine === "error") void refresh();
      }),
      onNative("voice-download", (p) => {
        setDownload(p.stage === "done" ? null : p);
        if (p.stage === "done" || p.stage === "error") void refresh();
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [refresh]);

  const ready = !!status?.models.find((m) => m.id === status.activeModel)?.installed;

  /** Mic button: hold to talk, or tap once to start and again to stop. */
  const press = useCallback(() => {
    if (mic === "processing") return;
    if (mic === "listening") {
      latched.current = false;
      void voice.stop();
      return;
    }
    pressedAt.current = performance.now();
    void voice.start();
  }, [mic]);

  const release = useCallback(() => {
    if (!pressedAt.current) return;
    const held = performance.now() - pressedAt.current;
    pressedAt.current = 0;
    if (held < TAP_MS) latched.current = true;
    else void voice.stop();
  }, []);

  const cancel = useCallback(() => {
    latched.current = false;
    pressedAt.current = 0;
    void voice.cancel();
  }, []);

  return { mic, source, levels, status, download, ready, refresh, press, release, cancel };
}
