import assert from "node:assert/strict";
import { test } from "node:test";
import { reply, run, sandbox, serve } from "./helpers.mjs";

const KEYS = ["message", "hint", "status", "code", "kind", "reason", "retryable", "retry_after"];
const HTML = "<html><body>gateway</body></html>";
const error = (status, body = {}, headers = {}) => reply({ status, headers, body: { code: 2001, message: `m${status}`, ...body } });

/** Run get_dividends against one behaviour. */
async function against(t, route, args = []) {
  const s = await serve({ get_dividends: route });
  t.after(() => s.close());
  const started = Date.now();
  const r = await run(["call", "get_dividends", '{"order_book_ids":["A"]}', ...args], { url: s.url, dir: sandbox(t) });
  assert.equal(r.stdout, "");
  assert.equal(r.stderr.trimEnd().split("\n").length, 1);
  assert.deepEqual(Object.keys(r.error), KEYS);
  return { code: r.code, stderr: r.stderr, error: r.error, calls: s.calls("get_dividends"), took: Date.now() - started };
}

test("exit codes by HTTP status; the server's message is kept", async (t) => {
  const cases = [[400, 2], [404, 2], [406, 2], [413, 2], [415, 2], [401, 3], [403, 3], [500, 1], [502, 1]];
  await Promise.all(cases.map(async ([status, code]) => {
    const r = await against(t, () => error(status));
    assert.deepEqual([r.code, r.error.message, r.error.status, r.error.code, r.error.retryable, r.calls], [code, `m${status}`, status, 2001, false, 1]);
  }));
});

test("hints say what to run next", async (t) => {
  const hint = async (...a) => (await against(t, () => error(...a))).error.hint;
  assert.match(await hint(400, { kind: "CapabilityArgumentError" }), /libfinance describe get_dividends/);
  assert.match(await hint(400, { kind: "CoverageError" }, { "X-Libfinance-Notice": encodeURIComponent("最新 2026-12-25") }), /最新 2026-12-25.*libfinance coverage/);
  assert.match(await hint(400, { kind: "UnknownInstrumentError" }), /libfinance search/);
  assert.match(await hint(500, { kind: "InvalidOrderBookIdError" }), /libfinance search/);
  assert.match(await hint(413), /\.arrow/);
  assert.doesNotMatch(await hint(413, { reason: "response_too_large" }), /\.arrow/);
  assert.equal(await hint(500), null);
});

test("the day's quota: exit 4, no retry", async (t) => {
  const r = await against(t, () => error(429, { reason: "daily_bytes", retry_after: 3600 }, { "Retry-After": "3600" }));
  assert.deepEqual([r.code, r.calls, r.error.reason, r.error.retry_after, r.error.retryable], [4, 1, "daily_bytes", 3600, false]);
});

test("rate limit and 503: two retries, after Retry-After", async (t) => {
  const [rps, down, recovers] = await Promise.all([
    against(t, () => error(429, { reason: "rps" }, { "Retry-After": "0" })),
    against(t, () => error(503, {}, { "Retry-After": "1" })),
    (async () => {
      const s = await serve({ get_dividends: (_a, _q, _s, n) => (n < 3 ? error(503, {}, { "Retry-After": "0" }) : { columns: ["x"], rows: [[1]] }) });
      t.after(() => s.close());
      return run(["call", "get_dividends", "{}"], { url: s.url, dir: sandbox(t) });
    })(),
  ]);
  assert.deepEqual([rps.code, rps.calls, rps.error.retryable], [5, 3, true]);
  assert.deepEqual([down.code, down.calls], [5, 3]);
  assert.ok(down.took >= 2000, String(down.took));
  assert.deepEqual([recovers.code, recovers.stderr, recovers.json.rows], [0, "", [[1]]]);
});

test("no waiting longer than 10 s, nor past the time limit", async (t) => {
  const [long, short] = await Promise.all([
    against(t, () => error(429, { reason: "rps" }, { "Retry-After": "11" })),
    against(t, () => error(503, {}, { "Retry-After": "5" }), ["--timeout", "2"]),
  ]);
  for (const r of [long, short]) assert.deepEqual([r.code, r.calls], [5, 1]);
  assert.ok(long.took < 5000 && short.took < 2000);
});

test("time runs out before the headers, or in the middle of the body: exit 5, not repeated", async (t) => {
  const body = (_a, _q, res) => { res.writeHead(200, { "Content-Type": "application/json" }); res.write('{"columns":['); };
  const results = await Promise.all([against(t, () => undefined, ["--timeout", "0.7"]), against(t, body, ["--timeout", "0.7"])]);
  for (const r of results) {
    assert.deepEqual([r.code, r.calls, r.error.status, r.error.retryable], [5, 1, null, true]);
    assert.match(r.error.message, /0.7 秒/);
    assert.ok(r.took < 5000);
  }
});

test("a connection refused, or cut in the middle of the body: exit 5, not repeated", async (t) => {
  const cut = await against(t, (_a, _q, res) => {
    res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "100" });
    res.write("{", () => setTimeout(() => res.destroy(), 50));
  });
  assert.deepEqual([cut.code, cut.calls, cut.error.retryable], [5, 1, true]);
  const refused = await run(["call", "get_dividends", "{}"], { dir: sandbox(t) });
  assert.deepEqual([refused.code, refused.stdout], [5, ""]);
  assert.match(refused.error.message, /网络错误/);
  assert.match(refused.error.hint, /LIBFINANCE_HTTP_URL/);
});

test("answers that are not libfinance's", async (t) => {
  const html = (status) => () => reply({ status, headers: { "Content-Type": "text/html" }, raw: HTML });
  const [ok, bad, busy, other] = await Promise.all([
    against(t, html(200)), against(t, html(502)), against(t, html(503), ["--timeout", "1"]), against(t, () => ({ hello: 1 }))]);
  for (const r of [ok, bad, other]) {
    assert.equal(r.code, 1);
    assert.match(r.error.message, /不是 libfinance 的应答/);
    assert.doesNotMatch(r.stderr, /<html>/);
    assert.match(r.error.hint, /代理/);
  }
  assert.equal(busy.code, 5);
});

test("the command line: unknown commands, options, counts, values", async (t) => {
  const dir = sandbox(t);
  for (const args of [["nope"], ["list", "--out", "x"], ["call"], ["describe"], ["describe", "nope"], ["search"], ["search", "a", "b"], ["search", " "],
                      ["search", "a", "--type", "bond"], ["search", "a", "--market", "hk"], ["coverage", "--market", "hk"],
                      ["list", "--timeout", "0"], ["list", "--timeout", "x"], ["list", "--quiet"]]) {
    const r = await run(args, { dir });
    assert.deepEqual([r.code, r.stdout], [2, ""], args.join(" "));
    assert.ok(r.error.hint || args.includes("bond"), args.join(" "));
  }
});
