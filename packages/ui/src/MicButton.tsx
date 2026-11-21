import { LoaderCircle, Mic } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

export type MicState = "idle" | "listening" | "processing";

export interface MicButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  state?: MicState;
}

const labels: Record<MicState, string> = {
  idle: "Start voice input",
  listening: "Listening — release to send",
  processing: "Transcribing…",
};

export function MicButton({ state = "idle", className, title, ...props }: MicButtonProps) {
  return (
    <button
      type="button"
      aria-label={labels[state]}
      aria-pressed={state === "listening"}
      title={title ?? labels[state]}
      data-state={state}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-[background-color,box-shadow,color]",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
        "disabled:pointer-events-none disabled:opacity-50",
        state === "idle" && "bg-accent-subtle text-accent hover:bg-accent hover:text-on-accent",
        state === "listening" && "bg-accent text-on-accent shadow-mic-glow",
        state === "processing" && "bg-surface-2 text-accent",
        className,
      )}
      {...props}
    >
      {state === "processing" ? (
        <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <Mic className="size-4" aria-hidden />
      )}
    </button>
  );
}
