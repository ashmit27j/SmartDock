import { PROVIDER_DEFS, SECTION_LABEL } from "@smartdock/agent";
import type { Metadata } from "next";
import { ModelPicker } from "@/components/ModelPicker";
import { PageHead, Section } from "@/components/Page";

export const metadata: Metadata = {
  title: "Models",
  description:
    "Run Smart Dock with a model on your PC (Ollama, LM Studio, llama.cpp), a free cloud tier, or your own API key.",
};

const host = (url: string) => new URL(url).host;

export default function Models() {
  const local = PROVIDER_DEFS.filter((p) => p.section === "local");
  const free = PROVIDER_DEFS.filter((p) => p.section === "free");
  const byok = PROVIDER_DEFS.filter((p) => p.section === "byok");
  return (
    <>
      <PageHead
        eyebrow="Models"
        title="You choose the brain."
        lead="Smart Dock works with a model on your own PC, a free cloud tier or a key you already pay for. Switch any time, without a restart, and set a fallback chain for rate limits."
      />

      <Section
        id="local"
        title={SECTION_LABEL.local}
        lead="Free, private and offline. Smart Dock finds these servers on their default ports automatically."
      >
        <ModelPicker />
        <div className="prose-ae mt-8">
          <h3>Ollama (recommended)</h3>
          <ol>
            <li>
              Install Ollama from <a href="https://ollama.com/download">ollama.com/download</a>.
            </li>
            <li>
              Open a terminal and run <code>ollama pull qwen3:8b</code> (or the model recommended
              above).
            </li>
            <li>
              In Smart Dock, open Settings → Models. Ollama shows as running; pick the model as the
              planner.
            </li>
          </ol>
          <h3>LM Studio</h3>
          <p>
            Download a model, then start the server from the Developer tab (port 1234). Smart Dock
            lists the loaded models.
          </p>
          <h3>llama.cpp and other servers</h3>
          <p>
            Run <code>llama-server</code> on port 8080, or point “Other local server” at any
            OpenAI-compatible URL on your machine.
          </p>
          <p>
            Small models do best with the built-in tools doing the heavy lifting: Smart Dock routes
            each request to a narrow set of operations and falls back to JSON-in-prompt planning for
            models whose tool calling is unreliable.
          </p>
          <p className="text-sm">
            Detected automatically:{" "}
            {local
              .filter((p) => p.probe)
              .map((p) => p.name)
              .join(", ")}
            .
          </p>
        </div>
      </Section>

      <Section
        id="free"
        title={SECTION_LABEL.free}
        lead="Get a key in a couple of minutes. Free tiers have rate limits and some may use your prompts for training — Smart Dock warns you in the provider list."
      >
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="bg-surface text-fg">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Provider
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Get a key
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Good to know
                </th>
              </tr>
            </thead>
            <tbody className="text-muted">
              {free.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <th scope="row" className="px-4 py-2.5 font-medium text-fg">
                    {p.name}
                  </th>
                  <td className="px-4 py-2.5">
                    {p.keyUrl ? (
                      <a
                        href={p.keyUrl}
                        className="text-fg underline underline-offset-2"
                        rel="noopener"
                      >
                        {host(p.keyUrl)}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-2.5">{p.hint ?? "Free tier with rate limits."}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-muted">
          Paste the key in Settings → Models → the provider. It's stored in Windows Credential
          Manager and only added to requests at send time, outside the app's web view.
        </p>
      </Section>

      <Section
        id="byok"
        title={SECTION_LABEL.byok}
        lead="Already paying for a model? Use it. The usage meter estimates cost per run and stops at a monthly budget you set."
      >
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {byok.map((p) => (
            <li key={p.id} className="rounded-card border border-border bg-surface px-4 py-3">
              <p className="text-sm font-medium text-fg">{p.name}</p>
              {p.defaults.planner && (
                <p className="mt-0.5 font-mono text-xs text-muted">planner: {p.defaults.planner}</p>
              )}
              {p.hint && <p className="mt-1 text-xs text-muted">{p.hint}</p>}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="roles" title="Roles and fallback">
        <div className="prose-ae">
          <ul>
            <li>
              <strong>Planner</strong> turns your request into a plan. Use your strongest model.
            </li>
            <li>
              <strong>Fast model</strong> (optional) classifies requests and explains formulas.
            </li>
            <li>
              <strong>Fallback chain</strong>: on a rate limit or outage, the next model is tried —
              for example Local → Gemini free → OpenRouter free.
            </li>
          </ul>
        </div>
      </Section>
    </>
  );
}
