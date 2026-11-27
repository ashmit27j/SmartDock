import { Button, cn } from "@smartdock/ui";
import { Wrench } from "lucide-react";
import type { Fix, Report } from "../useAgent";

const show = (v: unknown) =>
  v === null || v === undefined
    ? ""
    : typeof v === "number"
      ? String(+v.toFixed(4))
      : typeof v === "boolean"
        ? v
          ? "TRUE"
          : "FALSE"
        : String(v);

const SEVERITY: Record<string, string> = {
  error: "text-danger",
  warning: "text-warning",
  info: "text-info",
};

/** Read-only tool output (summary, compare, health check, column types) as a compact table. */
export function ReportTable({
  report,
  fixes,
  onFix,
  maxRows = 50,
}: {
  report: Report;
  fixes?: Fix[];
  onFix?: (fix: Fix) => void;
  maxRows?: number;
}) {
  const fixFor = (row: unknown[]) => fixes?.find((f) => f.issue === row[2]);
  const severityCol = report.columns[0] === "Severity";
  return (
    <div className="mt-2">
      <p className="mb-1 text-[11px] font-medium text-muted">{report.title}</p>
      {report.rows.length === 0 ? (
        <p className="text-xs text-muted">Nothing to report.</p>
      ) : (
        <div className="max-h-64 overflow-auto rounded-control border border-border">
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 bg-surface">
              <tr>
                {report.columns.map((c) => (
                  <th
                    key={c}
                    scope="col"
                    className="border-b border-border px-1.5 py-1 text-left font-medium text-muted"
                  >
                    {c}
                  </th>
                ))}
                {onFix && fixes?.length ? <th className="border-b border-border" /> : null}
              </tr>
            </thead>
            <tbody>
              {report.rows.slice(0, maxRows).map((row, i) => {
                const fix = fixFor(row);
                return (
                  <tr key={i} className="odd:bg-surface-2">
                    {row.map((v, j) => (
                      <td
                        key={j}
                        className={cn(
                          "px-1.5 py-0.5 align-top text-fg",
                          typeof v === "number" && "text-right font-mono",
                          severityCol && j === 0 && SEVERITY[String(v)],
                        )}
                      >
                        {show(v)}
                      </td>
                    ))}
                    {onFix && fixes?.length ? (
                      <td className="px-1 py-0.5 text-right">
                        {fix && (
                          <Button size="sm" variant="ghost" onClick={() => onFix(fix)}>
                            <Wrench className="size-3" aria-hidden /> Fix
                          </Button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {report.rows.length > maxRows && (
        <p className="mt-1 text-[11px] text-muted">
          Showing {maxRows} of {report.rows.length} rows.
        </p>
      )}
    </div>
  );
}

/** Pull a report / fixes / saved path out of an op result or preview payload. */
export function extras(payload: unknown): { report?: Report; fixes?: Fix[]; path?: string } {
  if (!payload || typeof payload !== "object") return {};
  const p = payload as { report?: Report; fixes?: Fix[]; path?: string };
  return {
    ...(p.report?.columns ? { report: p.report } : {}),
    ...(Array.isArray(p.fixes) && p.fixes.length ? { fixes: p.fixes } : {}),
    ...(typeof p.path === "string" ? { path: p.path } : {}),
  };
}
