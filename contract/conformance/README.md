# conformance

同一组调用分别经 Python 客户端（`python/`，进程内，TCP）、C++ 客户端（`cpp/` 的 `libfinance-call`，TCP）与
HTTP（`POST /v1/<函数>`）发给**同一个服务端**，逐项比对：表格按列名与行、日期按 ISO 日、数值 1e-9 相对误差、
错误按类别与消息、告警（HTTP 为 `X-Libfinance-Notice` 头）按列表。另外核对 C++ 实现的函数与
`contract/contract.json` 的清单完全一致。

每个用户函数都是服务端的同名函数（contract 0.2.0 起）：参数检查、行序、数值类型与说明都由服务端给出，
客户端只做语言上的呈现（契约 `functions[].present`：列改名、索引、记录列表成表）。HTTP 一侧按同样的
`present` 规则换成客户端的形状再比——三方一致，是因为工作只在服务端做了一次。

```bash
LIBFINANCE_HOST=127.0.0.1 LIBFINANCE_PORT=8080 \
    python contract/conformance/run.py --call cpp/build/tools/libfinance-call --http http://127.0.0.1:8081 \
        [--only get_price]
```

最近一次（2026-12-14，本地服务端 m8/server-functions，contract 0.2.0）：79 个用例（含参数错误、越界、
未知代码等），Python ≡ C++ ≡ HTTP，**0 个不同**。改动之前（服务端 v0.1.31）Python 与 HTTP 有 49 个不同。
