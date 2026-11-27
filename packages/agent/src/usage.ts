/** Usage meter (§7.5): tokens and estimated cost per call, daily/monthly totals, budget cap. */
import { KNOWN_PRICES, type Price } from "./models";
import { isLocal, type ModelRef, refLabel } from "./registry";

export type Role = "planner" | "composer" | "explainer";

export interface UsageEntry {
  at: string;
  provider: string;
  model: string;
  role: Role;
  inputTokens: number;
  outputTokens: number;
  /** Estimated USD; null when the price is unknown. */
  cost: number | null;
}

export interface Totals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  /** Calls whose price was unknown, so `cost` undercounts. */
  unpriced: number;
}

export function costOf(price: Price | undefined, input: number, output: number): number | null {
  if (!price) return null;
  return (input * price.input + output * price.output) / 1e6;
}

/** Price for a model: user override or discovered list price, then built-in list prices, then free for local servers. */
export function priceFor(
  ref: ModelRef,
  prices: Record<string, Price | undefined>,
): Price | undefined {
  return (
    prices[refLabel(ref)] ??
    (ref.provider === "anthropic" ? KNOWN_PRICES[ref.model] : undefined) ??
    (isLocal(ref.provider) ? { input: 0, output: 0 } : undefined)
  );
}

const empty = (): Totals => ({ calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, unpriced: 0 });

function add(t: Totals, e: UsageEntry): void {
  t.calls++;
  t.inputTokens += e.inputTokens;
  t.outputTokens += e.outputTokens;
  if (e.cost === null) t.unpriced++;
  else t.cost += e.cost;
}

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthKey = (d: Date) => dayKey(d).slice(0, 7);

export function summarize(
  entries: readonly UsageEntry[],
  now = new Date(),
): { today: Totals; month: Totals; byModel: Record<string, Totals> } {
  const today = empty();
  const month = empty();
  const byModel: Record<string, Totals> = {};
  const dk = dayKey(now);
  const mk = monthKey(now);
  for (const e of entries) {
    const at = new Date(e.at);
    if (monthKey(at) !== mk) continue;
    add(month, e);
    if (dayKey(at) === dk) add(today, e);
    add((byModel[`${e.provider}/${e.model}`] ??= empty()), e);
  }
  return { today, month, byModel };
}

/** Keep the ledger bounded: this month and last month only. */
export function pruneLedger(entries: readonly UsageEntry[], now = new Date()): UsageEntry[] {
  const cutoff = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  return entries.filter((e) => new Date(e.at).getTime() >= cutoff);
}

/** True when a monthly cap is set and this month's estimated paid spend has reached it. */
export function overBudget(
  entries: readonly UsageEntry[],
  monthlyUsd: number | null | undefined,
  now = new Date(),
): boolean {
  if (!monthlyUsd || monthlyUsd <= 0) return false;
  return summarize(entries, now).month.cost >= monthlyUsd;
}

export function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}
