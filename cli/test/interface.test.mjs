// What users and skills depend on, kept in interface.json: commands, options, functions and the fields of every
// answer. A change shows up here first; if it is meant, run UPDATE_INTERFACE=1 npm test and review the diff.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { reply, run, sandbox, serve } from "./helpers.mjs";

const FILE = new URL("./interface.json", import.meta.url);

test("the interface is the recorded one", async (t) => {
  const table = { columns: ["order_book_id", "session_date"], rows: [["A", "d"]] };
  const s = await serve({
    ping: () => ({ data_version: "v" }),
    get_price: (a) => (a.big ? { ...table, rows: Array.from({ length: 2000 }, () => ["A", "d"]) } : table),
    get_trading_dates: (a) => (a.big ? Array(5000).fill("d") : ["d"]),
    get_calendar_coverage: () => ({ a: 1 }),
    describe_capabilities: () => ({ a: "x".repeat(20000) }),
    get_shares: () => reply({ status: 400, body: { code: 1, message: "no" } }),
    get_price_coverage: () => ({}),
    all_instruments: () => ({ columns: ["order_book_id", "type", "market", "name", "exchange"], rows: [] }),
  });
  t.after(() => s.close());
  const dir = sandbox(t);
  const fields = async (...args) => {
    const r = await run(args, { url: s.url, dir });
    return Object.keys(r.code ? r.error : r.json);
  };
  const help = async (...args) => (await run([...args, "--help"], { dir })).stdout;
  const options = (text) => [...new Set(text.match(/^ {2}--[a-z-]+/gm).map((x) => x.trim()))];
  const commands = [...(await help()).matchAll(/^ {2}([a-z]+)(?= .* {2,}| {2,})/gm)].map((m) => m[1]).filter((c) => c !== "libfinance");
  const now = {
    commands: Object.fromEntries(await Promise.all(commands.map(async (c) => [c, options(await help(c))]))),
    functions: (await run(["list"], { dir })).json.map((f) => f.name),
    fields: {
      table: await fields("call", "get_price", "{}"),
      list: await fields("call", "get_trading_dates", "{}"),
      value: await fields("call", "get_calendar_coverage"),
      preview_table: await fields("call", "get_price", '{"big":1}'),
      preview_list: await fields("call", "get_trading_dates", '{"big":1}'),
      preview_value: await fields("call", "describe_capabilities"),
      file: await fields("call", "get_price", "{}", "--out", "a.csv"),
      error: await fields("call", "get_shares", "{}"),
      search: await fields("search", "x"),
      coverage: await fields("coverage"),
      describe: await fields("describe", "get_price"),
    },
  };
  if (process.env.UPDATE_INTERFACE) writeFileSync(FILE, JSON.stringify(now, null, 1) + "\n");
  assert.deepEqual(now, JSON.parse(readFileSync(FILE, "utf8")));
});
