import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ARROW, BIN, reply, run, sandbox, serve } from "./helpers.mjs";

const HEAD = ["type", "function", "params", "warnings", "data_version", "quota"];
const WIDE = Array.from({ length: 400 }, (_, i) => `factor_with_a_long_name_${i}`);
const ROWS = Array.from({ length: 3000 }, (_, i) => [`${600000 + i}.XSHG`, "2026-12-01", i + 0.5]);
const long = ["order_book_id", "session_date", "close"];
const bytes = Buffer.from([0xff, 0, 1, 2, 0x0a, 0x0d, 0x80, 0xfe]);

let s;
before(async () => {
  s = await serve({
    get_price: (a, req) => {
      if (req.headers.accept.startsWith(ARROW)) return reply({ headers: { "Content-Type": ARROW }, raw: bytes });
      const ids = [].concat(a.order_book_ids);
      if (ids[0] === "BIG") return { columns: long, rows: ROWS };
      if (ids[0] === "NONE") return { columns: long, rows: [] };
      if (ids[0] === "NUMBERS") {
        return reply({ raw: '{"columns":["session_date","order_book_id","close"],"rows":[["2026-12-01","A",0.1234567890123456789],' +
                            '["2026-12-01","B",1798285156855180301],["2026-12-01","C",null],["2026-12-01","D",1.0],["2026-12-01","E \\"9.0\\"",-1.50e-7]]}' });
      }
      if (ids[0] === "CSV") return { columns: ["order_book_id", "session_date", "note", "late"],
        rows: [["a,b", "2026-12-01", 'say "hi"', null], ["c", "2026-12-01", "two\nlines", null], ["d", "2026-12-01", "", 7]] };
      return reply({ body: { columns: ["session_date", "order_book_id", "close"], rows: [["2026-12-01", "600519.XSHG", 1481.06]] },
                     headers: { "X-Quota-Used-Bytes": "1234", "X-Quota-Limit-Bytes": "262144000" } });
    },
    get_trading_dates: () => ["2026-12-01T00:00:00", "2026-12-02T00:00:00"],
    get_all_trading_dates: () => Array.from({ length: 2000 }, (_, i) => `d${i}`),
    get_index_constituents: () => null,
    get_calendar_coverage: () => ({ history_start: "1990-12-01", confirmed_through: "2027-12-31" }),
    get_factor_exposure: () => ({ columns: ["order_book_id", "date", ...WIDE],
      rows: Array.from({ length: 30 }, () => ["A", "d", ...WIDE.map(() => 0.123456789)]) }),
    get_shares: () => reply({ body: { columns: ["order_book_id", "date"], rows: [["A", "d"]] }, headers: {
      "X-Quota-Used-Bytes": "80", "X-Quota-Limit-Bytes": "100", "X-Libfinance-Clamped": "clamp_date_window start_date=2025-12-11",
      "X-Libfinance-Notice": [encodeURIComponent("第一条, 含逗号"), encodeURIComponent("['Z'] 不是已知的证券代码")] } }),
    describe_capabilities: () => ({ capabilities: "x".repeat(20000), schema_version: 1 }),
    list_factor_libraries: () => [{ name: "system/qlib", version: "v1" }],
    instruments: (a) => (Array.isArray(a.order_book_ids) ? [{ order_book_id: "A", name: "甲" }] : { order_book_id: "A" }),
  });
});
after(() => s.close());

const ok = (r) => {
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.equal(r.stdout.trimEnd().split("\n").length, 1);
  return r.json;
};
const price = (id, more = {}) => JSON.stringify({ order_book_ids: [id], start_date: "2026-12-01", end_date: "2026-12-01", ...more });
const codes = (o) => o.warnings.map((w) => w.code);

test("a table: head fields in order, contract defaults, the clients' columns", async (t) => {
  const r = await run(["call", "get_price", price("600519.XSHG")], { url: s.url, dir: sandbox(t) });
  const o = ok(r);
  assert.deepEqual(Object.keys(o), [...HEAD, "total_rows", "columns", "rows"]);
  assert.equal(o.type, "table");
  assert.equal(o.params.adjust_type, "pre");
  assert.equal(o.params.adjust_orig, null);
  assert.ok(!("adjust_type" in s.seen.at(-1).args), "defaults are shown, not sent");
  assert.deepEqual(o.columns, ["order_book_id", "datetime", "close"]);
  assert.deepEqual(o.rows, [["600519.XSHG", "2026-12-01", 1481.06]]);
  assert.deepEqual(o.quota, { used_bytes: 1234, limit_bytes: 262144000 });
  assert.equal(o.data_version, "sha256:v1");
  assert.deepEqual(o.warnings, []);
});

test("a list, a value, null, records as a table, no arguments", async (t) => {
  const dir = sandbox(t);
  const [list, value, none, records] = await Promise.all([
    run(["call", "get_trading_dates", '{"start_date":"2026-12-01","end_date":"2026-12-02"}'], { url: s.url, dir }),
    run(["call", "get_calendar_coverage"], { url: s.url, dir }),
    run(["call", "get_index_constituents", '{"order_book_id":"X"}'], { url: s.url, dir }),
    run(["call", "list_factor_libraries"], { url: s.url, dir }),
  ]);
  assert.deepEqual(Object.keys(ok(list)), [...HEAD, "total_items", "items"]);
  assert.equal(list.json.total_items, 2);
  assert.deepEqual(Object.keys(ok(value)), [...HEAD, "value"]);
  assert.equal(value.json.params.market, "cn");
  assert.equal(ok(none).value, null);
  assert.deepEqual(codes(none.json), ["empty", "as_of_omitted"]);
  assert.deepEqual(ok(records).rows, [["system/qlib", "v1", null, null]]);
});

test("numbers keep their type and digits", async (t) => {
  const dir = sandbox(t);
  const r = await run(["call", "get_price", price("NUMBERS"), "--full"], { url: s.url, dir });
  ok(r);
  assert.ok(r.stdout.includes('["A","2026-12-01",0.1234567890123456789]'), r.stdout);
  assert.ok(r.stdout.includes('["B","2026-12-01",1798285156855180301]'));
  assert.ok(r.stdout.includes('["C","2026-12-01",null]'));
  assert.ok(r.stdout.includes('["D","2026-12-01",1.0]'));
  assert.ok(r.stdout.includes('["E \\"9.0\\"","2026-12-01",-1.50e-7]'));
  ok(await run(["call", "get_price", price("NUMBERS"), "--out", "n.csv"], { url: s.url, dir }));
  assert.match(readFileSync(join(dir, "n.csv"), "utf8"), /^B,2026-12-01,1798285156855180301$/m);
});

test("warnings: notices, clamped range, quota, as_of, missing codes", async (t) => {
  const dir = sandbox(t);
  const o = ok(await run(["call", "get_shares", '{"order_book_ids":["A","B","Z"]}'], { url: s.url, dir }));
  assert.deepEqual(codes(o), ["server_notice", "server_notice", "clamped", "quota_low", "missing_codes", "as_of_omitted"]);
  assert.equal(o.warnings[0].message, "第一条, 含逗号");
  assert.match(o.warnings[2].message, /比请求的少：clamp_date_window start_date=2025-12-11/);
  assert.match(o.warnings[4].message, /有 1 个.*：B。/);   // Z is in the service's own notice already
  const given = ok(await run(["call", "get_shares", '{"order_book_ids":"A","as_of":"2024-01-01"}'], { url: s.url, dir }));
  assert.ok(!codes(given).includes("as_of_omitted"));
  assert.deepEqual(codes(ok(await run(["call", "get_price", price("NONE")], { url: s.url, dir }))), ["empty"]);
});

test("a long list of parameters is echoed as its count", async (t) => {
  const ids = Array.from({ length: 11 }, (_, i) => `${i}.XSHG`);
  const o = ok(await run(["call", "get_price", price("x", { order_book_ids: ids, fields: ids.slice(0, 10) })], { url: s.url, dir: sandbox(t) }));
  assert.deepEqual(o.params.order_book_ids, { count: 11, first: ids.slice(0, 3) });
  assert.equal(o.params.fields.length, 10);
});

test("a large table is saved in full and answered with a preview", async (t) => {
  const dir = sandbox(t);
  const r = await run(["call", "get_price", price("BIG")], { url: s.url, dir });
  const o = ok(r);
  assert.deepEqual(Object.keys(o), [...HEAD, "total_rows", "columns", "head", "tail", "saved_to"]);
  assert.equal(o.type, "preview");
  assert.equal(o.total_rows, 3000);
  assert.equal(o.head.length, 5);
  assert.deepEqual(o.tail.at(-1), ROWS.at(-1));
  assert.ok(r.stdout.length <= 10_001);
  const lines = readFileSync(o.saved_to, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 3001);
  assert.equal(lines[0], "order_book_id,datetime,close");
  assert.equal(lines[3000], "602999.XSHG,2026-12-01,2999.5");
  assert.equal(statSync(join(o.saved_to, "..")).mode & 0o077, 0, "only this user can read the directory");
  const meta = JSON.parse(readFileSync(`${o.saved_to}.meta.json`, "utf8"));
  assert.deepEqual(Object.keys(meta), ["function", "params", "warnings", "data_version", "columns", "total_rows", "generated_at", "cli_version"]);
  assert.equal(meta.total_rows, 3000);
});

test("large lists and values are saved too; a very wide table is previewed within the limit", async (t) => {
  const dir = sandbox(t);
  const [list, value, wide] = await Promise.all([
    run(["call", "get_all_trading_dates"], { url: s.url, dir }),
    run(["call", "describe_capabilities"], { url: s.url, dir }),
    run(["call", "get_factor_exposure", "{}"], { url: s.url, dir }),
  ]);
  assert.deepEqual(Object.keys(ok(list)), [...HEAD, "total_items", "head", "tail", "saved_to"]);
  assert.equal(readFileSync(list.json.saved_to, "utf8").trimEnd().split("\n").length, 2001);
  assert.deepEqual(ok(value).top_level_keys, ["capabilities", "schema_version"]);
  assert.equal(JSON.parse(readFileSync(value.json.saved_to, "utf8")).capabilities.length, 20000);
  const o = ok(wide);
  assert.ok(wide.stdout.length <= 10_001, String(wide.stdout.length));
  assert.equal(o.total_columns, 402);
  assert.ok(o.columns.length > 50 && o.columns.length < 402);
  assert.equal(o.head[0].length, o.columns.length);
  assert.equal(readFileSync(o.saved_to, "utf8").split("\n")[0].split(",").length, 402);
});

test("--full prints everything; so does a failed save, with a warning", async (t) => {
  const dir = sandbox(t);
  const [full, unsaved] = await Promise.all([
    run(["call", "get_price", price("BIG"), "--full"], { url: s.url, dir }),
    run(["call", "get_price", price("BIG")], { url: s.url, dir, env: { TMPDIR: join(dir, "missing") } }),
  ]);
  assert.equal(ok(full).rows.length, 3000);
  assert.equal(ok(unsaved).rows.length, 3000);
  assert.deepEqual(codes(unsaved.json), ["save_failed"]);
  assert.deepEqual(readdirSync(dir), []);
});

test("--out csv: quoting, nulls, a column that starts late, metadata with the whole request", async (t) => {
  const dir = sandbox(t);
  const ids = ["CSV", ...Array.from({ length: 20 }, (_, i) => `${i}`)];
  const o = ok(await run(["call", "get_price", price("", { order_book_ids: ids }), "--out", "p.csv"], { url: s.url, dir }));
  assert.deepEqual(Object.keys(o), [...HEAD, "path", "format", "bytes", "total_rows", "columns", "head", "tail"]);
  assert.equal(o.type, "file");
  const text = readFileSync(join(dir, "p.csv"), "utf8");
  assert.equal(text, 'order_book_id,datetime,note,late\n"a,b",2026-12-01,"say ""hi""",\nc,2026-12-01,"two\nlines",\nd,2026-12-01,"",7\n');
  assert.equal(o.bytes, Buffer.byteLength(text));
  const meta = JSON.parse(readFileSync(join(dir, "p.csv.meta.json"), "utf8"));
  assert.deepEqual(meta.params.order_book_ids, ids);
  assert.equal(meta.params.adjust_type, "pre");
  assert.deepEqual(meta.columns, o.columns);
  assert.deepEqual(readdirSync(dir).sort(), ["p.csv", "p.csv.meta.json"]);
});

test("--out csv: a list has one column; a plain value is refused, before the request when that is known", async (t) => {
  const dir = sandbox(t);
  ok(await run(["call", "get_trading_dates", "{}", "--out", "d.csv"], { url: s.url, dir }));
  assert.equal(readFileSync(join(dir, "d.csv"), "utf8"), "value\n2026-12-01T00:00:00\n2026-12-02T00:00:00\n");
  const before = s.seen.length;
  assert.equal((await run(["call", "get_calendar_coverage", "--out", "v.csv"], { url: s.url, dir })).code, 2);
  assert.equal(s.seen.length, before);
  assert.equal((await run(["call", "instruments", '{"order_book_ids":"A"}', "--out", "i.csv"], { url: s.url, dir })).code, 2);
  assert.ok(!existsSync(join(dir, "i.csv")));
});

test("--out arrow: the bytes as sent, and which columns the server names differently", async (t) => {
  const dir = sandbox(t);
  const o = ok(await run(["call", "get_price", price("A"), "--out", "p.arrow"], { url: s.url, dir }));
  assert.equal(s.seen.at(-1).accept, `${ARROW};codec=zstd`);
  assert.deepEqual(readFileSync(join(dir, "p.arrow")), bytes);
  assert.deepEqual([o.format, o.bytes, o.total_rows, o.columns], ["arrow", bytes.length, null, null]);
  assert.deepEqual(o.renamed_columns, { session_date: "datetime" });
  assert.ok(!("head" in o) && !("tail" in o));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "p.arrow.meta.json"), "utf8")).renamed_columns, { session_date: "datetime" });
});

test("--out is checked before the request; --force overwrites", async (t) => {
  const dir = sandbox(t);
  writeFileSync(join(dir, "taken.csv"), "mine");
  writeFileSync(join(dir, "meta.csv.meta.json"), "mine");
  const before = s.seen.length;
  const refused = [["x.parquet"], ["x"], ["taken.csv"], ["meta.csv"], ["no/such/dir.csv"], ["x.csv", "--full"]];
  for (const args of refused) {
    const r = await run(["call", "get_price", price("A"), "--out", ...args], { url: s.url, dir });
    assert.deepEqual([r.code, r.stdout], [2, ""], args.join(" "));
    assert.ok(r.error.hint);
  }
  assert.equal((await run(["call", "list_factors", "--out", "x.arrow"], { url: s.url, dir })).code, 2);
  assert.equal((await run(["call", "get_price", price("A"), "--force"], { url: s.url, dir })).code, 2);
  assert.equal(s.seen.length, before);
  assert.equal(readFileSync(join(dir, "taken.csv"), "utf8"), "mine");
  ok(await run(["call", "get_price", price("A"), "--out", "taken.csv", "--force"], { url: s.url, dir }));
  assert.match(readFileSync(join(dir, "taken.csv"), "utf8"), /^order_book_id,/);
});

test("a failed write leaves nothing behind", { skip: process.getuid?.() === 0 }, async (t) => {
  const dir = sandbox(t);
  chmodSync(dir, 0o500);
  const r = await run(["call", "get_price", price("A"), "--out", "p.csv"], { url: s.url, dir });
  chmodSync(dir, 0o700);
  assert.deepEqual([r.code, r.stdout], [1, ""]);
  assert.match(r.error.message, /写文件失败/);
  assert.deepEqual(readdirSync(dir), []);
});

test("arguments from stdin; malformed ones; a mistyped function", async (t) => {
  const dir = sandbox(t);
  ok(await run(["call", "get_price", "-"], { url: s.url, dir, stdin: price("A") + "\n" }));
  assert.deepEqual(s.seen.at(-1).args.order_book_ids, ["A"]);
  const before = s.seen.length;
  for (const bad of ["{", "[1]", "3", "null", '"x"']) {
    const r = await run(["call", "get_price", bad], { url: s.url, dir });
    assert.deepEqual([r.code, r.stdout], [2, ""], bad);
  }
  const typo = await run(["call", "get_prise", "{}"], { url: s.url, dir });
  assert.equal(typo.code, 2);
  assert.match(typo.error.hint, /get_price/);
  assert.equal((await run(["call", "issue_quote_ticket"], { url: s.url, dir })).code, 2);
  assert.equal((await run(["call", "constructor"], { url: s.url, dir })).code, 2);
  assert.equal(s.seen.length, before);
});

test("a reader that stops early (| head) is not an error; a large answer is written whole", async (t) => {
  const dir = sandbox(t);
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, LIBFINANCE_HTTP_URL: s.url };
  const child = spawn(process.execPath, [BIN, "call", "get_price", price("BIG"), "--full"], { env });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  child.stdout.once("data", () => child.stdout.destroy());
  const code = await new Promise((r) => child.on("close", r));
  assert.deepEqual([code, stderr], [0, ""]);
});
