# @stateoftheart-quant/libfinance

libfinance 的 TypeScript 客户端：数据函数走 HTTPS，实时行情走 WebSocket（wss）。零运行时依赖，浏览器、
Node（≥ 18；WebSocket 要 ≥ 22，或传入 `ws` 包）、Deno、Bun 通用。

接口说明（请求格式、Accept 协商、状态码、额度）见文档「HTTP 与 WebSocket 接口」
（`docs/source/zh/reference/http_api.rst`）。

```ts
import { get_price, QuoteStream, LibfinanceError, rowsToObjects } from "@stateoftheart-quant/libfinance";

// 和 Python 一样直接调函数：默认客户端在第一次调用时自动建好，连 https://libfinance.tech:8443

// 表格：默认 JSON {columns, rows}
const bars = await get_price({ order_book_ids: ["600519.XSHG"], start_date: "2026-12-01", end_date: "2026-12-05" });
rowsToObjects(bars.data);          // [{order_book_id, session_date, open, ...}]
bars.quota;                        // {usedBytes, limitBytes}：今日额度
bars.clamped;                      // 档位限制改写了参数时的说明，否则 null

// 表格：Arrow（apache-arrow 的 tableFromIPC 能读）
const arrow = await get_price({ order_book_ids: "600519.XSHG", start_date: "2026-01-01", end_date: "2026-12-05" },
                              { format: "arrow" });   // ArrayBuffer

// 错误
try { await get_price({ order_book_ids: "600519.XSHG" } as any); }
catch (e) { if (e instanceof LibfinanceError) console.log(e.status, e.code, e.kind, e.message, e.retryable); }

// 实时行情：登录、续期、断线重连与按 seq 续传都在 QuoteStream 里
// 默认连 wss://libfinance.tech:9443/，票据从默认客户端取
const stream = new QuoteStream({
  subscribe: ["600519.XSHG", "000001.XSHE"],
  onRecords: (records) => { for (const r of records) console.log(r.order_book_id, r.seq, r.data.last_price); },
  onError: (e) => { if (e.fatal) console.error("stopped:", e.message); },
});
stream.start();
```

## 连别的服务端

不设置时连生产环境 `https://libfinance.tech:8443` 与 `wss://libfinance.tech:9443/`。

| 方式 | 写法 |
|---|---|
| 环境变量（Node / Deno / Bun，第一次调用时读取） | `LIBFINANCE_HTTP_URL=http://127.0.0.1:8081 LIBFINANCE_WS_URL=ws://127.0.0.1:9001/ node app.js` |
| 代码里（浏览器只能这样） | `init_client({ baseUrl: "http://127.0.0.1:8081" })`，之后的调用都用它；也可传 `fetch`、`headers`、`timeoutMs` |
| 同时连多个服务端 | `new LibfinanceClient({ baseUrl })`，方法和函数一一对应；`new QuoteStream({ url, getTicket })` |

`get_client()` 返回默认客户端。

## QuoteStream 的规则

| 情况 | 处理 |
|---|---|
| 登录 error 21（票据过期）/ 22（密钥未知） | 取新票据重连（最多连续 3 次） |
| 登录 error 23（已吊销）/ 24（超过 max_conns） | 停止，`onError` 收到 `fatal` 错误 |
| `session_expiring` | 取新票据发 `reauth`，连接不断 |
| `session_closed`：revoked / expired | 停止 / 取新票据重连 |
| 断线 | 指数退避重连（500 ms 起，最多 30 s）；纪元（`sequence_epoch_ns`）没变就按 seq 续传，变了就重新订阅 |

## 开发

```bash
npm install
npm test                      # 生成 src/functions.ts、编译、单元测试
npm run check-gen             # functions.ts 是否与 ../contract/openapi.json 一致
NODE_EXTRA_CA_CERTS=selfsigned-ca.pem node examples/smoke.mjs https://libfinance.tech:8443 wss://libfinance.tech:9443/
```

`src/functions.ts`（`LibfinanceClient` 的方法）和 `src/api.ts`（默认客户端上的同名函数）由 `scripts/gen.mjs` 从 `../contract/openapi.json` 生成（后者由 `contract/openapi.py` 从
`contract.json` 生成），不要手改。服务端增删函数时：

```bash
python contract/openapi.py --fetch-capabilities https://libfinance.tech:8443   # 刷新 capabilities.json 与 openapi.json
cd ts && npm test
```
