import { z } from "zod";
import { OP_BY_NAME, type Risk } from "./ops";

export const PlanStepSchema = z.object({
  op: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
  why: z.string().default(""),
});

export const PlanSchema = z.object({
  summary: z.string().default(""),
  question: z.string().nullish(),
  steps: z.array(PlanStepSchema).max(25).default([]),
});

export type RawPlan = z.infer<typeof PlanSchema>;

export interface PlanStep {
  op: string;
  args: Record<string, unknown>;
  why: string;
  risk: Risk;
  label: string;
}

export interface Plan {
  summary: string;
  /** Set when the request is ambiguous: ask the user instead of acting. */
  question?: string;
  steps: PlanStep[];
}

export class PlanError extends Error {
  constructor(
    message: string,
    readonly raw?: string,
  ) {
    super(message);
    this.name = "PlanError";
  }
}

/** Pull the JSON object out of a model reply: strips <think> blocks, code fences and chatter. */
export function extractJson(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) t = fence[1].trim();
  const start = t.indexOf("{");
  if (start < 0) throw new PlanError("The model did not return a JSON plan.", text);
  // Walk to the matching closing brace (handles trailing prose after the object).
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(t.slice(start, i + 1));
      } catch (e) {
        throw new PlanError(`The plan is not valid JSON: ${(e as Error).message}`, text);
      }
    }
  }
  throw new PlanError("The JSON plan was cut off.", text);
}

/** Validate a model reply into a Plan. Throws PlanError with a message the model can act on. */
export function parsePlan(text: string): Plan {
  return validatePlan(extractJson(text), text);
}

/** Validate a raw plan object (from JSON text or from native tool calls) against the op catalogue. */
export function validatePlan(raw: unknown, text = JSON.stringify(raw)): Plan {
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success)
    throw new PlanError(`Plan shape is wrong: ${z.prettifyError(parsed.error)}`, text);

  const problems: string[] = [];
  const steps: PlanStep[] = parsed.data.steps.map((s, i) => {
    const spec = OP_BY_NAME.get(s.op);
    if (!spec) {
      problems.push(`step ${i + 1}: unknown op "${s.op}"`);
      return { ...s, risk: "modifies", label: s.op };
    }
    const args = spec.args.safeParse(s.args);
    if (!args.success) {
      problems.push(`step ${i + 1} (${s.op}): ${z.prettifyError(args.error).replace(/\n/g, "; ")}`);
      return { ...s, risk: spec.risk, label: s.op };
    }
    return {
      op: s.op,
      args: args.data as Record<string, unknown>,
      why: s.why,
      risk: spec.risk,
      label: spec.label(args.data),
    };
  });
  if (problems.length) throw new PlanError(`Invalid steps — ${problems.join(" | ")}`, text);

  const question = parsed.data.question?.trim();
  if (!steps.length && !question)
    throw new PlanError("The plan has no steps and no question.", text);
  return { summary: parsed.data.summary, question: question || undefined, steps };
}

export function planRisk(plan: Plan): Risk {
  if (plan.steps.some((s) => s.risk === "destructive")) return "destructive";
  if (plan.steps.some((s) => s.risk === "modifies")) return "modifies";
  return "safe";
}
