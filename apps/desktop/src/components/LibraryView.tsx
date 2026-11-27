import { BUILTIN_TOOLS, CATEGORY_LABEL, searchTools, type ToolCategory } from "@smartdock/commands";
import {
  addButton,
  addToolbar,
  type ButtonTarget,
  buttonLabel,
  exportPack,
  type Library,
  moveButton,
  type Pack,
  PackError,
  packLink,
  parseDeepLink,
  parsePack,
  type Recipe,
  removeRecipe,
  removeToolbar,
  resolveButton,
  STARTER_PACKS,
  serializePack,
  TOOL_PREFIX,
  toolbarFor,
  updateToolbar,
} from "@smartdock/recipes";
import { Button, cn, IconButton } from "@smartdock/ui";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  GripVertical,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { iconFor } from "../lib/icons";
import { shell } from "../lib/native";
import type { Prefs } from "../lib/storage";
import { RecipeEditor } from "./RecipeEditor";

type Tab = "toolbar" | "tools" | "recipes" | "packs";

const input =
  "h-7 min-w-0 rounded-control border border-border bg-surface px-2 text-ui text-fg select-text";

/**
 * §7.2: customise toolbars (several, auto-selected per workbook), add buttons from the Tool
 * Library, make recipes (AI prompt, built-in command, macro, key sequence, chain), import/export
 * packs.
 */
export function LibraryView({
  lib,
  onChange,
  workbook,
  prefs,
  onPrefs,
  onRun,
  onInstall,
}: {
  lib: Library;
  onChange: (update: (l: Library) => Library) => void;
  workbook: string | null;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
  onRun: (t: ButtonTarget) => void;
  onInstall: (pack: Pack, from: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("toolbar");
  const [editing, setEditing] = useState<Recipe | "new" | null>(null);
  const current = toolbarFor(lib, workbook);
  const active = lib.toolbars.find((t) => t.id === lib.active) ?? current;

  if (editing)
    return (
      <RecipeEditor
        lib={lib}
        recipe={editing === "new" ? null : editing}
        onSave={(update) => {
          onChange(update);
          setEditing(null);
        }}
        onCancel={() => setEditing(null)}
      />
    );

  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Toolbar library" className="flex gap-1">
        {(["toolbar", "tools", "recipes", "packs"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-control px-2.5 py-1 text-xs",
              tab === t ? "bg-accent-subtle text-accent" : "text-muted hover:bg-surface-2",
            )}
          >
            {t === "toolbar"
              ? "Toolbars"
              : t === "tools"
                ? "Tool Library"
                : t === "recipes"
                  ? "My recipes"
                  : "Packs"}
          </button>
        ))}
      </div>
      {tab === "toolbar" && (
        <ToolbarTab
          lib={lib}
          onChange={onChange}
          activeId={active.id}
          workbook={workbook}
          autoPicked={current.id !== lib.active ? current.name : null}
          prefs={prefs}
          onPrefs={onPrefs}
        />
      )}
      {tab === "tools" && (
        <ToolsTab lib={lib} toolbarId={active.id} onChange={onChange} onRun={onRun} />
      )}
      {tab === "recipes" && (
        <RecipesTab
          lib={lib}
          toolbarId={active.id}
          onChange={onChange}
          onRun={onRun}
          onEdit={setEditing}
        />
      )}
      {tab === "packs" && <PacksTab lib={lib} toolbarId={active.id} onInstall={onInstall} />}
    </div>
  );
}

function ToolbarTab({
  lib,
  onChange,
  activeId,
  workbook,
  autoPicked,
  prefs,
  onPrefs,
}: {
  lib: Library;
  onChange: (update: (l: Library) => Library) => void;
  activeId: string;
  workbook: string | null;
  autoPicked: string | null;
  prefs: Prefs;
  onPrefs: (p: Prefs) => void;
}) {
  const ids = { select: useId(), name: useId(), match: useId() };
  const tb = lib.toolbars.find((t) => t.id === activeId) ?? lib.toolbars[0];
  const [drag, setDrag] = useState<number | null>(null);
  if (!tb) return null;
  const targets = tb.buttons.map((b) => ({ ref: b, t: resolveButton(lib, b) }));
  const move = (from: number, to: number) => onChange((l) => moveButton(l, tb.id, from, to));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={ids.select} className="text-xs text-muted">
          Toolbar
        </label>
        <select
          id={ids.select}
          value={tb.id}
          onChange={(e) => onChange((l) => ({ ...l, active: e.target.value }))}
          className={input}
        >
          {lib.toolbars.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange((l) => addToolbar(l, `Toolbar ${l.toolbars.length + 1}`).lib)}
        >
          <Plus className="size-3.5" aria-hidden /> New
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={lib.toolbars.length <= 1}
          onClick={() => onChange((l) => removeToolbar(l, tb.id))}
        >
          <Trash2 className="size-3.5" aria-hidden /> Delete
        </Button>
      </div>
      {autoPicked && workbook && (
        <p className="text-[11px] text-info">
          {workbook} shows the “{autoPicked}” toolbar (its filename matches that toolbar's rule).
        </p>
      )}
      <div className="grid grid-cols-[7rem_1fr] items-center gap-2">
        <label htmlFor={ids.name} className="text-xs text-muted">
          Name
        </label>
        <input
          id={ids.name}
          key={`${tb.id}-name`}
          defaultValue={tb.name}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== tb.name)
              onChange((l) => updateToolbar(l, tb.id, (t) => ({ ...t, name })));
          }}
          className={input}
        />
        <label htmlFor={ids.match} className="text-xs text-muted">
          Use for workbooks
        </label>
        <input
          id={ids.match}
          key={`${tb.id}-match`}
          defaultValue={tb.match.join(", ")}
          placeholder="e.g. *budget*, *.csv"
          onBlur={(e) => {
            const match = e.target.value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            onChange((l) => updateToolbar(l, tb.id, (t) => ({ ...t, match })));
          }}
          className={input}
        />
      </div>

      <p className="text-xs text-muted">
        Buttons (drag to reorder; the first six show on the pill). Add more from the Tool Library or
        My recipes.
      </p>
      <ul className="space-y-1">
        {targets.map(({ ref, t }, i) => {
          const label = t ? buttonLabel(t) : { name: `Missing: ${ref}`, icon: "sparkles" };
          const Icon = iconFor(label.icon);
          return (
            <li
              key={ref}
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (drag !== null && drag !== i) move(drag, i);
                setDrag(null);
              }}
              className={cn(
                "flex items-center gap-2 rounded-control border border-border bg-surface-2 px-2 py-1",
                drag === i && "opacity-50",
                i === 5 && "mb-3",
              )}
            >
              <GripVertical className="size-3.5 cursor-grab text-muted" aria-hidden />
              <Icon className="size-4 text-muted" aria-hidden />
              <span className={cn("text-ui", t ? "text-fg" : "text-warning")}>{label.name}</span>
              <span className="ml-auto flex">
                <IconButton
                  label={`Move ${label.name} up`}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                >
                  <ChevronUp className="size-3.5" aria-hidden />
                </IconButton>
                <IconButton
                  label={`Move ${label.name} down`}
                  disabled={i === targets.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ChevronDown className="size-3.5" aria-hidden />
                </IconButton>
                <IconButton
                  label={`Remove ${label.name}`}
                  onClick={() =>
                    onChange((l) =>
                      updateToolbar(l, tb.id, (x) => ({
                        ...x,
                        buttons: x.buttons.filter((b) => b !== ref),
                      })),
                    )
                  }
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </IconButton>
              </span>
            </li>
          );
        })}
        {!targets.length && (
          <li className="py-3 text-center text-xs text-muted">No buttons yet.</li>
        )}
      </ul>
      <label className="flex items-center gap-2 text-xs text-fg">
        <input
          type="checkbox"
          checked={prefs.autoApplySafe}
          onChange={(e) => onPrefs({ ...prefs, autoApplySafe: e.target.checked })}
        />
        Run safe built-in tools at once (formatting, freeze, checks) without a preview
      </label>
    </div>
  );
}

function ToolsTab({
  lib,
  toolbarId,
  onChange,
  onRun,
}: {
  lib: Library;
  toolbarId: string;
  onChange: (update: (l: Library) => Library) => void;
  onRun: (t: ButtonTarget) => void;
}) {
  const [q, setQ] = useState("");
  const tb = lib.toolbars.find((t) => t.id === toolbarId);
  const shown = useMemo(() => (q.trim() ? searchTools(q, BUILTIN_TOOLS, 30) : BUILTIN_TOOLS), [q]);
  const groups = (Object.keys(CATEGORY_LABEL) as ToolCategory[])
    .map((c) => ({ c, tools: shown.filter((t) => t.category === c) }))
    .filter((g) => g.tools.length);
  return (
    <div className="space-y-3">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search tools (e.g. zeros, pivot, pdf)"
        aria-label="Search tools"
        className={cn(input, "w-full")}
      />
      {groups.map(({ c, tools }) => (
        <section key={c} aria-label={CATEGORY_LABEL[c]}>
          <h4 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">
            {CATEGORY_LABEL[c]}
          </h4>
          <ul className="space-y-1">
            {tools.map((tool) => {
              const Icon = iconFor(tool.icon);
              const ref = `${TOOL_PREFIX}${tool.id}`;
              const added = tb?.buttons.includes(ref);
              return (
                <li
                  key={tool.id}
                  className="flex items-start gap-2 rounded-control px-1 py-1 hover:bg-surface-2"
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-ui text-fg">{tool.name}</p>
                    <p className="text-[11px] text-muted">{tool.description}</p>
                    <p className="font-mono text-[11px] text-muted">/{tool.usage}</p>
                  </div>
                  <IconButton
                    label={`Run ${tool.name}`}
                    onClick={() => onRun({ kind: "tool", ref, tool })}
                  >
                    <Play className="size-3.5" aria-hidden />
                  </IconButton>
                  <IconButton
                    label={
                      added ? `${tool.name} is on the toolbar` : `Add ${tool.name} to the toolbar`
                    }
                    disabled={added}
                    onClick={() => onChange((l) => addButton(l, toolbarId, ref))}
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

const TYPE_LABEL: Record<Recipe["type"], string> = {
  ai: "AI prompt",
  builtin: "Built-in",
  macro: "Macro",
  keys: "Keys",
  chain: "Chain",
};

function RecipesTab({
  lib,
  toolbarId,
  onChange,
  onRun,
  onEdit,
}: {
  lib: Library;
  toolbarId: string;
  onChange: (update: (l: Library) => Library) => void;
  onRun: (t: ButtonTarget) => void;
  onEdit: (r: Recipe | "new") => void;
}) {
  const tb = lib.toolbars.find((t) => t.id === toolbarId);
  return (
    <div className="space-y-2">
      <Button size="sm" onClick={() => onEdit("new")}>
        <Plus className="size-3.5" aria-hidden /> New recipe
      </Button>
      {!lib.recipes.length && (
        <p className="py-4 text-center text-xs text-muted">
          Recipes are saved prompts, macros, key sequences and chains of steps, each runnable as a
          button, a /command or by voice.
        </p>
      )}
      <ul className="space-y-1">
        {lib.recipes.map((r) => {
          const Icon = iconFor(r.icon);
          const added = tb?.buttons.includes(r.id);
          return (
            <li
              key={r.id}
              className="flex items-start gap-2 rounded-control border border-border bg-surface-2 px-2 py-1.5"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-ui text-fg">
                  {r.name}{" "}
                  <span className="ml-1 rounded-full bg-surface px-1.5 text-[10px] text-muted">
                    {TYPE_LABEL[r.type]}
                  </span>
                </p>
                <p className="truncate font-mono text-[11px] text-muted">
                  /{r.id}
                  {r.aliases.length ? ` · ${r.aliases.join(", ")}` : ""}
                  {r.voiceAliases.length ? ` · say “${r.voiceAliases[0]}”` : ""}
                </p>
              </div>
              <IconButton
                label={`Run ${r.name}`}
                onClick={() => onRun({ kind: "recipe", ref: r.id, recipe: r })}
              >
                <Play className="size-3.5" aria-hidden />
              </IconButton>
              <IconButton
                label={added ? `${r.name} is on the toolbar` : `Add ${r.name} to the toolbar`}
                disabled={added}
                onClick={() => onChange((l) => addButton(l, toolbarId, r.id))}
              >
                <Plus className="size-3.5" aria-hidden />
              </IconButton>
              <IconButton label={`Edit ${r.name}`} onClick={() => onEdit(r)}>
                <Pencil className="size-3.5" aria-hidden />
              </IconButton>
              <IconButton
                label={`Delete ${r.name}`}
                onClick={() => onChange((l) => removeRecipe(l, r.id))}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </IconButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PacksTab({
  lib,
  toolbarId,
  onInstall,
}: {
  lib: Library;
  toolbarId: string;
  onInstall: (pack: Pack, from: string) => void;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const fileId = useId();
  const tb = lib.toolbars.find((t) => t.id === toolbarId);
  const pack = () => exportPack(lib, [toolbarId], { name: tb?.name ?? "Toolbar" });

  const doExport = async () => {
    try {
      const p = pack();
      const path = await shell.saveExport(`${p.name}.sdtoolbar`, serializePack(p));
      setSaved(path);
      setMsg(null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(packLink(pack()));
      setMsg("Install link copied. Anyone with Smart Dock can open it to install this toolbar.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      onInstall(parsePack(await file.text()), file.name);
    } catch (e) {
      setMsg(e instanceof PackError ? e.message : String(e));
    }
  };

  const importLink = () => {
    try {
      const r = parseDeepLink(link.trim());
      if (r && "pack" in r) onInstall(r.pack, "an install link");
      else if (r) setMsg("Links to a web address install when opened from the browser or gallery.");
      else setMsg("That isn't an smartdock://install link.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label="Starter packs" className="space-y-1">
        <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">
          Starter packs
        </h4>
        {STARTER_PACKS.map((p) => (
          <div
            key={p.name}
            className="flex items-center gap-2 rounded-control border border-border bg-surface-2 px-2 py-1.5"
          >
            <div className="min-w-0 flex-1">
              <p className="text-ui text-fg">{p.name}</p>
              <p className="text-[11px] text-muted">{p.description}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => onInstall(p, "Starter packs")}>
              Install
            </Button>
          </div>
        ))}
      </section>
      <section aria-label="Export" className="space-y-2">
        <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">
          Share “{tb?.name}”
        </h4>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => void doExport()}>
            <Upload className="size-3.5" aria-hidden /> Export .sdtoolbar
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void copyLink()}>
            <Copy className="size-3.5" aria-hidden /> Copy install link
          </Button>
        </div>
        {saved && (
          <p className="flex items-center gap-2 text-[11px] text-muted">
            <span className="truncate font-mono" title={saved}>
              {saved}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void shell.reveal(saved)}>
              <FolderOpen className="size-3.5" aria-hidden /> Show
            </Button>
          </p>
        )}
      </section>
      <section aria-label="Import" className="space-y-2">
        <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted">Import</h4>
        <label htmlFor={fileId} className="text-xs text-fg">
          A .sdtoolbar file:{" "}
          <input
            id={fileId}
            type="file"
            accept=".sdtoolbar,.json,application/json"
            onChange={(e) => void importFile(e.target.files?.[0])}
            className="text-xs"
          />
        </label>
        <div className="flex gap-2">
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="or paste an smartdock://install link"
            aria-label="Install link"
            className={cn(input, "flex-1")}
          />
          <Button size="sm" variant="secondary" onClick={importLink} disabled={!link.trim()}>
            Install
          </Button>
        </div>
      </section>
      {msg && <p className="text-xs text-info">{msg}</p>}
    </div>
  );
}
