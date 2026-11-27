export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "ae-theme";

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

/** Pick the theme to show: a stored choice wins, otherwise the fallback (system or product default). */
export function resolveTheme(stored: unknown, fallback: Theme): Theme {
  return isTheme(stored) ? stored : fallback;
}

export function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(value) ? value : null;
  } catch {
    return null;
  }
}

export function systemTheme(): Theme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: Theme, persist = true): void {
  document.documentElement.dataset.theme = theme;
  if (!persist) return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable (private mode, locked-down profile); the theme still applies.
  }
}

/** Forget the stored choice so the theme follows the system again. */
export function clearStoredTheme(): void {
  try {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Nothing stored or storage unavailable: already following the system.
  }
}
