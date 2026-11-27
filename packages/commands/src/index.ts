import { type Plan, type Snapshot, validatePlan } from "@autoexcel/agent";
import { CommandError } from "./target";
import type { BuiltinTool, ToolArgs } from "./tools";

export { normalise, type ParsedCommand, parseArgs, parseCommand, searchTools } from "./parse";
export {
  besideData,
  CommandError,
  columnData,
  columnTarget,
  dataBox,
  headerRowRef,
  matchColumn,
  parseBox,
  selectionOrData,
} from "./target";
export {
  type ArgSlots,
  BUILTIN_TOOLS,
  type BuiltinTool,
  CATEGORY_LABEL,
  type PlanDraft,
  TOOL_BY_ID,
  type ToolAction,
  type ToolArgs,
  type ToolCategory,
} from "./tools";

/** Build and validate the deterministic plan of a built-in tool (throws CommandError). */
export function buildToolPlan(tool: BuiltinTool, args: ToolArgs, snap: Snapshot): Plan {
  if (tool.action.kind !== "plan") throw new CommandError(`${tool.name} needs the AI.`);
  const draft = tool.action.build(snap, args);
  return validatePlan(draft);
}

/** The prompt an AI tool sends to the planner (throws CommandError when words are missing). */
export function toolPrompt(tool: BuiltinTool, args: ToolArgs, snap: Snapshot): string {
  if (tool.action.kind !== "ai") throw new CommandError(`${tool.name} doesn't use the AI.`);
  return tool.action.prompt(snap, args);
}

export const emptyArgs = (raw = ""): ToolArgs => ({ columns: [], raw });
