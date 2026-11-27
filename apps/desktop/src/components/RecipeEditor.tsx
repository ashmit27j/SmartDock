import { BUILTIN_TOOLS } from "@autoexcel/commands";
import {
  addButton,
  buttonLabel,
  formatChord,
  type Library,
  parseKeySequence,
  type Recipe,
  type RecipeType,
  resolveButton,
  TOOL_PREFIX,
  templateVars,
  uniqueId,
  upsertRecipe,
} from "@autoexcel/recipes";
import { Button, cn, IconButton } from "@autoexcel/ui";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { iconFor, PICKER_ICONS } from "../lib/icons";

const input =
  "h-7 min-w-0 rounded-control border border-border bg-surface px-2 text-ui text-fg select-text";

const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/** Create or edit any of the five button types (§7.2). */
export function RecipeEditor({
  lib,
  recipe,
  onSave,
  onCancel,
}: {
  lib: Library;
  recipe: Recipe | null;
  onSave: (update: (l: Library) => Library) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [type, setType] = useState<RecipeType>(recipe?.type ?? "ai");
  const [name, setName] = useState(recipe?.name ?? "");
  const [icon, setIcon] = useState(recipe?.icon ?? "sparkles");
  const [aliases, setAliases] = useState(recipe?.aliases.join(", ") ?? "");
  const [voice, setVoice] = useState(recipe?.voiceAliases.join(", ") ?? "");
  const [prompt, setPrompt] = useState(recipe?.type === "ai" ? recipe.body.prompt : "");
  const [tool, setTool] = useState(recipe?.type === "builtin" ? recipe.body.tool : "dedupe");
  const [args, setArgs] = useState(recipe?.type === "builtin" ? recipe.body.args : "");
  const [keys, setKeys] = useState(recipe?.type === "keys" ? recipe.body.keys : "");
  const [macroMode, setMacroMode] = useState<"macro" | "code">(
    recipe?.type === "macro" && recipe.body.code ? "code" : "macro",
  );
  const [macro, setMacro] = useState(recipe?.type === "macro" ? (recipe.body.macro ?? "") : "");
  const [code, setCode] = useState(recipe?.type === "macro" ? (recipe.body.code ?? "") : "");
  const [steps, setSteps] = useState<string[]>(recipe?.type === "chain" ? recipe.body.steps : []);
  const [stopOnError, setStopOnError] = useState(
    recipe?.type === "chain" ? recipe.body.stopOnError : true,
  );
  const [toToolbar, setToToolbar] = useState(!recipe);
  const [error, setError] = useState<string | null>(null);

  const keysPreview = useMemo(() => {
    if (!keys.trim()) return null;
    try {
      return { ok: true, text: parseKeySequence(keys).map(formatChord).join(" → ") };
    } catch (e) {
      return { ok: false, text: (e as Error).message };
    }
  }, [keys]);

  const choices = [
    ...BUILTIN_TOOLS.filter(
      (t) => t.action.kind === "plan" || t.action.kind === "ai" || t.action.kind === "checkpoint",
    ).map((t) => ({ ref: `${TOOL_PREFIX}${t.id}`, label: `Tool: ${t.name}` })),
    ...lib.recipes
      .filter((r) => r.id !== recipe?.id)
      .map((r) => ({ ref: r.id, label: `Recipe: ${r.name}` })),
  ];
  const [pick, setPick] = useState(choices[0]?.ref ?? "");

  const save = () => {
    try {
      const rid =
        recipe?.id ??
        uniqueId(
          name || "recipe",
          lib.recipes.map((r) => r.id),
        );
      const body =
        type === "ai"
          ? { prompt }
          : type === "builtin"
            ? { tool, args }
            : type === "keys"
              ? (parseKeySequence(keys), { keys })
              : type === "macro"
                ? macroMode === "code"
                  ? { code }
                  : { macro }
                : { steps, stopOnError };
      const vars =
        type === "ai" ? templateVars(prompt) : type === "builtin" ? templateVars(args) : [];
      const prev = recipe?.params ?? [];
      const params = vars.map(
        (n) =>
          prev.find((p) => p.name === n) ?? {
            name: n,
            source: n === "selection" ? "selection" : "ask",
          },
      );
      const candidate = {
        id: rid,
        name: name.trim(),
        icon,
        aliases: list(aliases),
        voiceAliases: list(voice),
        params,
        type,
        body,
        version: 1,
      };
      // Validate before closing the editor (upsertRecipe throws on bad input or chain cycles).
      upsertRecipe(lib, candidate);
      onSave((l) => {
        const next = upsertRecipe(l, candidate).lib;
        return toToolbar ? addButton(next, next.active, rid) : next;
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg.startsWith("[") ? "Fill in the name and the recipe body." : msg);
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-medium text-fg">
        {recipe ? `Edit “${recipe.name}”` : "New recipe"}
      </h3>
      <div className="grid grid-cols-[7rem_1fr] items-center gap-2">
        <label htmlFor={`${id}-name`} className="text-xs text-muted">
          Name
        </label>
        <input
          id={`${id}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={input}
        />
        <label htmlFor={`${id}-type`} className="text-xs text-muted">
          Type
        </label>
        <select
          id={`${id}-type`}
          value={type}
          onChange={(e) => setType(e.target.value as RecipeType)}
          className={input}
        >
          <option value="ai">AI prompt (with {"{variables}"})</option>
          <option value="builtin">Built-in tool with arguments</option>
          <option value="chain">Chain of steps</option>
          <option value="macro">Macro (VBA)</option>
          <option value="keys">Key sequence</option>
        </select>
        <span className="text-xs text-muted">Icon</span>
        <div className="flex flex-wrap gap-0.5" role="radiogroup" aria-label="Icon">
          {PICKER_ICONS.map((n) => {
            const Icon = iconFor(n);
            return (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={icon === n}
                aria-label={n}
                onClick={() => setIcon(n)}
                className={cn(
                  "inline-flex size-7 items-center justify-center rounded-control",
                  icon === n ? "bg-accent-subtle text-accent" : "text-muted hover:bg-surface-2",
                )}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            );
          })}
        </div>
        <label htmlFor={`${id}-aliases`} className="text-xs text-muted">
          Commands
        </label>
        <input
          id={`${id}-aliases`}
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
          placeholder="typed names, comma-separated (also /id)"
          className={input}
        />
        <label htmlFor={`${id}-voice`} className="text-xs text-muted">
          Voice phrases
        </label>
        <input
          id={`${id}-voice`}
          value={voice}
          onChange={(e) => setVoice(e.target.value)}
          placeholder="what you'll say, comma-separated"
          className={input}
        />
      </div>

      {type === "ai" && (
        <div>
          <label htmlFor={`${id}-prompt`} className="text-xs text-muted">
            Prompt — {"{column}"}, {"{threshold}"}… are asked when it runs; {"{selection}"} is the
            current selection
          </label>
          <textarea
            id={`${id}-prompt`}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Highlight values in {column} above {threshold}"
            className="mt-1 w-full resize-none rounded-control border border-border bg-surface p-2 text-ui text-fg select-text"
          />
        </div>
      )}
      {type === "builtin" && (
        <div className="grid grid-cols-[7rem_1fr] items-center gap-2">
          <label htmlFor={`${id}-tool`} className="text-xs text-muted">
            Tool
          </label>
          <select
            id={`${id}-tool`}
            value={tool}
            onChange={(e) => setTool(e.target.value)}
            className={input}
          >
            {BUILTIN_TOOLS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <label htmlFor={`${id}-args`} className="text-xs text-muted">
            Arguments
          </label>
          <input
            id={`${id}-args`}
            value={args}
            onChange={(e) => setArgs(e.target.value)}
            placeholder={BUILTIN_TOOLS.find((t) => t.id === tool)?.usage}
            className={input}
          />
        </div>
      )}
      {type === "keys" && (
        <div>
          <label htmlFor={`${id}-keys`} className="text-xs text-muted">
            Keys — commas between steps, + inside a chord (Alt,H,O,I · Ctrl+Shift+L)
          </label>
          <input
            id={`${id}-keys`}
            value={keys}
            onChange={(e) => setKeys(e.target.value)}
            className={cn(input, "mt-1 w-full font-mono")}
          />
          {keysPreview && (
            <p
              className={cn(
                "mt-1 font-mono text-[11px]",
                keysPreview.ok ? "text-muted" : "text-warning",
              )}
            >
              {keysPreview.text}
            </p>
          )}
        </div>
      )}
      {type === "macro" && (
        <div className="space-y-2">
          <div className="flex gap-3 text-xs text-fg">
            <label className="flex items-center gap-1">
              <input
                type="radio"
                checked={macroMode === "macro"}
                onChange={() => setMacroMode("macro")}
              />{" "}
              A macro in a workbook
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                checked={macroMode === "code"}
                onChange={() => setMacroMode("code")}
              />{" "}
              Store the code
            </label>
          </div>
          {macroMode === "macro" ? (
            <input
              value={macro}
              onChange={(e) => setMacro(e.target.value)}
              placeholder="PERSONAL.XLSB!Module1.MyMacro"
              aria-label="Macro name"
              className={cn(input, "w-full font-mono")}
            />
          ) : (
            <textarea
              rows={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-label="VBA code"
              placeholder={"Sub MyMacro()\n  ...\nEnd Sub"}
              className="w-full rounded-control border border-border bg-surface p-2 font-mono text-[11px] text-fg select-text"
            />
          )}
          <p className="text-[11px] text-muted">
            The code is shown for review every time before it runs.
          </p>
        </div>
      )}
      {type === "chain" && (
        <div className="space-y-2">
          <ol className="space-y-1">
            {steps.map((ref, i) => {
              const t = resolveButton(lib, ref);
              const label = t ? buttonLabel(t).name : `Missing: ${ref}`;
              return (
                <li
                  key={`${ref}-${i}`}
                  className="flex items-center gap-2 rounded-control border border-border bg-surface-2 px-2 py-1"
                >
                  <span className="w-4 text-[11px] text-muted">{i + 1}</span>
                  <span className="text-ui text-fg">{label}</span>
                  <span className="ml-auto flex">
                    <IconButton
                      label={`Move ${label} up`}
                      disabled={i === 0}
                      onClick={() => setSteps((s) => swap(s, i, i - 1))}
                    >
                      <ChevronUp className="size-3.5" aria-hidden />
                    </IconButton>
                    <IconButton
                      label={`Move ${label} down`}
                      disabled={i === steps.length - 1}
                      onClick={() => setSteps((s) => swap(s, i, i + 1))}
                    >
                      <ChevronDown className="size-3.5" aria-hidden />
                    </IconButton>
                    <IconButton
                      label={`Remove ${label}`}
                      onClick={() => setSteps((s) => s.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </IconButton>
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="flex gap-2">
            <select
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              aria-label="Step to add"
              className={cn(input, "flex-1")}
            >
              {choices.map((c) => (
                <option key={c.ref} value={c.ref}>
                  {c.label}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => pick && setSteps((s) => [...s, pick])}
            >
              Add step
            </Button>
          </div>
          <label className="flex items-center gap-2 text-xs text-fg">
            <input
              type="checkbox"
              checked={stopOnError}
              onChange={(e) => setStopOnError(e.target.checked)}
            />
            Stop at the first step that fails
          </label>
          <p className="text-[11px] text-muted">
            All steps run as one action: a single Undo reverts the chain.
          </p>
        </div>
      )}

      {!recipe && (
        <label className="flex items-center gap-2 text-xs text-fg">
          <input
            type="checkbox"
            checked={toToolbar}
            onChange={(e) => setToToolbar(e.target.checked)}
          />
          Add to the current toolbar
        </label>
      )}
      {error && <p className="text-xs text-warning">{error}</p>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={!name.trim()}>
          Save
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function swap<T>(a: T[], i: number, j: number): T[] {
  if (j < 0 || j >= a.length) return a;
  const b = [...a];
  [b[i], b[j]] = [b[j] as T, b[i] as T];
  return b;
}
