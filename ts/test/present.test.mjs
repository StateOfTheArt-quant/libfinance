import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { LibfinanceClient, presentValue } from "../dist/index.js";

test("rename, then index columns first", () => {
  const t = { columns: ["session_date", "order_book_id", "close"], rows: [["2026-12-01", "600519.XSHG", 1.5]] };
  assert.deepEqual(presentValue(t, { rename: { session_date: "datetime" }, index: ["order_book_id", "datetime"] }),
                   { columns: ["order_book_id", "datetime", "close"], rows: [["600519.XSHG", "2026-12-01", 1.5]] });
});

test("index columns the table lacks are skipped; other values pass through", () => {
  const t = { columns: ["order_book_id", "x"], rows: [["a", 1]] };
  assert.deepEqual(presentValue(t, { index: ["order_book_id", "date"] }), t);
  assert.equal(presentValue("2026-12-01", { rename: { a: "b" } }), "2026-12-01");
});

test("records become a table, missing keys null", () => {
  assert.deepEqual(presentValue([{ name: "n", version: 1 }, { name: "m", extra: 2 }], { records: ["name", "version"] }),
                   { columns: ["name", "version"], rows: [["n", 1], ["m", null]] });
});

let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/v1/get_price")
        res.end(JSON.stringify({ columns: ["order_book_id", "session_date", "close"], rows: [["600519.XSHG", "2026-12-01T00:00:00", 1481.06]] }));
      else res.end(JSON.stringify([{ name: "system/barra-cne5", version: "1", factors: 10, description: "d" }]));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("the generated methods present their answers", async () => {
  const c = new LibfinanceClient({ baseUrl: base });
  const bars = await c.get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-01" });
  assert.deepEqual(bars.data.columns, ["order_book_id", "datetime", "close"]);
  const libs = await c.list_factor_libraries();
  assert.deepEqual(libs.data, { columns: ["name", "version", "factors", "description"], rows: [["system/barra-cne5", "1", 10, "d"]] });
  const raw = await c.call("get_price", {});        // call() is the wire answer, untouched
  assert.deepEqual(raw.data.columns, ["order_book_id", "session_date", "close"]);
});
