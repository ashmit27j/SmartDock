/**
 * Prompt Composer (§6): raw text or a voice transcript → a grounded `TaskSpec`.
 *
 *   Clean → Ground → Structure → (Confirm)
 *
 * Fully deterministic and local: no model call, so it runs in well under a millisecond and works
 * offline. The planner still does the real reasoning; the composer only fixes what speech gets
 * wrong (fillers, self-corrections, mangled header names) and pins vague words ("this", "the
 * email column", "last month") to concrete addresses and dates from the live workbook.
 */
import type { Risk } from "./ops";
import type { Snapshot } from "./prompt";

export type ReferenceKind = "selection" | "sheet" | "table" | "column" | "name" | "date";

export interface Reference {
  /** The words as they appear in the cleaned goal. */
  phrase: string;
  kind: ReferenceKind;
  /** Address, sheet name or ISO date range the phrase stands for. */
  resolved: string;
  detail?: string;
}

export interface Ambiguity {
  phrase: string;
  question: string;
  /** Quick-pick replacements for `phrase` (may be empty). */
  options: string[];
}

export interface TaskTarget {
  sheet?: string;
  table?: string;
  range?: string;
  column?: string;
}

export interface TaskSpec {
  goal: string;
  targets: TaskTarget[];
  stepsHint: string[];
  constraints: string[];
  references: Reference[];
  ambiguities: Ambiguity[];
  risk: Risk;
  riskReason?: string;
  source: "text" | "voice";
  /** Exactly what the user typed or said. */
  raw: string;
}

export interface ComposeOptions {
  source?: "text" | "voice";
  today?: Date;
}

// ---------- clean ----------

const FILLER = /(?<![\w'])(?:u+m+|u+h+m*|e+r+m*|e+r|h+m+|a+h+|mm+)(?![\w'])[,.]?\s*/gi;
const FILLER_PHRASES =
  /(?:^|,\s*|\s)(?:you know|i guess|kind of|basically|like)(?:,\s*|(?=[.!?]?$))/gi;
const LEAD_IN = /^(?:(?:ok(?:ay)?|so|hey|alright|right|well|now|please)[,.]?\s+)+/i;
/** "C — no, D", "red, sorry, blue", "date I mean due date", "3 actually 4", "scratch that". */
// A bare "no" is only a correction after a pause (comma or dash): "rows with no email" is not.
const CORRECTION =
  /(?:\s*[,;—–]\s*|\s+-\s+)(?:no|nope)(?:,?\s*(?:wait|sorry))?[,.]?\s+|(?:\s*[,;—–]\s*|\s+)(?:sorry|i mean|i meant|or rather|make that|wait no|scratch that)[,.]?\s+/i;
const CORRECTION_SOFT = /,\s*(?:actually|wait)[,]?\s+/i;

function tidy(s: string): string {
  return s
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,;])(?=[^\s\d])/g, "$1 ")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;.]+/, "")
    .trim();
}

function words(s: string): string[] {
  return s.trim().split(/\s+/).filter(Boolean);
}

const LINKING = new Set([
  "in",
  "to",
  "as",
  "with",
  "for",
  "on",
  "by",
  "from",
  "of",
  "at",
  "into",
  "and",
  "then",
]);

const stripPunct = (w: string) => w.toLowerCase().replace(/^[^\w]+|[^\w]+$/g, "");

/** Apply one self-correction: the words after the marker replace the matching words before it. */
function applyCorrection(text: string, re: RegExp): string | null {
  const m = re.exec(text);
  if (!m || m.index === undefined) return null;
  const before = text.slice(0, m.index);
  const afterAll = text.slice(m.index + m[0].length);
  if (!before.trim() || !afterAll.trim()) return null;
  // The correction runs to the end of the clause.
  const clauseEnd = afterAll.search(/[,;.!?](?:\s|$)|\s+(?:and|then)\s+/i);
  const correction = clauseEnd >= 0 ? afterAll.slice(0, clauseEnd) : afterAll;
  const rest = clauseEnd >= 0 ? afterAll.slice(clauseEnd) : "";
  const fix = words(correction);
  if (!fix.length) return null;
  const prev = words(before);
  // "sort by date, no, by amount": the correction restarts at an earlier word → replace from there.
  const anchor = stripPunct(fix[0] ?? "");
  let cut = -1;
  for (let i = prev.length - 1; i >= Math.max(0, prev.length - 6); i--) {
    if (stripPunct(prev[i] ?? "") === anchor) {
      cut = i;
      break;
    }
  }
  // Otherwise it replaces as many trailing words as its head has, up to the first linking word:
  // "C — no, D in red" swaps one word, "invoice date, no, due date" swaps two. A lone letter or
  // number only ever replaces one word ("to 2, actually 3 decimals").
  if (cut < 0) {
    const link = fix.findIndex((w, i) => i > 0 && LINKING.has(stripPunct(w)));
    const head = link < 0 ? fix.length : link;
    const k = /^(?:[A-Z]{1,3}|\d[\d.,%]*)$/.test(fix[0] ?? "") ? 1 : Math.min(head, 3);
    cut = Math.max(0, prev.length - k);
  }
  return `${[...prev.slice(0, cut), ...fix].join(" ")}${rest}`;
}

/** Drop fillers and resolve spoken self-corrections. Safe to run on typed text too. */
export function cleanUtterance(raw: string): string {
  let t = ` ${raw.replace(/\s+/g, " ").trim()} `;
  t = t.replace(FILLER, " ").replace(FILLER_PHRASES, " ");
  t = tidy(t).replace(LEAD_IN, "");
  for (const re of [CORRECTION, CORRECTION_SOFT]) {
    for (let guard = 0; guard < 4; guard++) {
      const next = applyCorrection(t, re);
      if (next === null) break;
      t = tidy(next);
    }
  }
  t = tidy(t).replace(/[.!]+$/, "");
  return t ? t[0]?.toUpperCase() + t.slice(1) : t;
}

// ---------- vocabulary (sheet, table, header and name terms) ----------

interface Term {
  text: string;
  kind: "sheet" | "table" | "column" | "name";
  key: string;
  wordCount: number;
  resolved: string;
  detail?: string;
  column?: string;
  sheet?: string;
  table?: string;
}

const NUMBER_WORDS: Record<string, string> = {
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  first: "1",
  second: "2",
  third: "3",
  fourth: "4",
};

/** "Q3_Revenue" → ["q3","revenue"]; "InvoiceDate" → ["invoice","date"]; "Sheet 1" → ["sheet","1"]. */
export function termWords(term: string): string[] {
  return term
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-zA-Z]{2,})(\d)/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9#%$]+/)
    .filter(Boolean);
}

const keyOf = (ws: string[]) => ws.map((w) => NUMBER_WORDS[w] ?? w).join("");

export function colToNum(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numToCol(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26))
    s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** Sheet names with spaces or punctuation need quotes in A1 references. */
export function sheetRef(sheet: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
}

function lastRow(range: string): number | undefined {
  const m = /(\d+)$/.exec(range);
  return m ? Number(m[1]) : undefined;
}

export function buildVocabulary(snap: Snapshot): Term[] {
  const out: Term[] = [];
  const seen = new Set<string>();
  const add = (t: Omit<Term, "key" | "wordCount">) => {
    const ws = termWords(t.text);
    const key = keyOf(ws);
    if (!key || seen.has(`${t.kind}:${key}`)) return;
    seen.add(`${t.kind}:${key}`);
    out.push({ ...t, key, wordCount: ws.length });
  };

  const p = snap.preview;
  if (p) {
    const end = lastRow(p.usedRange) ?? p.rowCount;
    for (const c of p.columns) {
      if (c.header === null || c.header === undefined || c.header === "") continue;
      const header = String(c.header);
      add({
        text: header,
        kind: "column",
        column: c.column,
        sheet: p.sheet,
        resolved: `${sheetRef(p.sheet)}!${c.column}${p.headerRow + 1}:${c.column}${Math.max(end, p.headerRow + 1)}`,
        detail: `column ${c.column} "${header}" on ${p.sheet}`,
      });
    }
  }
  for (const t of snap.tables ?? []) {
    add({
      text: t.name,
      kind: "table",
      table: t.name,
      sheet: t.sheet,
      resolved: `${sheetRef(t.sheet)}!${t.range}`,
      detail: `table ${t.name}`,
    });
    const m = /^\$?([A-Z]+)\$?(\d+)/.exec(t.range);
    const start = m ? colToNum(m[1] ?? "A") : 1;
    (t.headers ?? []).forEach((h, i) => {
      if (h === null || h === undefined || h === "") return;
      const col = numToCol(start + i);
      add({
        text: String(h),
        kind: "column",
        column: col,
        sheet: t.sheet,
        table: t.name,
        resolved: `${t.name}[${String(h)}]`,
        detail: `column ${col} "${String(h)}" in table ${t.name} on ${t.sheet}`,
      });
    });
  }
  for (const s of snap.sheets ?? [])
    add({
      text: s.name,
      kind: "sheet",
      sheet: s.name,
      resolved: s.name,
      detail: `sheet ${s.name} (used ${s.usedRange})`,
    });
  for (const n of snap.names ?? [])
    add({
      text: n.name,
      kind: "name",
      resolved: n.name,
      detail: n.refersTo ? `named range ${n.name} = ${n.refersTo}` : `named range ${n.name}`,
    });
  return out;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (cur[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  return max ? 1 - levenshtein(a, b) / max : 1;
}

interface Token {
  word: string;
  start: number;
  end: number;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9][A-Za-z0-9'’#%$_]*/g))
    out.push({ word: m[0], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  return out;
}

/** Common words that should never be read as a header just because a header is named that way. */
const NEVER_ALONE = new Set([
  "a",
  "i",
  "it",
  "is",
  "in",
  "on",
  "to",
  "the",
  "and",
  "or",
  "of",
  "by",
  "as",
  "at",
  "an",
  "all",
  "to",
  "for",
  "with",
]);

interface TermHit {
  start: number;
  end: number;
  term: Term;
  score: number;
}

/** Find workbook terms in the text, tolerating speech mangling ("q three revenue" → Q3_Revenue). */
function findTerms(text: string, vocab: Term[]): TermHit[] {
  const toks = tokenize(text);
  const hits: TermHit[] = [];
  for (const term of vocab) {
    const minN = Math.max(1, term.wordCount - 1);
    const maxN = Math.min(term.wordCount + 1, 5);
    for (let n = minN; n <= maxN; n++) {
      for (let i = 0; i + n <= toks.length; i++) {
        const span = toks.slice(i, i + n);
        if (span.some((t) => /['’]/.test(t.word))) continue; // "I'd" is not "ID"
        const spanWords = span.flatMap((t) => termWords(t.word));
        const cand = keyOf(spanWords);
        if (n === 1 && NEVER_ALONE.has(cand)) continue;
        let score: number;
        if (cand === term.key) score = 1;
        else if (term.key.length < 5 || cand.length < 4) continue;
        else score = similarity(cand, term.key);
        // Short keys must match exactly; longer ones may be a letter or two off.
        const need = term.key.length >= 9 ? 0.8 : 0.86;
        if (score < need) continue;
        const first = span[0];
        const last = span[span.length - 1];
        if (!first || !last) continue;
        hits.push({ start: first.start, end: last.end, term, score });
      }
    }
  }
  // Best non-overlapping hits: higher score, then longer span; columns beat sheet names on ties.
  const rank = { column: 0, table: 1, name: 2, sheet: 3 } as const;
  hits.sort(
    (a, b) =>
      b.score - a.score ||
      b.end - b.start - (a.end - a.start) ||
      rank[a.term.kind] - rank[b.term.kind],
  );
  const taken: TermHit[] = [];
  for (const h of hits) if (!taken.some((t) => h.start < t.end && t.start < h.end)) taken.push(h);
  return taken.sort((a, b) => a.start - b.start);
}

// ---------- grounding ----------

const SPOKEN_LETTERS: Record<string, string> = {
  bee: "B",
  be: "B",
  see: "C",
  sea: "C",
  dee: "D",
  gee: "G",
  aitch: "H",
  jay: "J",
  kay: "K",
  el: "L",
  em: "M",
  en: "N",
  pee: "P",
  queue: "Q",
  cue: "Q",
  are: "R",
  ess: "S",
  tee: "T",
  tea: "T",
  vee: "V",
  ex: "X",
  why: "Y",
  zed: "Z",
  zee: "Z",
};

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function dateRange(phrase: string, today: Date): string | undefined {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const range = (a: Date, b: Date) =>
    isoDate(a) === isoDate(b) ? isoDate(a) : `${isoDate(a)} to ${isoDate(b)}`;
  const p = phrase.toLowerCase().replace(/\s+/g, " ");
  const monday = (offsetWeeks: number) => {
    const day = (today.getDay() + 6) % 7;
    return new Date(y, m, d - day + offsetWeeks * 7);
  };
  const q = Math.floor(m / 3);
  switch (p) {
    case "today":
      return range(today, today);
    case "yesterday":
      return range(new Date(y, m, d - 1), new Date(y, m, d - 1));
    case "tomorrow":
      return range(new Date(y, m, d + 1), new Date(y, m, d + 1));
    case "this week":
      return range(monday(0), new Date(monday(0).getTime() + 6 * 864e5));
    case "last week":
      return range(monday(-1), new Date(monday(-1).getTime() + 6 * 864e5));
    case "this month":
      return range(new Date(y, m, 1), new Date(y, m + 1, 0));
    case "last month":
      return range(new Date(y, m - 1, 1), new Date(y, m, 0));
    case "next month":
      return range(new Date(y, m + 1, 1), new Date(y, m + 2, 0));
    case "this quarter":
      return range(new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0));
    case "last quarter":
      return range(new Date(y, q * 3 - 3, 1), new Date(y, q * 3, 0));
    case "this year":
      return range(new Date(y, 0, 1), new Date(y, 11, 31));
    case "last year":
      return range(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31));
    default:
      return undefined;
  }
}

const DATE_PHRASES =
  /\b(today|yesterday|tomorrow|(?:this|last|next) (?:week|month|quarter|year))\b/gi;

const SELECTION_PHRASES =
  /\b(?:(?:the|my|current) )?selection\b|\b(?:the )?(?:selected|highlighted) (?:cells?|rows?|columns?|range|area|data|values)\b|\b(?:these|those) (?:cells|rows|columns|values|numbers|dates)\b|\bthis (?:range|cell|column|row|block|data)\b/gi;
const SELECTION_PRONOUN =
  /\b(?:make|format|bold|italicize|underline|sort|clear|delete|highlight|colou?r|fill|copy|sum|total|count|clean|trim|fix|convert|turn|round|wrap|center|centre|merge|unmerge|autofit|filter|dedupe|uppercase|lowercase|capitali[sz]e|split|move) (this|these|that)\b(?! (?:sheet|tab|worksheet|table|workbook|column|row|cell|range))/gi;
const SHEET_DEICTIC =
  /\b(?:this|the current|current|the active|active) (?:sheet|tab|worksheet)\b/gi;
const TABLE_DEICTIC = /\b(?:this|the) table\b/gi;
const COLUMN_LETTER =
  /\bcolumns? ([A-Z]{1,3}|[a-z]+)\b(?:\s*(?:to|through|-|–)\s*([A-Z]{1,3})\b)?/g;
const NAMED_COLUMN = /\bthe ((?:[\w#%$&/-]+ ){0,3}?[\w#%$&/-]+) (?:column|field)\b/gi;

function selectionInfo(sel: string): { sheet?: string; cells: number; multi: boolean } {
  const [sheetPart, addr = sheetPart] = sel.includes("!") ? sel.split("!") : [undefined, sel];
  let cells = 0;
  for (const area of (addr ?? "").split(",")) {
    const m = /^\$?([A-Z]+)?\$?(\d+)?(?::\$?([A-Z]+)?\$?(\d+)?)?$/.exec(area.trim());
    if (!m) return { sheet: sheetPart, cells: 2, multi: true };
    const c1 = m[1] ? colToNum(m[1]) : 1;
    const c2 = m[3] ? colToNum(m[3]) : m[4] && !m[3] ? 16384 : c1;
    const r1 = m[2] ? Number(m[2]) : 1;
    const r2 = m[4] ? Number(m[4]) : m[3] && !m[4] ? 1048576 : r1;
    cells += (Math.abs(c2 - c1) + 1) * (Math.abs(r2 - r1) + 1);
  }
  return { sheet: sheetPart?.replace(/^'|'$/g, ""), cells, multi: cells > 1 };
}

interface Grounding {
  text: string;
  references: Reference[];
  ambiguities: Ambiguity[];
  targets: TaskTarget[];
}

function ground(cleaned: string, snap: Snapshot, today: Date): Grounding {
  const references: Reference[] = [];
  const ambiguities: Ambiguity[] = [];
  const targets: TaskTarget[] = [];
  const addTarget = (t: TaskTarget) => {
    if (!targets.some((x) => JSON.stringify(x) === JSON.stringify(t))) targets.push(t);
  };
  const addRef = (r: Reference) => {
    if (
      !references.some(
        (x) => x.phrase.toLowerCase() === r.phrase.toLowerCase() && x.resolved === r.resolved,
      )
    )
      references.push(r);
  };
  const vocab = buildVocabulary(snap);
  const columns = vocab.filter((t) => t.kind === "column");
  const active = snap.activeSheet ?? snap.preview?.sheet;
  let text = cleaned;

  // 1. Spoken column letters: "column see" → "column C"; "column C" → the header it holds.
  text = text.replace(COLUMN_LETTER, (all, a: string, b?: string) => {
    const first = /^[A-Z]{1,3}$/.test(a) ? a : SPOKEN_LETTERS[a.toLowerCase()];
    if (!first) return all;
    const word = all.toLowerCase().startsWith("columns") ? "columns" : "column";
    const phrase = b ? `${word} ${first} to ${b}` : `${word} ${first}`;
    const header = columns.find(
      (c) => c.column === first && c.sheet === snap.preview?.sheet && !c.table,
    );
    if (active) {
      addRef({
        phrase,
        kind: "column",
        resolved: `${sheetRef(active)}!${first}:${b ?? first}`,
        detail: header && !b ? `header "${header.text}"` : undefined,
      });
      addTarget({ sheet: active, column: b ? `${first}:${b}` : first });
    }
    return phrase;
  });

  // 2. Workbook vocabulary: snap mangled header / sheet / table names to their real spelling.
  const hits = findTerms(text, vocab);
  let shift = 0;
  for (const h of hits) {
    const said = text.slice(h.start + shift, h.end + shift);
    const canonical = h.term.text;
    // Inside "column X" we already resolved by letter; don't rewrite single letters.
    if (/^[A-Z]{1,3}$/.test(said) && h.term.kind === "column" && said !== canonical) continue;
    text = text.slice(0, h.start + shift) + canonical + text.slice(h.end + shift);
    shift += canonical.length - said.length;
    const t = h.term;
    addRef({ phrase: canonical, kind: t.kind, resolved: t.resolved, detail: t.detail });
    if (t.kind === "column") addTarget({ sheet: t.sheet, table: t.table, column: t.column });
    else if (t.kind === "table") addTarget({ sheet: t.sheet, table: t.table });
    else if (t.kind === "sheet") addTarget({ sheet: t.sheet });
  }
  const known = new Set(hits.map((h) => h.term.text.toLowerCase()));

  // 3. "the amount column" that didn't match exactly: partial matches → resolve or ask.
  for (const m of text.matchAll(NAMED_COLUMN)) {
    const name = m[1] ?? "";
    if (
      known.has(name.toLowerCase()) ||
      /^(?:first|last|next|previous|same|new|whole|entire|selected|this|that)$/i.test(name)
    )
      continue;
    if (/\b(?:column|field)$/i.test(name)) continue;
    const ws = termWords(name).filter((w) => !NEVER_ALONE.has(w));
    if (!ws.length) continue;
    const contains = columns.filter((c) => {
      const cw = termWords(c.text);
      return ws.every((w) => cw.some((x) => x === w || x.startsWith(w) || w.startsWith(x)));
    });
    const phrase = m[0];
    if (contains.length === 1) {
      const c = contains[0] as Term;
      addRef({ phrase, kind: "column", resolved: c.resolved, detail: c.detail });
      addTarget({ sheet: c.sheet, table: c.table, column: c.column });
    } else if (contains.length > 1) {
      ambiguities.push({
        phrase,
        question: `Which column is "${name}"?`,
        options: [...new Set(contains.map((c) => `the ${c.text} column`))].slice(0, 4),
      });
    } else if (columns.length) {
      const key = keyOf(ws);
      const close = [...columns]
        .map((c) => ({ c, s: similarity(key, c.key) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 3)
        .map(({ c }) => `the ${c.text} column`);
      ambiguities.push({
        phrase,
        question: `There's no "${name}" column on ${snap.preview?.sheet ?? "this sheet"}. Which one did you mean?`,
        options: [...new Set(close)],
      });
    }
  }

  // 4. "this", "the selection", "these rows" → the current selection.
  const sel = snap.selection ?? undefined;
  const selPhrases = [
    ...[...text.matchAll(SELECTION_PHRASES)].map((m) => m[0]),
    ...[...text.matchAll(SELECTION_PRONOUN)].map((m) => m[1] ?? ""),
  ].filter(Boolean);
  for (const phrase of selPhrases) {
    if (!sel) {
      ambiguities.push({
        phrase,
        question: `Nothing is selected in Excel. What does "${phrase}" refer to?`,
        options: [],
      });
      continue;
    }
    const info = selectionInfo(sel);
    const plural = /\b(?:these|those|cells|rows|columns|range|area|data|values)\b/i.test(phrase);
    addRef({
      phrase,
      kind: "selection",
      resolved: sel,
      detail: info.multi ? undefined : "a single cell",
    });
    addTarget({ sheet: info.sheet ?? active, range: sel });
    if (plural && !info.multi && snap.preview) {
      const used = `${sheetRef(snap.preview.sheet)}!${snap.preview.usedRange}`;
      ambiguities.push({
        phrase,
        question: `Only ${sel} is selected. Did you mean all the data on ${snap.preview.sheet}?`,
        options: [`the data in ${used}`, `cell ${sel}`],
      });
    }
  }

  // 5. "this sheet" / "the table".
  for (const m of text.matchAll(SHEET_DEICTIC)) {
    if (!active) continue;
    addRef({ phrase: m[0], kind: "sheet", resolved: active });
    addTarget({ sheet: active });
  }
  for (const m of text.matchAll(TABLE_DEICTIC)) {
    const tables = snap.tables ?? [];
    const onSheet = tables.filter((t) => t.sheet === active);
    const pool = onSheet.length ? onSheet : tables;
    if (pool.length === 1) {
      const t = pool[0] as (typeof tables)[number];
      addRef({
        phrase: m[0],
        kind: "table",
        resolved: `${sheetRef(t.sheet)}!${t.range}`,
        detail: `table ${t.name}`,
      });
      addTarget({ sheet: t.sheet, table: t.name });
    } else if (pool.length > 1) {
      ambiguities.push({
        phrase: m[0],
        question: "Which table?",
        options: pool.slice(0, 4).map((t) => `table ${t.name}`),
      });
    } else if (snap.preview) {
      const used = `${sheetRef(snap.preview.sheet)}!${snap.preview.usedRange}`;
      addRef({
        phrase: m[0],
        kind: "table",
        resolved: used,
        detail: "no Excel table yet — the used range",
      });
      addTarget({ sheet: snap.preview.sheet, range: used });
    }
  }

  // 6. Relative dates.
  for (const m of text.matchAll(DATE_PHRASES)) {
    const r = dateRange(m[0], today);
    if (r) addRef({ phrase: m[0], kind: "date", resolved: r });
  }

  return { text, references, ambiguities, targets };
}

// ---------- structure ----------

const READ_VERBS = "explain|check|list|find|show|tell";
const WRITE_VERBS =
  "make|bold|italicize|underline|freeze|unfreeze|convert|sort|filter|remove|delete|dedupe|de-duplicate|highlight|format|add|insert|create|rename|fill|clear|trim|split|join|combine|merge|unmerge|sum|total|count|calculate|compute|colou?r|autofit|resize|hide|unhide|move|copy|replace|change|set|turn|apply|put|wrap|protect|unprotect|lock|round|extract|flag|mark|average|chart|plot|pivot|group|subtotal|number|name|clean|fix|standardi[sz]e|normali[sz]e|transpose|append|compare|label|shade|center|centre|align|title";
const VERBS = `${WRITE_VERBS}|${READ_VERBS}|then`;
const MUTATING = new RegExp(`\\b(?:${WRITE_VERBS})\\b`, "i");
const CLAUSE_SPLIT = new RegExp(
  `\\s*(?:;|\\.\\s+|,?\\s+and then\\s+|,?\\s+then\\s+|,\\s*but\\s+|,\\s*(?=(?:${VERBS})\\b)|\\s+and\\s+(?=(?:${VERBS})\\b)|\\s+and\\s+(?=(?:don'?t|do not|never|keep|leave)\\b))\\s*`,
  "i",
);
const CONSTRAINT =
  /^(?:but\s+)?(?:don'?t|do not|never|without|keep|leave|only|except|make sure|ensure|avoid|no need)\b/i;

const DESTRUCTIVE = [
  /\b(?:delete|remove|erase|wipe|purge|drop)\b/i,
  /\bde-?dup(?:e|licate)s?\b/i,
  /\bclear\b(?! (?:the )?(?:filters?|formatting|format|highlight(?:ing)?|colou?rs?))/i,
  /\boverwrite\b/i,
  /\bunmerge\b/i,
  /\bconvert .* (?:to|into) values\b/i,
];
/** Real questions ("what is the total of …") never change the workbook. */
const QUESTION = /^(?:what|which|why|how|who|where|when|is|are|does|do|did|can i|should)\b/i;
/** Read-only imperatives, as long as nothing mutating follows ("list the sheets", not "find and delete"). */
const READ_ONLY = /^(?:explain|tell me|show me|list|check|find|count how many)\b/i;
const FORMATTING_ONLY =
  /\b(?:remove|delete|clear) (?:the |all )?(?:filters?|formatting|bold|highlight(?:ing)?|colou?rs?|borders?)\b/i;

function assessRisk(goal: string): { risk: Risk; reason?: string } {
  const hit = DESTRUCTIVE.map((re) => re.exec(goal)).find(Boolean);
  if (hit && !FORMATTING_ONLY.test(goal))
    return { risk: "destructive", reason: `“${hit[0]}” removes or replaces data` };
  if (QUESTION.test(goal) || (READ_ONLY.test(goal) && !MUTATING.test(goal)))
    return { risk: "safe" };
  return { risk: "modifies" };
}

/** Turn what the user typed or said into a grounded TaskSpec (§6). */
export function composeTask(raw: string, snap: Snapshot, opts: ComposeOptions = {}): TaskSpec {
  const source = opts.source ?? "text";
  const today = opts.today ?? new Date();
  const cleaned =
    source === "voice" ? cleanUtterance(raw) : tidy(raw).replace(/^./, (c) => c.toUpperCase());
  const g = ground(cleaned, snap, today);
  const clauses = g.text
    .split(CLAUSE_SPLIT)
    .map((c) => tidy(c).replace(/[.!]+$/, ""))
    .filter((c) => c.length > 1);
  const stepsHint = clauses.filter((c) => !CONSTRAINT.test(c));
  const constraints = clauses
    .filter((c) => CONSTRAINT.test(c))
    .map((c) => c.replace(/^but\s+/i, ""));
  const { risk, reason } = assessRisk(g.text);
  return {
    goal: g.text,
    targets: g.targets.length ? g.targets : active(snap),
    stepsHint: stepsHint.length > 1 ? stepsHint : [],
    constraints,
    references: g.references,
    ambiguities: g.ambiguities,
    risk,
    riskReason: reason,
    source,
    raw,
  };
}

function active(snap: Snapshot): TaskTarget[] {
  const s = snap.activeSheet ?? snap.preview?.sheet;
  return s ? [{ sheet: s }] : [];
}

/**
 * §6 step 6: confirm before planning when something is unclear, or when a spoken request would
 * remove data (a mis-heard word shouldn't delete rows). Typed requests only stop for ambiguities;
 * every plan is previewed before it's applied anyway.
 */
export function needsConfirm(spec: TaskSpec): boolean {
  return spec.ambiguities.length > 0 || (spec.source === "voice" && spec.risk === "destructive");
}

/** Replace an ambiguous phrase with the option the user picked and re-ground. */
export function resolveAmbiguity(
  spec: TaskSpec,
  phrase: string,
  choice: string,
  snap: Snapshot,
): TaskSpec {
  const goal = spec.goal.replace(phrase, choice);
  const next = composeTask(goal, snap, { source: "text" });
  return { ...next, source: spec.source, raw: spec.raw };
}

/** The TaskSpec as the planner sees it (§6 "Show me the prompt"). */
export function formatTaskSpec(spec: TaskSpec): string {
  const lines = [`Goal: ${spec.goal}`];
  if (spec.stepsHint.length)
    lines.push(
      `Steps the user described: ${spec.stepsHint.map((s, i) => `${i + 1}) ${s}`).join(" ")}`,
    );
  if (spec.constraints.length) lines.push(`Constraints: ${spec.constraints.join("; ")}`);
  if (spec.references.length)
    lines.push(
      `Resolved references: ${spec.references
        .map((r) => `"${r.phrase}" = ${r.resolved}${r.detail ? ` (${r.detail})` : ""}`)
        .join("; ")}`,
    );
  if (spec.risk === "destructive") lines.push("Risk: removes data; the user has been warned.");
  const raw = spec.raw.trim();
  if (raw !== spec.goal)
    lines.push(
      spec.source === "voice"
        ? `Transcribed speech (may contain recognition errors): ${JSON.stringify(raw)}`
        : `User's exact words: ${JSON.stringify(raw)}`,
    );
  return lines.join("\n");
}
