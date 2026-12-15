#!/usr/bin/env node
// The TypeScript side of run.py: the built client (ts/dist) answering over HTTP, as a TypeScript user gets it.
//
//   node ts_call.mjs <baseUrl> --list      the function names the client has, one per line
//   node ts_call.mjs <baseUrl>             one JSON request per stdin line, {"name": ..., "args": {...}};
//                                          one JSON answer per stdout line:
//                                          {"ok": data, "notices": [...]} or {"error": [kind, message], "notices": [...]}
//
// A self-signed server: NODE_EXTRA_CA_CERTS=<ca.pem>.
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { LibfinanceClient, LibfinanceError } = await import(pathToFileURL(join(here, "..", "..", "ts", "dist", "index.js")).href);

const [baseUrl, mode] = process.argv.slice(2);
if (!baseUrl) {
  console.error("usage: ts_call.mjs <baseUrl> [--list]");
  process.exit(2);
}
const client = new LibfinanceClient({ baseUrl, timeoutMs: 120_000 });

if (mode === "--list") {
  const names = Object.getOwnPropertyNames(LibfinanceClient.prototype).filter((n) => n !== "constructor");
  process.stdout.write(names.join("\n") + "\n");
  process.exit(0);
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { name, args } = JSON.parse(line);
  let answer;
  try {
    if (typeof client[name] !== "function") throw new Error(`no function ${name}`);
    const r = await client[name](args);
    answer = { ok: r.data, notices: r.notices };
  } catch (e) {
    if (e instanceof LibfinanceError) {
      const message = e.body && typeof e.body === "object" && typeof e.body.message === "string" ? e.body.message : e.message;
      answer = { error: [e.kind ?? `HTTP${e.status}`, message], notices: [] };
    } else {
      answer = { error: [e?.name ?? "Error", String(e?.message ?? e)], notices: [] };
    }
  }
  process.stdout.write(JSON.stringify(answer) + "\n");
}
