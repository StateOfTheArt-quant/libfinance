import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let server;
let base;
const seen = [];

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ host: req.headers.host, url: req.url, body });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/v1/issue_quote_ticket") res.end(JSON.stringify({ token: "v4.public.x", expires_at: 1 }));
      else res.end(JSON.stringify({ columns: ["order_book_id"], rows: [["600519.XSHG"]] }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("built-in defaults are the production endpoints", async () => {
  const { DEFAULT_HTTP_URL, DEFAULT_WS_URL, LibfinanceClient } = await import("../dist/index.js");
  assert.equal(DEFAULT_HTTP_URL, "https://libfinance.tech:8443");
  assert.equal(DEFAULT_WS_URL, "wss://libfinance.tech:9443/");
  delete process.env.LIBFINANCE_HTTP_URL;
  assert.equal(new LibfinanceClient().baseUrl, DEFAULT_HTTP_URL);
});

test("plain functions use the default client, made from LIBFINANCE_HTTP_URL on first call", async () => {
  process.env.LIBFINANCE_HTTP_URL = base + "/";
  const { get_price, get_client } = await import("../dist/index.js");
  const r = await get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-05" });
  assert.deepEqual(r.data.rows, [["600519.XSHG"]]);
  assert.equal(seen.at(-1).url, "/v1/get_price");
  assert.equal(get_client().baseUrl, base);
  assert.equal(get_client(), get_client());
});

test("init_client replaces the default client", async () => {
  const { init_client, get_client, all_instruments } = await import("../dist/index.js");
  const calls = [];
  const c = init_client({ baseUrl: "http://elsewhere.invalid", fetch: async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ columns: [], rows: [] }), { headers: { "Content-Type": "application/json" } });
  } });
  assert.equal(get_client(), c);
  await all_instruments();
  assert.deepEqual(calls, ["http://elsewhere.invalid/v1/all_instruments"]);
  init_client({ baseUrl: base });
});

test("QuoteStream defaults: LIBFINANCE_WS_URL and a ticket from the default client", async () => {
  process.env.LIBFINANCE_WS_URL = "ws://127.0.0.1:1/";
  const { QuoteStream, init_client } = await import("../dist/index.js");
  init_client({ baseUrl: base });
  const opened = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; opened.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
    send(t) { this.sent.push(JSON.parse(t)); }
    close() { this.readyState = 3; }
  }
  const s = new QuoteStream({ WebSocket: FakeWS, reconnect: false });
  s.start();
  for (let i = 0; i < 50 && !opened[0]?.sent.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(opened[0].url, "ws://127.0.0.1:1/");
  assert.equal(opened[0].sent[0].op, "login");
  assert.equal(opened[0].sent[0].ticket, "v4.public.x");
  assert.equal(seen.at(-1).url, "/v1/issue_quote_ticket");
  s.close();
});
