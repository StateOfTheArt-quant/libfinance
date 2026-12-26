// The stdout contract: one compact JSON value. Small results in full; a large one is saved to a file and
// answered with a preview that has neither `rows` nor `items`, so nothing can take it for the data.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveResult } from "./files.js";
import { stringify } from "./json.js";
import { isTable, type Table } from "./transport.js";
import type { Head, Warning } from "./types.js";

/** Characters of output beyond which a result is saved instead. Figures are dense: about 1.7 characters a token. */
export const MAX_CHARS = 10_000;
const PREVIEW_ROWS = 5;
const PARAM_ITEMS = 10;

/** Write one line and wait until it is out: a pipe takes a large answer in pieces. */
export function print(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(text.endsWith("\n") ? text : text + "\n", (e) => (e ? reject(e) : resolve()));
  });
}

/** The parameters as echoed: a long list as its count and first items. */
export function shortParams(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) =>
    [k, Array.isArray(v) && v.length > PARAM_ITEMS ? { count: v.length, first: v.slice(0, 3) } : v]));
}

/** The largest of `candidates` (largest first) whose JSON fits; the last one if none does. */
function firstFitting(candidates: Iterable<object>): object {
  let last: object = {};
  for (const c of candidates) {
    last = c;
    if (stringify(c).length <= MAX_CHARS) break;
  }
  return last;
}

function ends<T>(items: T[], n: number): { head: T[]; tail: T[] } {
  return { head: items.slice(0, n), tail: items.slice(Math.max(n, items.length - n)) };
}

/** `before` + the table's size, columns, first and last rows + `after`, within MAX_CHARS. */
export function tablePreview(before: object, table: Table, after: object = {}): object {
  const cut = (n: number, width: number) => {
    const all = table.columns.length;
    const { head, tail } = ends(table.rows, n);
    const narrow = (rows: unknown[][]) => (width < all ? rows.map((r) => r.slice(0, width)) : rows);
    return { ...before, total_rows: table.rows.length, ...(width < all ? { total_columns: all } : {}),
             columns: table.columns.slice(0, width), head: narrow(head), tail: narrow(tail), ...after };
  };
  function* smaller() {
    const all = table.columns.length;
    for (let n = PREVIEW_ROWS; n >= 1; n--) yield cut(n, all);
    let low = 0, high = all - 1;           // the most columns that fit with one row at each end
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (stringify(cut(1, mid)).length <= MAX_CHARS) low = mid; else high = mid - 1;
    }
    if (low > 0) yield cut(1, low);
    yield cut(0, Math.min(all, 10));
  }
  return firstFitting(smaller());
}

export function listPreview(before: object, items: unknown[], after: object = {}): object {
  function* smaller() {
    for (let n = PREVIEW_ROWS; n >= 0; n--) yield { ...before, total_items: items.length, ...ends(items, n), ...after };
  }
  return firstFitting(smaller());
}

export function valuePreview(before: object, value: unknown, after: object = {}): object {
  const keys = value && typeof value === "object" ? Object.keys(value) : [];
  function* smaller() {
    yield { ...before, top_level_keys: keys, ...after };
    for (const n of [50, 10, 0]) {
      yield { ...before, total_keys: keys.length, top_level_keys: keys.slice(0, n), ...after };
    }
  }
  return firstFitting(smaller());
}

/** The answer to `call`, as text. */
export async function render(head: Head, data: unknown, params: Record<string, unknown>, full: boolean): Promise<string> {
  const whole = (warnings: Warning[]) => stringify(
    isTable(data) ? { ...head, type: "table", warnings, total_rows: data.rows.length, columns: data.columns, rows: data.rows }
    : Array.isArray(data) ? { ...head, type: "list", warnings, total_items: data.length, items: data }
    : { ...head, type: "value", warnings, value: data });
  const text = whole(head.warnings);
  if (full || text.length <= MAX_CHARS) return text;

  // The data is here and its bytes are already counted against the day's quota: keep all of it.
  let path: string;
  try {
    const dir = await mkdtemp(join(tmpdir(), "libfinance-"));   // readable by this user only
    path = join(dir, `${head.function}.${isTable(data) || Array.isArray(data) ? "csv" : "json"}`);
    await saveResult(path, data, { ...head, params });
  } catch (e) {
    return whole([...head.warnings, { code: "save_failed",
      message: `结果较大，但无法保存到临时文件（${(e as Error).message}），已改为输出完整结果` }]);
  }
  const before = { ...head, type: "preview" };
  const after = { saved_to: path };
  return stringify(isTable(data) ? tablePreview(before, data, after)
    : Array.isArray(data) ? listPreview(before, data, after)
    : valuePreview(before, data, after));
}
