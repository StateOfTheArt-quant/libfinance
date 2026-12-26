import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { reply, run, sandbox, serve } from "./helpers.mjs";

const at = (path) => new URL(path, import.meta.url);
const COLUMNS = ["order_book_id", "type", "market", "name", "exchange", "source"];
const CATALOG = [
  ["601318.XSHG", "stock", "CN", "中国平安", "XSHG", "XSHG"], ["000001.XSHE", "stock", "CN", "平安银行", "XSHE", "XSHE"],
  ["000001.XSHG", "index", "CN", "上证指数", null, null], ["600519.XSHG", "stock", "CN", "贵州茅台", "XSHG", "XSHG"],
  ["399300.XSHE", "index", "CN", "沪深300指数", null, "SZSE"], ["000300.XSHG", "index", "CN", "沪深300", null, "CSI"],
  ["000869.XSHE", "stock", "CN", "张  裕Ａ", "XSHE", "XSHE"], ["300309.THS", "theme", "CN", "苹果概念", null, "THS"],
  ["AAPL.US", "stock", "US", "Apple Inc. - Common Stock", "XNAS", "XNAS"], ["MLP.US", "stock", "US", "Maui Land & Pineapple Company, Inc.", "XNYS", "XNYS"],
  ["110600.SW", "industry", "CN", null, null, "SW"],
  ...Array.from({ length: 12 }, (_, i) => [`T${i}.US`, "stock", "US", `Trust number ${i}`, "XNYS", "XNYS"]),
];

/** A service whose data version and health a test can change. */
async function service(t) {
  const state = { version: "v1", down: false, rows: CATALOG };
  const s = await serve({
    ping: () => (state.down ? reply({ status: 500, body: { code: 1, message: "down" } }) : { data_version: state.version }),
    all_instruments: (a) => {
      if (a.as_of && a.type === "industry") return reply({ status: 400, body: { code: 2001, kind: "CoverageError", message: "industry: predates" } });
      return { columns: COLUMNS, rows: a.type ? state.rows.filter((r) => r[1] === a.type) : state.rows };
    },
    get_price_coverage: (a) => (state.down && a.market === "us" ? reply({ status: 500, body: { code: 1, message: "no us" } })
                                                                 : { stock: { X: { start: "2000-01-04", end: "2026-12-25", raw_end: "2026-12-25" } } }),
    get_calendar_coverage: () => ({ confirmed_through: "2027-12-31" }),
  });
  t.after(() => s.close());
  const dir = sandbox(t);
  return { s, state, dir, search: async (...args) => {
    const r = await run(["search", ...args], { url: s.url, dir });
    assert.equal(r.stderr, "");
    assert.equal(r.code, 0);
    return r.json;
  } };
}
const ids = (o) => o.rows.map((r) => r[0]);
const codes = (o) => o.warnings.map((w) => w.code);

test("search: names, codes, order, ambiguity", async (t) => {
  const { search } = await service(t);
  const o = await search("平安");
  assert.deepEqual(Object.keys(o), ["type", "query", "params", "warnings", "data_version", "total_matches", "columns", "rows"]);
  assert.deepEqual(o.rows, [["000001.XSHE", "平安银行", "stock", "CN", "XSHE", "name_prefix"], ["601318.XSHG", "中国平安", "stock", "CN", "XSHG", "name_contains"]]);
  assert.deepEqual(codes(o), ["ambiguous"]);
  assert.deepEqual(codes(await search("茅台")), []);
  assert.deepEqual(ids(await search("apple")), ["AAPL.US", "MLP.US"]);
  assert.deepEqual(ids(await search("inc apple common")), ["AAPL.US"], "every word must appear");
  const exact = await search("沪深300");
  assert.deepEqual([ids(exact), codes(exact)], [["000300.XSHG", "399300.XSHE"], []], "one exact match is not ambiguous");
  assert.deepEqual(ids(await search("aapl")), ["AAPL.US"]);
  assert.deepEqual((await search("600519.xshg")).rows[0].at(-1), "code_exact");
  const both = await search("０００００１");
  assert.deepEqual([ids(both), codes(both)], [["000001.XSHE", "000001.XSHG"], ["ambiguous"]], "full-width digits; stocks first");
  assert.deepEqual(ids(await search("张裕A")), ["000869.XSHE"]);
});

test("search: filters, no match, too many matches", async (t) => {
  const { search } = await service(t);
  assert.deepEqual(ids(await search("000001", "--type", "index")), ["000001.XSHG"]);
  assert.deepEqual(ids(await search("沪深300", "--market", "us")), []);
  const none = await search("moutai");
  assert.deepEqual([none.total_matches, none.rows, codes(none)], [0, [], ["empty"]]);
  const many = await search("trust number");
  assert.deepEqual([many.total_matches, many.rows.length, codes(many)], [12, 10, ["ambiguous", "more_matches"]]);
});

test("search: the catalog is cached per data version and day, and a stale one is said to be", async (t) => {
  const { s, state, dir, search } = await service(t);
  await search("茅台");
  await search("平安");
  assert.equal(s.calls("all_instruments"), 1);
  state.version = "v2";
  state.rows = [["1.XSHG", "stock", "CN", "茅台二", "XSHG", "XSHG"]];
  assert.deepEqual(ids(await search("茅台")), ["1.XSHG"]);
  assert.equal(s.calls("all_instruments"), 2);
  state.down = true;
  const stale = await search("茅台");
  assert.deepEqual([ids(stale), codes(stale)], [["1.XSHG"], ["stale_catalog"]]);
  const uncached = await run(["search", "茅台"], { url: s.url, dir: sandbox(t) });
  assert.deepEqual([uncached.code, uncached.stdout], [1, ""]);
  state.down = false;
  for (const v of ["v3", "v4", "v5", "v6"]) { state.version = v; await search("茅台"); }
  const files = readdirSync(join(dir, ".cache/libfinance"));
  assert.equal(files.length, 4, files.join());
  assert.ok(files.every((f) => f.endsWith(".json")));
  for (const f of files) writeFileSync(join(dir, ".cache/libfinance", f), "{broken");
  assert.deepEqual(ids(await search("茅台")), ["1.XSHG"], "a damaged cache file is fetched again");
});

test("search --as-of: that day's catalog, and the types it lacks", async (t) => {
  const { s, search } = await service(t);
  const o = await search("平安", "--as-of", "2015-01-05");
  assert.equal(o.total_matches, 2);
  assert.deepEqual(codes(o), ["server_notice", "ambiguous"]);
  assert.ok(s.seen.filter((x) => x.fn === "all_instruments").every((x) => x.args.as_of === "2015-01-05"));
  assert.deepEqual(codes(await search("茅台", "--as-of", "2015-01-05", "--type", "stock")), []);
  assert.equal(s.calls("all_instruments"), 4);
});

test("search without a writable cache still answers", { skip: process.getuid?.() === 0 }, async (t) => {
  const { dir, search } = await service(t);
  mkdirSync(join(dir, ".cache"));
  chmodSync(join(dir, ".cache"), 0o500);
  assert.deepEqual(ids(await search("茅台")), ["600519.XSHG"]);
  assert.ok(!existsSync(join(dir, ".cache/libfinance")));
  chmodSync(join(dir, ".cache"), 0o700);
});

test("coverage: both markets, one market, part of it failing, all of it failing", async (t) => {
  const { s, state, dir } = await service(t);
  const both = await run(["coverage"], { url: s.url, dir });
  assert.deepEqual([both.code, both.stderr], [0, ""]);
  assert.deepEqual(Object.keys(both.json), ["type", "params", "warnings", "data_version", "quota", "markets", "notes", "failed"]);
  assert.deepEqual(Object.keys(both.json.markets), ["cn", "us"]);
  assert.equal(both.json.markets.us.price.stock.X.raw_end, "2026-12-25");
  assert.deepEqual(both.json.failed, []);
  assert.deepEqual(Object.keys((await run(["coverage", "--market", "cn"], { url: s.url, dir })).json.markets), ["cn"]);
  state.down = true;
  const part = await run(["coverage"], { url: s.url, dir });
  assert.equal(part.code, 1);
  assert.deepEqual(part.json.failed.map((f) => [f.market, f.function, f.error.message]), [["us", "get_price_coverage", "no us"]]);
  assert.ok(part.json.markets.cn.price && part.json.markets.us.calendar);
  const none = await run(["coverage"], { dir });
  assert.deepEqual([none.code, none.stdout], [5, ""]);
});

test("list, describe, guide, help and version send nothing", async (t) => {
  const { s, dir } = await service(t);
  const at0 = async (...args) => {
    const r = await run(args, { url: s.url, dir });
    assert.deepEqual([r.code, r.stderr], [0, ""], args.join(" "));
    return r;
  };
  const list = (await at0("list")).json;
  assert.ok(list.every((f) => f.name && f.summary && f.group));
  assert.ok(!list.some((f) => f.name === "issue_quote_ticket"));
  for (const { name } of list) {
    const d = (await at0("describe", name)).json;
    assert.ok(d.params.every((p) => p.description.length > 4 && p.description !== p.name), name);
    assert.ok(d.example.startsWith(`libfinance call ${name}`));
  }
  const price = (await at0("describe", "get_price")).json;
  assert.deepEqual(price.params.find((p) => p.name === "adjust_type").enum, ["pre", "post", "none"]);
  assert.equal(price.columns.find((c) => c.name === "volume").unit, "股");
  assert.equal((await at0("guide")).stdout, readFileSync(at("../AGENT.md"), "utf8"));
  assert.match((await at0("--help")).stdout, /libfinance guide/);
  for (const c of ["search", "list", "describe", "call", "coverage", "guide"]) assert.match((await at0(c, "--help")).stdout, /示例：\n {2}libfinance/);
  assert.equal((await at0("--version")).stdout.trim(), JSON.parse(readFileSync(at("../package.json"), "utf8")).version);
  assert.deepEqual(s.seen, []);
});
