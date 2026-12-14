import { test } from "node:test";
import assert from "node:assert/strict";
import { QuoteStream } from "../dist/index.js";

// A scripted gateway: every FakeWS instance is one connection; the test plays the server side.
function harness() {
  const sockets = [];
  class FakeWS {
    constructor(url, protocol) {
      this.url = url;
      this.protocol = protocol;
      this.readyState = 0;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
      queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); });
    }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { if (this.closed) return; this.closed = true; this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1000 })); }
    serverSends(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
    serverDrops() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  }
  return { sockets, FakeWS };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const rec = (stream_id, seq, id = "600519.XSHG") => ({ stream_id, seq, inst_seq: seq, snapshot: false, received_ns: "1", sequenced_ns: "1", type: "quote", order_book_id: id, data: {} });

test("login, subscribe, deliver records", async () => {
  const { sockets, FakeWS } = harness();
  let tickets = 0;
  const got = [];
  const states = [];
  const s = new QuoteStream({
    url: "wss://x/", WebSocket: FakeWS, subscribe: ["600519.XSHG"],
    getTicket: async () => { tickets++; return { token: "T1", expires_at: Date.now() / 1000 + 600, grant: {} }; },
    onRecords: (r) => got.push(...r), onStateChange: (st) => states.push(st),
  });
  s.start();
  await tick();
  const ws = sockets[0];
  assert.equal(ws.protocol, "dyn1.json");
  assert.deepEqual(ws.sent[0], { op: "login", ticket: "T1", client_id: "libfinance-ts" });
  ws.serverSends({ op: "login", error_id: 0, sequence_epoch_ns: "42" });
  assert.deepEqual(ws.sent[1], { op: "subscribe", order_book_ids: ["600519.XSHG"] });
  ws.serverSends({ op: "records", records: [rec(3, 10), rec(3, 11)] });
  assert.equal(got.length, 2);
  assert.deepEqual(s.resumePositions, { 3: 11 });
  s.subscribe(["000001.XSHE", "600519.XSHG"]);
  assert.deepEqual(ws.sent.at(-1), { op: "subscribe", order_book_ids: ["000001.XSHE"] });
  assert.deepEqual(states, ["connecting", "live"]);
  assert.equal(tickets, 1);
  s.close();
});

test("reconnect resumes by seq when the epoch is unchanged, resubscribes when it changed", async () => {
  const { sockets, FakeWS } = harness();
  const s = new QuoteStream({
    url: "wss://x/", WebSocket: FakeWS, subscribe: ["600519.XSHG"], backoff: { initialMs: 1 },
    getTicket: async () => ({ token: "T", expires_at: Date.now() / 1000 + 600, grant: {} }),
  });
  s.start();
  await tick();
  sockets[0].serverSends({ op: "login", error_id: 0, sequence_epoch_ns: "42" });
  sockets[0].serverSends({ op: "records", records: [rec(3, 100)] });
  sockets[0].serverDrops();
  await tick(10);
  const ws2 = sockets[1];
  ws2.serverSends({ op: "login", error_id: 0, sequence_epoch_ns: "42" });
  assert.deepEqual(ws2.sent.slice(1), [
    { op: "resume", positions: { 3: 100 } },
    { op: "subscribe", order_book_ids: ["600519.XSHG"] },
    { op: "resume_start" },
  ]);
  ws2.serverDrops();
  await tick(10);
  const ws3 = sockets[2];
  ws3.serverSends({ op: "login", error_id: 0, sequence_epoch_ns: "43" });
  assert.deepEqual(ws3.sent.slice(1), [{ op: "subscribe", order_book_ids: ["600519.XSHG"] }]);
  assert.deepEqual(s.resumePositions, {});
  s.close();
});

test("expired ticket: fetch a new one and retry; revoked: stop", async () => {
  const { sockets, FakeWS } = harness();
  let n = 0;
  const errors = [];
  const s = new QuoteStream({
    url: "wss://x/", WebSocket: FakeWS, backoff: { initialMs: 1 },
    getTicket: async () => `T${++n}`, onError: (e) => errors.push(e),
  });
  s.start();
  await tick();
  sockets[0].serverSends({ op: "login", error_id: 21, error: "token expired" });
  await tick(10);
  assert.equal(sockets[1].sent[0].ticket, "T2");
  sockets[1].serverSends({ op: "login", error_id: 23, error: "token revoked" });
  await tick(10);
  assert.equal(s.currentState, "closed");
  assert.equal(sockets.length, 2);
  const fatal = errors.find((e) => e.fatal);
  assert.equal(fatal.errorId, 23);
});

test("max_conns is fatal; session_expiring triggers reauth with a fresh ticket", async () => {
  const { sockets, FakeWS } = harness();
  let n = 0;
  const s = new QuoteStream({ url: "wss://x/", WebSocket: FakeWS, getTicket: async () => `T${++n}` });
  s.start();
  await tick();
  sockets[0].serverSends({ op: "login", error_id: 0, sequence_epoch_ns: "1" });
  sockets[0].serverSends({ op: "session_expiring" });
  await tick();
  assert.deepEqual(sockets[0].sent.at(-1), { op: "reauth", ticket: "T2" });
  s.close();

  const h = harness();
  const errors = [];
  const s2 = new QuoteStream({ url: "wss://x/", WebSocket: h.FakeWS, getTicket: async () => "T", onError: (e) => errors.push(e) });
  s2.start();
  await tick();
  h.sockets[0].serverSends({ op: "login", error_id: 24, error: "too many connections" });
  await tick();
  assert.equal(s2.currentState, "closed");
  assert.equal(errors.at(-1).errorId, 24);
});
