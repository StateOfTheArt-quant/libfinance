// What every client does to a wire answer for its users: the contract's functions[].present, carried into
// openapi.json as x-libfinance-present. The server has already done the work (checks, rows, numbers, notices);
// this only gives the answer the same shape the Python and C++ clients give:
//
//   rename   column names, e.g. get_price's session_date -> datetime
//   index    the columns Python makes the DataFrame index: here they come first, in that order
//   records  a list of objects answered as a table with these columns (missing keys are null)
//
// JSON tables only: Arrow bytes ({format: "arrow"}) are the server's table as sent.
import type { CallResult, Table } from "./http.js";

export interface Present {
  rename?: Record<string, string>;
  index?: string[];
  records?: string[];
}

function isTable(value: unknown): value is Table {
  return !!value && typeof value === "object" && Array.isArray((value as Table).columns) &&
         Array.isArray((value as Table).rows);
}

/** The table, or list of records, in the clients' shape. Anything else is returned as it is. */
export function presentValue(value: unknown, rules: Present): unknown {
  if (rules.records && Array.isArray(value)) {
    const columns = rules.records;
    return { columns: [...columns], rows: value.map((item) => columns.map((c) => (item as Record<string, unknown>)?.[c] ?? null)) };
  }
  if (!isTable(value)) return value;
  let columns = rules.rename ? value.columns.map((c) => rules.rename![c] ?? c) : value.columns;
  let rows = value.rows;
  if (rules.index) {
    const first = rules.index.map((c) => columns.indexOf(c)).filter((i) => i >= 0);
    if (first.length) {
      const order = [...first, ...columns.map((_, i) => i).filter((i) => !first.includes(i))];
      if (order.some((at, i) => at !== i)) {
        columns = order.map((i) => columns[i]);
        rows = rows.map((row) => order.map((i) => row[i]));
      }
    }
  }
  return { columns, rows };
}

/** A call's result with its data presented. */
export async function presented<T>(result: Promise<CallResult<unknown>>, rules: Present): Promise<CallResult<T>> {
  const r = await result;
  return { ...r, data: presentValue(r.data, rules) as T };
}
