// Scripted OpenAI-compatible model server for end-to-end tests without a real model.
//   node evals/mock-llm.mjs [port=18080]
// Point the app at http://localhost:18080/v1 (provider "OpenAI-compatible URL", model "scripted").
// Replies are chosen by matching the user request; unknown requests get a clarifying question.
import http from "node:http";

const port = Number(process.argv[2] ?? 18080);

/** request regex → plan builder (sheet name comes from the workbook context in the prompt). */
const SCRIPTS = [
  {
    match: /make row 1 bold, freeze it and convert (\w+\d+:\w+\d+) to a table/i,
    plan: (sheet, m) => ({
      summary: `Bold the header row, freeze it, and turn ${m[1]} into a table.`,
      question: null,
      steps: [
        {
          op: "format.font",
          args: { range: `${sheet}!1:1`, bold: true },
          why: "Make the header row stand out",
        },
        {
          op: "view.freezePanes",
          args: { sheet, mode: "topRow" },
          why: "Keep headers visible while scrolling",
        },
        {
          op: "table.create",
          args: { range: `${sheet}!${m[1]}` },
          why: "Structured, filterable table",
        },
      ],
    }),
  },
];

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const send = (code, obj) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (req.method === "GET" && req.url?.endsWith("/models"))
        return send(200, { object: "list", data: [{ id: "scripted", object: "model" }] });
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions"))
        return send(404, { error: { message: "not found" } });

      const { messages = [] } = JSON.parse(body || "{}");
      const user = messages
        .filter((m) => m.role === "user")
        .map((m) =>
          typeof m.content === "string" ? m.content : m.content.map((p) => p.text ?? "").join(""),
        )
        .join("\n");
      const request = (user.match(/User request: ([^\n]*)/) ?? [])[1] ?? "";
      const sheet = (user.match(/Active sheet: ([^\n]*)/) ?? [])[1] ?? "Sheet1";
      const script = SCRIPTS.map((s) => ({ s, m: request.match(s.match) })).find((x) => x.m);
      const plan = script
        ? script.s.plan(sheet.includes(" ") ? `'${sheet}'` : sheet, script.m)
        : { summary: "", question: `I can't do "${request}" yet. Can you rephrase?`, steps: [] };
      console.log(`[mock-llm] ${request} → ${script ? `${plan.steps.length} steps` : "question"}`);
      send(200, {
        id: `cmpl-${Date.now()}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: "scripted",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: JSON.stringify(plan) },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: Math.ceil(user.length / 4),
          completion_tokens: 60,
          total_tokens: Math.ceil(user.length / 4) + 60,
        },
      });
    });
  })
  .listen(port, "127.0.0.1", () =>
    console.log(`[mock-llm] listening on http://localhost:${port}/v1`),
  );
