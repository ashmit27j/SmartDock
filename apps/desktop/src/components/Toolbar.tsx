import { normalise, searchTools } from "@autoexcel/commands";
import {
  type ButtonTarget,
  buttonLabel,
  type Library,
  resolveButton,
  type Toolbar as ToolbarT,
} from "@autoexcel/recipes";
import { cn, IconButton } from "@autoexcel/ui";
import { iconFor } from "../lib/icons";

/** The pill's toolbar slots (§7.1: 4–8 slots): the toolbar picked for this workbook. */
export function Toolbar({
  lib,
  toolbar,
  disabled,
  onRun,
  max = 6,
}: {
  lib: Library;
  toolbar: ToolbarT;
  disabled: boolean;
  onRun: (t: ButtonTarget) => void;
  max?: number;
}) {
  const targets = toolbar.buttons
    .map((b) => resolveButton(lib, b))
    .filter((t): t is ButtonTarget => t !== null)
    .slice(0, max);
  return (
    <div role="toolbar" aria-label={`${toolbar.name} toolbar`} className="flex items-center">
      {targets.map((t) => {
        const { name, icon } = buttonLabel(t);
        const Icon = iconFor(icon);
        return (
          <IconButton key={t.ref} label={name} disabled={disabled} onClick={() => onRun(t)}>
            <Icon className="size-4" aria-hidden />
          </IconButton>
        );
      })}
    </div>
  );
}

export interface CommandItem {
  target: ButtonTarget;
  /** What to put in the box when chosen ("/dedupe "). */
  insert: string;
  usage: string;
}

/** Fuzzy matches for the "/" command palette: recipes first, then Tool Library tools. */
export function commandMatches(lib: Library, query: string, limit = 7): CommandItem[] {
  const q = normalise(query.replace(/^\//, ""));
  const recipes = lib.recipes
    .filter((r) => {
      const hay = normalise([r.id, r.name, ...r.aliases].join(" "));
      return !q || hay.includes(q.split(" ")[0] ?? "");
    })
    .slice(0, 3)
    .map((r) => ({
      target: { kind: "recipe" as const, ref: r.id, recipe: r },
      insert: `/${r.id} `,
      usage: `/${r.id}${r.params.length ? ` ${r.params.map((p) => `<${p.name}>`).join(" ")}` : ""}`,
    }));
  const tools = searchTools(q, undefined, limit).map((tool) => ({
    target: { kind: "tool" as const, ref: `tool:${tool.id}`, tool },
    insert: `/${tool.aliases[0]} `,
    usage: `/${tool.usage}`,
  }));
  return [...recipes, ...tools].slice(0, limit);
}

export function CommandList({
  items,
  active,
  onChoose,
}: {
  items: CommandItem[];
  active: number;
  onChoose: (item: CommandItem) => void;
}) {
  if (!items.length)
    return (
      <p className="py-6 text-center text-ui text-muted">
        No matching command. Press Enter to ask the AI.
      </p>
    );
  return (
    <ul role="listbox" aria-label="Commands" className="space-y-1">
      {items.map((item, i) => {
        const { name, icon } = buttonLabel(item.target);
        const Icon = iconFor(icon);
        return (
          <li key={item.target.ref} role="option" aria-selected={i === active}>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChoose(item)}
              className={cn(
                "flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left",
                i === active ? "bg-accent-subtle" : "hover:bg-surface-2",
              )}
            >
              <Icon className="size-4 shrink-0 text-muted" aria-hidden />
              <span className="text-ui text-fg">{name}</span>
              <span className="ml-auto truncate font-mono text-[11px] text-muted">
                {item.usage}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
