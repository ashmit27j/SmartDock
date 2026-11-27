/**
 * Where a one-click tool acts (§7.3: "runs it on the current selection"). Everything is computed
 * from the context snapshot, so a button press costs one bridge read and no model call.
 */
import { colToNum, numToCol, type Snapshot, sheetRef, termWords } from "@smartdock/agent";

export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandError";
  }
}

interface Box {
  sheet: string;
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

const CELL = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;

/** "Sheet1!B2:D9" / "'My Sheet'!B2" → box. Whole rows/columns are not used here. */
export function parseBox(ref: string): Box | null {
  const bang = ref.lastIndexOf("!");
  if (bang < 0) return null;
  const sheet = ref
    .slice(0, bang)
    .replace(/^'(.*)'$/, "$1")
    .replace(/''/g, "'");
  const [a, b = a] = ref.slice(bang + 1).split(":");
  const ma = a ? CELL.exec(a) : null;
  const mb = b ? CELL.exec(b) : null;
  if (!ma?.[1] || !ma[2] || !mb?.[1] || !mb[2]) return null;
  const [c1, c2] = [colToNum(ma[1]), colToNum(mb[1])].sort((x, y) => x - y) as [number, number];
  const [r1, r2] = [Number(ma[2]), Number(mb[2])].sort((x, y) => x - y) as [number, number];
  return { sheet, c1, r1, c2, r2 };
}

export function boxRef(b: Box): string {
  const a = `${numToCol(b.c1)}${b.r1}`;
  const z = `${numToCol(b.c2)}${b.r2}`;
  return `${sheetRef(b.sheet)}!${a === z ? a : `${a}:${z}`}`;
}

const cellCount = (b: Box) => (b.c2 - b.c1 + 1) * (b.r2 - b.r1 + 1);

/** The active sheet's data block (used range). */
export function dataBox(snap: Snapshot): Box {
  const p = snap.preview;
  if (!p) throw new CommandError("Open a sheet with data first.");
  const used = parseBox(`${sheetRef(p.sheet)}!${p.usedRange}`);
  if (!used || (used.r1 === used.r2 && used.c1 === used.c2 && p.rowCount <= 1))
    throw new CommandError(`${p.sheet} looks empty.`);
  return used;
}

export function selectionBox(snap: Snapshot): Box | null {
  return snap.selection ? parseBox(snap.selection) : null;
}

/** A multi-cell selection on the active sheet, or the whole data block. */
export function selectionOrData(snap: Snapshot): string {
  const sel = selectionBox(snap);
  if (sel && cellCount(sel) > 1 && sel.sheet === snap.preview?.sheet) {
    // A selection of whole columns/rows comes back huge: clip it to the data.
    const data = dataBox(snap);
    const clipped: Box = {
      sheet: sel.sheet,
      c1: Math.max(sel.c1, data.c1),
      c2: Math.min(sel.c2, data.c2),
      r1: Math.max(sel.r1, data.r1),
      r2: Math.min(sel.r2, data.r2),
    };
    if (clipped.c1 <= clipped.c2 && clipped.r1 <= clipped.r2) return boxRef(clipped);
  }
  return boxRef(dataBox(snap));
}

export function headerRowRef(snap: Snapshot): string {
  const d = dataBox(snap);
  return boxRef({ ...d, r2: d.r1 });
}

/** Header names (or letters) of the active sheet's columns. */
export function columns(snap: Snapshot): { letter: string; header: string }[] {
  return (snap.preview?.columns ?? []).map((c) => ({
    letter: c.column,
    header: c.header === null || c.header === undefined ? "" : String(c.header),
  }));
}

const key = (s: string) => termWords(s).join(" ");

/** "email", "Email", "the email column", "column c", "C" → column letter, or null. */
export function matchColumn(phrase: string, snap: Snapshot): string | null {
  const p = phrase
    .trim()
    .replace(/^(the|a)\s+/i, "")
    .replace(/\s+col(umn)?s?$/i, "")
    .replace(/^col(umn)?\s+/i, "");
  if (!p) return null;
  const cols = columns(snap);
  const want = key(p);
  const exact = cols.find((c) => c.header && key(c.header) === want);
  if (exact) return exact.letter;
  if (/^[A-Za-z]{1,2}$/.test(p)) {
    const letter = p.toUpperCase();
    if (!cols.length || cols.some((c) => c.letter === letter)) return letter;
  }
  // "date" → "DueDate" when exactly one header contains the words.
  const partial = cols.filter((c) => c.header && ` ${key(c.header)} `.includes(` ${want} `));
  return partial.length === 1 ? (partial[0]?.letter ?? null) : null;
}

/** Data cells of one column (below the header), e.g. Sheet1!C2:C480. */
export function columnData(snap: Snapshot, letter: string, withHeader = false): string {
  const d = dataBox(snap);
  const c = colToNum(letter);
  return boxRef({ sheet: d.sheet, c1: c, c2: c, r1: withHeader ? d.r1 : d.r1 + 1, r2: d.r2 });
}

/**
 * The column(s) a column tool acts on: named columns, else a multi-cell selection, else the
 * column of the active cell (data rows only).
 */
export function columnTarget(snap: Snapshot, named?: string[], withHeader = false): string {
  if (named?.length) {
    const letters = named.map((n) => n.toUpperCase()).sort((a, b) => colToNum(a) - colToNum(b));
    const first = letters[0] as string;
    const last = letters[letters.length - 1] as string;
    if (letters.length === 1) return columnData(snap, first, withHeader);
    const d = dataBox(snap);
    return boxRef({
      sheet: d.sheet,
      c1: colToNum(first),
      c2: colToNum(last),
      r1: withHeader ? d.r1 : d.r1 + 1,
      r2: d.r2,
    });
  }
  const sel = selectionBox(snap);
  if (sel && sel.sheet === snap.preview?.sheet) {
    if (cellCount(sel) > 1) return selectionOrData(snap);
    return columnData(snap, numToCol(sel.c1), withHeader);
  }
  throw new CommandError("Select the cells or name the column, e.g. “text to number Amount”.");
}

/** Two columns to the right of the data: a free spot for a transposed copy. */
export function besideData(snap: Snapshot): string {
  const d = dataBox(snap);
  return boxRef({ sheet: d.sheet, c1: d.c2 + 2, c2: d.c2 + 2, r1: d.r1, r2: d.r1 });
}
