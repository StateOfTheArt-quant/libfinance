# conformance

同一组调用分别经 Python 客户端（`python/`，进程内，TCP）、C++ 客户端（`cpp/` 的 `libfinance-call`，TCP）、
TypeScript 客户端（`ts/dist`，经 `ts_call.mjs`，HTTP）、命令行工具（`cli/dist`，HTTP）与裸 HTTP（`POST /v1/<函数>`）发给**同一个服务端**，逐项比对：表格按列名与行、日期按 ISO 日、数值 1e-9 相对误差、
错误按类别与消息、告警（HTTP 为 `X-Libfinance-Notice` 头）按列表。另外核对 C++ 实现的函数与
`contract/contract.json` 的清单完全一致、TypeScript 客户端覆盖清单里的全部函数。

每个用户函数都是服务端的同名函数（contract 0.2.0 起）：参数检查、行序、数值类型与说明都由服务端给出，
客户端只做语言上的呈现（契约 `functions[].present`：列改名、索引、记录列表成表）。裸 HTTP 一侧由 `run.py` 按同样的
`present` 规则换成客户端的形状再比；TypeScript 客户端自己做这一步（生成的方法按 `x-libfinance-present` 整理），
按它交给用户的样子直接比——几方一致，是因为工作只在服务端做了一次。

两处按语言或时间放宽：超过 2^53 的整数按双精度比较（JavaScript 的数字是双精度）；实时行情的 `data_time`
不比（几方的调用之间它会刷新）。

```bash
LIBFINANCE_HOST=127.0.0.1 LIBFINANCE_PORT=8080 \
    python contract/conformance/run.py --call cpp/build/tools/libfinance-call --http http://127.0.0.1:8081 \
        --ts http://127.0.0.1:8081 --cli http://127.0.0.1:8081 [--cafile ca.pem] [--only get_price]
# --ts、--cli 前先在 ts/、cli/ 下 npm run build
```

命令行工具（2026-12-26，本地服务端 v0.1.34，contract 0.2.1）：79 个用例，Python ≡ CLI ≡ HTTP，**0 个不同**。

最近一次（2026-12-15，生产服务端 v0.1.32，contract 0.2.0）：79 个用例（含参数错误、越界、未知代码等），
Python ≡ C++ ≡ TypeScript ≡ HTTP，**0 个不同**。（2026-12-14，本地服务端：Python ≡ C++ ≡ HTTP，0 个不同。）改动之前（服务端 v0.1.31）Python 与 HTTP 有 49 个不同。
