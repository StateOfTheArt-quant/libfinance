#!/usr/bin/env node
// src/functions.ts from ../contract/openapi.json (itself generated from contract.json by
// contract/openapi.py): one typed method per wire function. `--check` fails when the file is stale.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const spec = JSON.parse(readFileSync(join(here, "..", "..", "contract", "openapi.json"), "utf8"));
const out = join(here, "..", "src", "functions.ts");
const apiOut = join(here, "..", "src", "api.ts");

function tsType(s) {
  if (!s || Object.keys(s).filter((k) => !["description", "default", "format", "enum"].includes(k)).length === 0) return "unknown";
  if (s.anyOf) return [...new Set(s.anyOf.map(tsType))].join(" | ");
  switch (s.type) {
    case "string": return "string";
    case "integer": case "number": return "number";
    case "boolean": return "boolean";
    case "null": return "null";
    case "array": return `${wrap(tsType(s.items))}[]`;
    case "object": return "Record<string, unknown>";
    default: return "unknown";
  }
}
const wrap = (t) => (t.includes("|") ? `(${t})` : t);
const pascal = (n) => n.split(/[._]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
const doc = (text, indent) => {
  const lines = String(text).replace(/\*\//g, "* /").split("\n");
  return `${indent}/** ${lines.join(`\n${indent} * `)} */\n`;
};

let iface = "";
let methods = "";
let free = "";   // the same functions on the default client (api.ts)
for (const [path, item] of Object.entries(spec.paths)) {
  const op = item.post;
  if (!op || !path.startsWith("/v1/")) continue;
  const wire = path.slice(4);
  const method = wire.replace(/\./g, "_");
  const body = op.requestBody?.content?.["application/json"]?.schema ?? {};
  const props = body.properties ?? {};
  const required = new Set(body.required ?? []);
  const P = `${pascal(wire)}Params`;
  iface += doc(`Arguments of \`${wire}\`.`, "");
  iface += `export interface ${P} {\n`;
  for (const [name, s] of Object.entries(props)) {
    const isDay = s.format === "date" || s.anyOf?.some((x) => x.format === "date");
    const about = [s.description];
    if (s.default !== undefined) about.push(`Server default: ${JSON.stringify(s.default)}`);
    else if (isDay && !s.description) about.push("ISO day, e.g. \"2026-12-01\"");
    if (about.some(Boolean)) iface += doc(about.filter(Boolean).join("\n"), "  ");
    iface += `  ${name}${required.has(name) ? "" : "?"}: ${tsType(s)};\n`;
  }
  iface += "}\n\n";

  const returns = op["x-libfinance-returns"];
  const summary = [op.summary, op.description].filter(Boolean).join("\n\n");
  const arg = required.size ? `params: ${P}` : `params: ${P} = {}`;
  const head = doc(`${summary}\n\nPOST /v1/${wire}`, "  ");
  // the contract's presentation (rename, index, records), applied as the Python and C++ clients apply it
  const pres = op["x-libfinance-present"];
  const wrapCall = (T) => (pres ? `presented<${T}>(this.call("${wire}", params, options), ${JSON.stringify(pres)})`
                               : `this.call${T === "_" ? "" : `<${T}>`}("${wire}", params, options)`);
  if (pres?.records) {
    methods += head + `  ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<Table>> {\n`;
    methods += `    return ${wrapCall("Table")};\n  }\n\n`;
    free += doc(`${summary}\n\nPOST /v1/${wire}, on the default client.`, "") + `export function ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<Table>> {\n`;
    free += `  return get_client().${method}(params, options);\n}\n\n`;
  } else if (returns === "dataframe") {
    methods += head;
    const overloadArg = required.size ? `params: ${P}` : `params?: ${P}`;
    methods += `  ${method}(${overloadArg}, options?: CallOptions & { format?: "json" }): Promise<CallResult<Table>>;\n`;
    methods += `  ${method}(params: ${P}, options: CallOptions & { format: "arrow" | "arrow-zstd" }): Promise<CallResult<ArrayBuffer>>;\n`;
    methods += `  ${method}(params: ${P} = {} as ${P}, options: CallOptions = {}): Promise<CallResult<Table | ArrayBuffer>> {\n`;
    methods += `    return ${pres ? wrapCall("Table | ArrayBuffer") : wrapCall("_")};\n  }\n\n`;
    free += doc(`${summary}\n\nPOST /v1/${wire}, on the default client.`, "");
    free += `export function ${method}(${overloadArg}, options?: CallOptions & { format?: "json" }): Promise<CallResult<Table>>;\n`;
    free += `export function ${method}(params: ${P}, options: CallOptions & { format: "arrow" | "arrow-zstd" }): Promise<CallResult<ArrayBuffer>>;\n`;
    free += `export function ${method}(params?: ${P}, options?: CallOptions): Promise<CallResult<Table | ArrayBuffer>> {\n`;
    free += `  return get_client().${method}(params as ${P}, options as CallOptions & { format: "arrow" });\n}\n\n`;
  } else if (returns === "datetime_index") {
    methods += head + `  ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<string[]>> {\n`;
    methods += `    return this.call<string[]>("${wire}", params, options);\n  }\n\n`;
    free += doc(`${summary}\n\nPOST /v1/${wire}, on the default client.`, "") + `export function ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<string[]>> {\n`;
    free += `  return get_client().${method}(params, options);\n}\n\n`;
  } else if (wire === "issue_quote_ticket") {
    methods += head + `  ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<QuoteTicket>> {\n`;
    methods += `    return this.call<QuoteTicket>("${wire}", params, options);\n  }\n\n`;
    free += doc(`${summary}\n\nPOST /v1/${wire}, on the default client.`, "") + `export function ${method}(${arg}, options: CallOptions = {}): Promise<CallResult<QuoteTicket>> {\n`;
    free += `  return get_client().${method}(params, options);\n}\n\n`;
  } else {
    methods += head + `  ${method}<T = unknown>(${arg}, options: CallOptions = {}): Promise<CallResult<T>> {\n`;
    methods += `    return this.call<T>("${wire}", params, options);\n  }\n\n`;
    free += doc(`${summary}\n\nPOST /v1/${wire}, on the default client.`, "") + `export function ${method}<T = unknown>(${arg}, options: CallOptions = {}): Promise<CallResult<T>> {\n`;
    free += `  return get_client().${method}<T>(params, options);\n}\n\n`;
  }
}

const text = `// GENERATED by scripts/gen.mjs from contract/openapi.json (contract ${spec.info.version}). Do not edit.
import { HttpClient, type CallOptions, type CallResult, type Table } from "./http.js";
import { presented } from "./present.js";
import type { QuoteTicket } from "./quotes.js";

${iface}/** Every wire function as a typed method. Tables come back as {columns, rows} JSON, in the shape the Python
 *  and C++ clients give (the contract's present rules: renamed columns, index columns first, records as a
 *  table), or as the server's Arrow IPC bytes with \`{format: "arrow"}\`. */
export class LibfinanceClient extends HttpClient {
${methods.trimEnd()}
}
`;

const apiText = `// GENERATED by scripts/gen.mjs from contract/openapi.json (contract ${spec.info.version}). Do not edit.
// Every wire function as a plain function on the default client (default.ts), as in Python:
//   import { get_price } from "@stateoftheart-quant/libfinance";
//   const bars = await get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-05" });
import type { CallOptions, CallResult, Table } from "./http.js";
import type { QuoteTicket } from "./quotes.js";
import { get_client } from "./default.js";
import type * as P from "./functions.js";

${free.replace(/params(\??): (\w+Params)/g, "params$1: P.$2").replace(/as (\w+Params)/g, "as P.$1").trimEnd()}
`;

const outputs = [[out, text], [apiOut, apiText]];
if (process.argv.includes("--check")) {
  for (const [file, content] of outputs) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== content) {
      console.error(`${file} is stale: run npm run gen`);
      process.exit(1);
    }
  }
  console.log("functions.ts and api.ts up to date");
} else {
  for (const [file, content] of outputs) {
    writeFileSync(file, content);
    console.log(`wrote ${file}`);
  }
}
