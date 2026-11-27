/**
 * Key-sequence buttons (§7.2 type 4): "Alt,H,O,I" presses Alt then H, O, I (ribbon accelerators);
 * "Ctrl+Shift+L" is one chord. Parsed and validated here; the Rust side focuses Excel and sends
 * the chords with SendInput.
 */

export interface KeyChord {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  win: boolean;
  /** Normalised key name: "A"–"Z", "0"–"9", "F1"–"F24", "Enter", "Tab", "Esc", "Space", … */
  key: string | null;
}

const NAMED: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  esc: "Esc",
  escape: "Esc",
  space: "Space",
  spacebar: "Space",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  ins: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pgup: "PageUp",
  pagedown: "PageDown",
  pgdn: "PageDown",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  menu: "Menu",
  apps: "Menu",
  ";": ";",
  "=": "=",
  "-": "-",
  "/": "/",
  "`": "`",
  "'": "'",
  "[": "[",
  "]": "]",
  "\\": "\\",
  ".": ".",
};

const MODS: Record<string, keyof Omit<KeyChord, "key">> = {
  ctrl: "ctrl",
  control: "ctrl",
  shift: "shift",
  alt: "alt",
  win: "win",
  windows: "win",
};

export class KeySequenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeySequenceError";
  }
}

function keyName(token: string): string {
  const t = token.trim();
  if (/^[A-Za-z0-9]$/.test(t)) return t.toUpperCase();
  if (/^f([1-9]|1\d|2[0-4])$/i.test(t)) return t.toUpperCase();
  const named = NAMED[t.toLowerCase()];
  if (named) return named;
  throw new KeySequenceError(`Unknown key “${t}”.`);
}

/** "Alt,H,O,I" → 4 chords; "Ctrl+Shift+L" → 1 chord; "Alt" alone → chord with key null. */
export function parseKeySequence(text: string): KeyChord[] {
  const chords = text
    .split(/\s*,\s*|\s+then\s+/i)
    .filter((s) => s.trim().length > 0)
    .map((part) => {
      // "Ctrl++" means Ctrl and "+": keep a trailing literal plus.
      const tokens = part.trim() === "+" ? ["+"] : part.split("+").filter((x) => x.length > 0);
      if (part.trim().endsWith("++")) tokens.push("+");
      const chord: KeyChord = { ctrl: false, shift: false, alt: false, win: false, key: null };
      for (const tok of tokens) {
        const mod = MODS[tok.trim().toLowerCase()];
        if (mod) chord[mod] = true;
        else if (chord.key !== null)
          throw new KeySequenceError(`“${part}” has two keys; separate steps with commas.`);
        else chord.key = tok === "+" ? "=" : keyName(tok);
      }
      if (!chord.key && !chord.alt && !chord.ctrl && !chord.shift && !chord.win)
        throw new KeySequenceError(`“${part}” is empty.`);
      return chord;
    });
  if (!chords.length) throw new KeySequenceError("Enter at least one key.");
  if (chords.length > 30) throw new KeySequenceError("Use at most 30 key steps.");
  if (chords.some((c) => c.win && c.key === "L"))
    throw new KeySequenceError("Win+L locks the PC; that can't be a button.");
  return chords;
}

export function formatChord(c: KeyChord): string {
  return [c.ctrl && "Ctrl", c.alt && "Alt", c.shift && "Shift", c.win && "Win", c.key]
    .filter(Boolean)
    .join("+");
}
