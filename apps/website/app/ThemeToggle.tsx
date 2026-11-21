"use client";

import { applyTheme, IconButton, isTheme, type Theme } from "@autoexcel/ui";
import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const current = document.documentElement.dataset.theme;
    setTheme(isTheme(current) ? current : "light");
  }, []);

  const next: Theme = theme === "dark" ? "light" : "dark";

  return (
    <IconButton
      label={next === "dark" ? "Switch to dark theme" : "Switch to white theme"}
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
    >
      {theme === "dark" ? (
        <Sun className="size-4" aria-hidden />
      ) : (
        <Moon className="size-4" aria-hidden />
      )}
    </IconButton>
  );
}
