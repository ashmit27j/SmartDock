import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name; also shown as the tooltip. */
  label: string;
  children: ReactNode;
  active?: boolean;
}

/** 16px icon in a 32px hit target (toolbar slot spec, §8). */
export function IconButton({
  label,
  active,
  className,
  type = "button",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-control text-muted transition-colors",
        "hover:bg-surface-2 hover:text-fg",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
        "disabled:pointer-events-none disabled:opacity-40",
        active && "bg-accent-subtle text-accent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
