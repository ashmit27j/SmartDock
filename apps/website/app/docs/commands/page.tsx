import {
  BUILTIN_TOOLS,
  type BuiltinTool,
  CATEGORY_LABEL,
  type ToolCategory,
} from "@smartdock/commands";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Commands",
  description: "Every built-in Smart Dock tool, its one-word command and what it does.",
};

const KIND: Record<BuiltinTool["action"]["kind"], string> = {
  plan: "Instant",
  ai: "Uses AI",
  explain: "Uses AI",
  checkpoint: "Instant",
  macroWriter: "Uses AI",
  runMacro: "Asks first",
  scheduleRefresh: "Instant",
  record: "Instant",
};

/** Generated from packages/commands at build time, so the docs can't drift from the app. */
export default function Commands() {
  const groups = Object.keys(CATEGORY_LABEL) as ToolCategory[];
  return (
    <div className="prose-ae max-w-none">
      <h1>Commands</h1>
      <p>
        Type a command in the pill (or say it while holding the talk key). Words after the command
        name columns by their header — <code>dedupe by email</code>, <code>sort by date desc</code>,{" "}
        <code>top 10 amount</code>. Without a column, the command uses the selection or the data
        around it. Anything that isn't a command goes to the AI as a request.
      </p>
      <p>
        <strong>Instant</strong> tools run without a model and are free. Tools that only format or
        add things apply at once; anything that changes or removes data shows a preview first.
      </p>
      <nav aria-label="Categories">
        <p>
          {groups.map((g, i) => (
            <span key={g}>
              {i > 0 && " · "}
              <a href={`#${g}`}>{CATEGORY_LABEL[g]}</a>
            </span>
          ))}
        </p>
      </nav>
      {groups.map((g) => {
        const tools = BUILTIN_TOOLS.filter((t) => t.category === g);
        return (
          <section key={g} aria-labelledby={g}>
            <h2 id={g}>{CATEGORY_LABEL[g]}</h2>
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Tool</th>
                    <th scope="col">Command</th>
                    <th scope="col">What it does</th>
                    <th scope="col">Runs</th>
                  </tr>
                </thead>
                <tbody>
                  {tools.map((t) => (
                    <tr key={t.id} id={t.id}>
                      <th scope="row">{t.name}</th>
                      <td>
                        <code>{t.usage}</code>
                        {t.aliases.length > 1 && (
                          <span className="mt-1 block text-xs">
                            also: {t.aliases.slice(1, 5).join(", ")}
                          </span>
                        )}
                      </td>
                      <td>{t.description}</td>
                      <td>{KIND[t.action.kind]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
