import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { LibfinanceClient, LibfinanceError, rowsToObjects } from "../dist/index.js";

let server;
let base;
const seen = [];

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url, accept: req.headers.accept, type: req.headers["content-type"], body });
      const json = (status, value, headers = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(JSON.stringify(value));
      };
      switch (req.url) {
        case "/healthz": res.end("ok\n"); return;
        case "/v1/get_price":
          if (req.headers.accept?.startsWith("application/vnd.apache.arrow.stream")) {
            res.writeHead(200, { "Content-Type": "application/vnd.apache.arrow.stream" });
            res.end(Buffer.from([1, 2, 3]));
            return;
          }
          json(200, { columns: ["order_book_id", "close"], rows: [["600519.XSHG", 1481.06]] },
               { "X-Quota-Used-Bytes": "1234", "X-Quota-Limit-Bytes": "262144000",
                 "X-Libfinance-Clamped": "clamp_date_window start_date=2025-12-11" });
          return;
        case "/v1/get_trading_calendar": json(200, ["1990-12-19T00:00:00"]); return;
        case "/v1/noticed":
          // two notices, percent-encoded as the server sends them (commas too)
          res.setHeader("X-Libfinance-Notice", [encodeURIComponent("get_price: ['NOPE.XSHG'] 不是已知的证券代码"),
                                                encodeURIComponent("第二条")]);
          json(200, { columns: [], rows: [] }, { "X-Libfinance-Data-Version": "sha256:abc" });
          return;
        case "/v1/bad": json(400, { code: 2001, kind: "CapabilityArgumentError", message: "缺少必填参数" }); return;
        case "/v1/limited":
          json(429, { code: 1401, kind: "RateLimitError", reason: "daily_bytes", message: "今日流量已用尽", retry_after: 3600 },
               { "Retry-After": "3600" });
          return;
        default: json(404, { code: 1003, message: "no such function" });
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("table as JSON with quota and clamp headers", async () => {
  const c = new LibfinanceClient({ baseUrl: base + "/" });
  const r = await c.get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-03", fields: undefined });
  assert.deepEqual(r.data.columns, ["order_book_id", "close"]);
  assert.deepEqual(rowsToObjects(r.data), [{ order_book_id: "600519.XSHG", close: 1481.06 }]);
  assert.deepEqual(r.quota, { usedBytes: 1234, limitBytes: 262144000 });
  assert.equal(r.clamped, "clamp_date_window start_date=2025-12-11");
  const req = seen.at(-1);
  assert.equal(req.type, "application/json");
  assert.equal(req.accept, "application/json");
  assert.deepEqual(JSON.parse(req.body), { order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-03" });
});

test("table as Arrow bytes", async () => {
  const c = new LibfinanceClient({ baseUrl: base });
  const r = await c.get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-03" }, { format: "arrow-zstd" });
  assert.ok(r.data instanceof ArrayBuffer);
  assert.equal(r.data.byteLength, 3);
  assert.equal(seen.at(-1).accept, "application/vnd.apache.arrow.stream;codec=zstd");
});

test("datetime_index and healthz", async () => {
  const c = new LibfinanceClient({ baseUrl: base });
  assert.deepEqual((await c.get_trading_calendar({ market: "cn" })).data, ["1990-12-19T00:00:00"]);
  assert.equal(await c.healthy(), true);
});

test("errors carry status, code, kind, reason, retryAfter", async () => {
  const c = new LibfinanceClient({ baseUrl: base });
  await assert.rejects(c.call("bad"), (e) => {
    assert.ok(e instanceof LibfinanceError);
    assert.equal(e.status, 400);
    assert.equal(e.code, 2001);
    assert.equal(e.kind, "CapabilityArgumentError");
    assert.equal(e.retryable, false);
    return true;
  });
  await assert.rejects(c.call("limited"), (e) => {
    assert.equal(e.status, 429);
    assert.equal(e.reason, "daily_bytes");
    assert.equal(e.retryAfter, 3600);
    assert.equal(e.retryable, false); // the daily quota does not come back by retrying
    return true;
  });
  await assert.rejects(c.call("nope"), (e) => e.status === 404);
});

test("network failure is status 0 and retryable", async () => {
  const c = new LibfinanceClient({ baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(c.ping(), (e) => e.status === 0 && e.retryable);
});

test("notices and the data version come with the answer", async () => {
  const client = new LibfinanceClient({ baseUrl: base });
  const r = await client.call("noticed", {});
  assert.deepEqual(r.notices, ["get_price: ['NOPE.XSHG'] 不是已知的证券代码", "第二条"]);
  assert.equal(r.dataVersion, "sha256:abc");
  const plain = await client.call("get_trading_calendar", { market: "cn" });
  assert.deepEqual(plain.notices, []);
});
