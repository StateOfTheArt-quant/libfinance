// What one task's agent did: node summary.mjs <task> <stream-json log>
import { readFileSync } from "node:fs";

const [task, file] = process.argv.slice(2);
const events = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const uses = new Map(), results = new Map();
let answer = "(no answer)";
for (const e of events) {
  if (e.type === "result") answer = e.result ?? `(${e.subtype})`;
  for (const part of Array.isArray(e.message?.content) ? e.message.content : []) {
    if (part.type === "tool_use") uses.set(part.id, part);
    if (part.type === "tool_result") {
      const text = typeof part.content === "string" ? part.content : (part.content ?? []).map((c) => c.text ?? "").join("");
      results.set(part.tool_use_id, { text, error: Boolean(part.is_error) });
    }
  }
}
let errors = 0, largest = 0, calls = 0;
console.log(`\n===== ${task}`);
for (const [id, use] of uses) {
  const r = results.get(id) ?? { text: "", error: true };
  errors += r.error;
  const text = use.name === "Bash" ? use.input.command : `${use.name} ${JSON.stringify(use.input)}`;
  if (use.name === "Bash") { largest = Math.max(largest, r.text.length); calls += (text.match(/libfinance call/g) ?? []).length; }
  console.log(`${r.error ? "ERR" : "ok "} ${String(r.text.length).padStart(6)}  ${text}`);
  if (r.error) console.log(`            ${r.text.slice(0, 400)}`);
}
console.log(`errors ${errors}, libfinance call ${calls}, largest output ${largest} characters`);
console.log(`data_version ${[...new Set([...results.values()].flatMap((r) => r.text.match(/sha256:[0-9a-f]{8}/g) ?? []))].join(" ")}`);
console.log(`--- answer\n${answer}`);
