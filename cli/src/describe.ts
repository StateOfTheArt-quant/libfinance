import { findFunction } from "./call.js";
import { stringify } from "./json.js";
import { FUNCTIONS } from "./metadata.js";
import { print } from "./output.js";

export function list(): Promise<void> {
  return print(stringify(Object.entries(FUNCTIONS).map(([name, f]) => ({ name, summary: f.summary, group: f.group }))));
}

export function describe(name: string): Promise<void> {
  const f = findFunction(name);
  const args = Object.keys(f.example).length ? ` '${JSON.stringify(f.example)}'` : "";
  return print(stringify({
    name, summary: f.summary, params: f.params, returns: f.returns, ...(f.columns ? { columns: f.columns } : {}),
    out_formats: [...(f.returns.kind === "value" ? [] : ["csv"]), ...(f.arrow ? ["arrow"] : [])],
    example: `libfinance call ${name}${args}`,
  }));
}
