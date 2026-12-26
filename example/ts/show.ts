// What the examples print: the TypeScript counterpart of the Python examples' print() and the C++ examples' show.hpp.
import type { Table } from "@stateoftheart-quant/libfinance";

/** Columns a string takes on a terminal: CJK and full-width characters take two. */
function width(text: string): number {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const wide = (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
                 (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
                 (c >= 0xffe0 && c <= 0xffe6);
    n += wide ? 2 : 1;
  }
  return n;
}

/** A midnight ISO timestamp as its day; other values as they are. */
function day(value: string): string {
  return value.replace(/T00:00:00(\.0+)?(Z|[+-]00:?00)?$/, "");
}

function isTable(value: unknown): value is Table {
  return !!value && typeof value === "object" && Array.isArray((value as Table).columns) && Array.isArray((value as Table).rows);
}

/** Decimals a float column is printed with: the fewest (at most 6) that show every value shown. */
function decimals(values: unknown[]): number | null {
  const floats = values.filter((v): v is number => typeof v === "number" && !Number.isInteger(v));
  if (!floats.length) return null;
  return Math.max(...floats.map((v) => (v.toFixed(6).replace(/0+$/, "").split(".")[1] ?? "").length));
}

function cell(value: unknown, places: number | null): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return places !== null ? value.toFixed(places) : String(value);
  if (typeof value === "string") return day(value);
  if (Array.isArray(value)) return `[${value.map((v) => cell(v, null)).join(", ")}]`;
  return JSON.stringify(value);
}

/** A table as rows (a header line, the first `rows` rows, all of them when 0, then its shape); a list of days
 *  with its length; anything else as JSON. */
export function show(value: unknown, rows = 5): void {
  if (isTable(value)) {
    const shown = rows > 0 ? value.rows.slice(0, rows) : value.rows;
    const text = value.columns.map((name, c) => {
      const places = decimals(shown.map((row) => row[c]));
      return [name, ...shown.map((row) => cell(row[c], places))];
    });
    const widths = text.map((column) => Math.max(...column.map(width)));
    for (let r = 0; r <= shown.length; r++) {
      console.log(text.map((column, c) => column[r] + (c + 1 < text.length ? " ".repeat(widths[c] - width(column[r]) + 2) : ""))
                      .join(""));
    }
    if (shown.length < value.rows.length) console.log("...");
    console.log(`[${value.rows.length} rows x ${value.columns.length} columns]`);
  } else if (Array.isArray(value) && value.every((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v))) {
    console.log(`[${value.map((v) => day(v as string)).join(", ")}] (${value.length} days)`);
  } else if (typeof value === "string") {
    console.log(day(value));
  } else if (value === null || typeof value !== "object") {
    console.log(String(value));
  } else {
    console.log(JSON.stringify(value, null, 2));
  }
}

/** A list's length and its first `n` items. */
export function showList(items: unknown[] | null, n = 5): void {
  if (!Array.isArray(items)) return show(items);
  console.log(items.length, JSON.stringify(items.slice(0, n)));
}

/** Rows per (a, b) pair, rows with either one null left out, sorted: pandas' groupby([a, b]).size(). */
export function countBy(table: Table, a: string, b: string): void {
  const i = table.columns.indexOf(a);
  const j = table.columns.indexOf(b);
  const counts = new Map<string, number>();
  for (const row of table.rows) {
    if (row[i] === null || row[j] === null) continue;
    const key = `${row[i]}  ${row[j]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const key of [...counts.keys()].sort()) console.log(`${key}  ${counts.get(key)}`);
}

/** One column's values. */
export function column<T = unknown>(table: Table, name: string): T[] {
  const i = table.columns.indexOf(name);
  return table.rows.map((row) => row[i] as T);
}

/** A table with only the first `n` columns, column names shortened by `rename`. */
export function selectColumns(table: Table, n: number, rename: (name: string) => string = (c) => c): Table {
  return { columns: table.columns.slice(0, n).map(rename), rows: table.rows.map((row) => row.slice(0, n)) };
}
