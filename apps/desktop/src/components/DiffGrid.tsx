import { cn } from "@autoexcel/ui";

type Cell = string | number | boolean | null;

export interface DiffData {
  startRow?: number;
  startColumn?: string;
  before?: Cell[][];
  after?: Cell[][];
  totalRows?: number;
}

const colNumber = (s: string) =>
  [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const colLetter = (n: number) => {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26))
    s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

const show = (v: Cell | undefined) =>
  v === null || v === undefined ? "" : typeof v === "number" ? String(+v.toFixed(6)) : String(v);

/** Mini before/after sheet: shows the result, highlighting changed cells (hover for the old value). */
export function DiffGrid({
  data,
  maxRows = 6,
  maxCols = 8,
}: {
  data: DiffData;
  maxRows?: number;
  maxCols?: number;
}) {
  const before = data.before ?? [];
  const after = data.after;
  const grid = after ?? before;
  if (!grid.length) return null;
  const rows = Math.min(grid.length, maxRows);
  const cols = Math.min(Math.max(...grid.map((r) => r.length)), maxCols);
  const startCol = colNumber(data.startColumn ?? "A");
  const startRow = data.startRow ?? 1;
  const changed = (i: number, j: number) =>
    after !== undefined &&
    after[i]?.[j] !== undefined &&
    show(after[i]?.[j]) !== show(before[i]?.[j]);

  return (
    <div className="mt-2 overflow-x-auto rounded-control border border-border">
      <table className="w-full border-collapse font-mono text-[11px] leading-4">
        <thead>
          <tr className="bg-surface-2 text-muted">
            <th className="w-7 border-b border-r border-border px-1 font-normal" />
            {Array.from({ length: cols }, (_, j) => (
              <th key={j} className="border-b border-r border-border px-1.5 font-normal">
                {colLetter(startCol + j)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              <td className="border-r border-border bg-surface-2 px-1 text-right text-muted">
                {startRow + i}
              </td>
              {Array.from({ length: cols }, (_, j) => (
                <td
                  key={j}
                  title={changed(i, j) ? `was: ${show(before[i]?.[j]) || "(empty)"}` : undefined}
                  className={cn(
                    "max-w-32 truncate whitespace-pre border-r border-b border-border px-1.5 text-fg",
                    changed(i, j) && "bg-accent-subtle text-accent",
                  )}
                >
                  {show(grid[i]?.[j])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(data.totalRows ?? 0) > rows && (
        <p className="border-t border-border px-2 py-0.5 text-[11px] text-muted">
          …{(data.totalRows ?? 0) - rows} more rows
        </p>
      )}
    </div>
  );
}
