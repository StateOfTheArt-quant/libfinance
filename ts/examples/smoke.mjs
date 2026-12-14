// End-to-end check against a running deployment: data over HTTPS, then live quotes over wss.
//
//   npm run build
//   NODE_EXTRA_CA_CERTS=selfsigned-ca.pem node examples/smoke.mjs \
//       https://libfinance.tech:8443 wss://libfinance.tech:9443/
//
// Node >= 22 (global fetch and WebSocket). NODE_EXTRA_CA_CERTS only for a self-signed deployment.
import { LibfinanceClient, QuoteStream, rowsToObjects } from "../dist/index.js";

const [base = "https://libfinance.tech:8443", wsUrl = "wss://libfinance.tech:9443/"] = process.argv.slice(2);
const client = new LibfinanceClient({ baseUrl: base });

const ping = await client.ping();
console.log("ping: caller", ping.data.caller, "data_version", String(ping.data.data_version).slice(0, 20));

const bars = await client.get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-05" });
console.log("get_price:", bars.data.rows.length, "rows; first", rowsToObjects(bars.data)[0], "quota", bars.quota);

const arrow = await client.get_price({ order_book_ids: "600519.XSHG", start_date: "2026-12-01", end_date: "2026-12-05" }, { format: "arrow" });
console.log("get_price as Arrow:", arrow.data.byteLength, "bytes");

const days = await client.get_trading_calendar({ market: "cn" });
console.log("get_trading_calendar:", days.data.length, "days, last", days.data.at(-1));

let records = 0;
const stream = new QuoteStream({
  url: wsUrl,
  getTicket: async () => (await client.issue_quote_ticket()).data,
  subscribe: ["600519.XSHG", "000001.XSHE"],
  onStateChange: (s) => console.log("quotes:", s),
  onMessage: (m) => { if (m.op === "login") console.log("login ack: error_id", m.error_id, "max_subscriptions", m.max_subscriptions); },
  onRecords: (rs) => {
    records += rs.length;
    if (records === rs.length) console.log("first record:", rs[0].type, rs[0].order_book_id, "seq", rs[0].seq);
  },
  onError: (e) => console.log("quotes error:", e.message, e.fatal ? "(fatal)" : ""),
});
stream.start();
await new Promise((r) => setTimeout(r, 8000));
stream.close();
console.log("records received in 8 s:", records);
process.exit(records > 0 ? 0 : 1);
