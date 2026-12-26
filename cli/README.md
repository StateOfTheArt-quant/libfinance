# @stateoftheart-quant/libfinance-cli

libfinance 的命令行工具 `libfinance`，供 AI Agent 和脚本查询 A 股、美股的行情、财务、指数成分、行业、公司行动和因子。
不需要写代码：搜代码、查函数、取数都是一条命令，结果是 JSON 或 CSV / Arrow 文件。

需要 Node ≥ 18.3，没有其他依赖。

## 在 Agent 中使用

分三步：装程序、放行权限、写入指令。

### 1. 装程序

目前从本仓库打包安装：

```bash
cd cli && npm ci && npm pack
npm install -g ./stateoftheart-quant-libfinance-cli-<版本>.tgz

# 检查
libfinance --version
libfinance describe get_price
```

发布到 npm 之后，改用 `npm install -g @stateoftheart-quant/libfinance-cli`；
`npx -y @stateoftheart-quant/libfinance-cli list` 可以免安装试用。

### 2. 放行权限

Claude Code 默认在执行命令前询问。在项目的 `.claude/settings.json` 中加入：

```json
{
  "permissions": {
    "allow": [
      "Bash(libfinance *)",
      "Read(//tmp/libfinance-*/**)"
    ]
  }
}
```

- `Bash(libfinance *)` 里的空格不能省。它同时放行了 `--out` 写文件和 `--force` 覆盖文件，请自行决定是否采用。
- `Read` 一条用于读取自动保存的大结果。这些文件在系统临时目录，不在项目里，没有这条规则时 Agent 会被询问或拒绝。
  上面是 Linux 的写法。macOS 的临时目录是 `$TMPDIR`（在 `/var/folders/` 下，实际位置是 `/private/var/folders/`），
  换成 `"Read(//var/folders/**/libfinance-*/**)"` 和 `"Read(//private/var/folders/**/libfinance-*/**)"`；
  macOS 的写法依据[权限文档](https://code.claude.com/docs/en/permissions)，尚未实测。
- 项目设置在你信任该目录之后才生效：先在那里交互式运行一次 `claude` 并确认。

### 3. 写入指令

在你自己的项目里运行：

```bash
libfinance guide >> CLAUDE.md      # Claude Code
libfinance guide >> AGENTS.md      # 使用 AGENTS.md 的其他 Agent
```

内容见 [AGENT.md](https://github.com/StateOfTheArt-quant/libfinance/blob/main/cli/AGENT.md)。升级 `libfinance` 后，删掉旧的一段再重新生成。

## 命令

| 命令 | 作用 |
| --- | --- |
| `libfinance search <名称或代码>` | 用公司名、指数名或代码查 `order_book_id`；`--type`、`--market`、`--as-of` 缩小范围 |
| `libfinance list` | 列出可调用的函数，不联网 |
| `libfinance describe <函数>` | 查看参数、类型、默认值、可选值、返回列和示例，不联网 |
| `libfinance call <函数> ['<JSON>'\|-]` | 调用函数；`-` 表示从 stdin 读取参数 |
| `libfinance coverage` | 行情、复权因子和交易日历覆盖到哪一天；`--market cn\|us` 只查一个市场 |
| `libfinance guide` | 输出给 Agent 的使用说明，不联网 |

```bash
libfinance search 茅台
libfinance search 海通证券 --as-of 2022-09-20          # 已退市或已更名的证券，查当时的目录
libfinance call get_price '{"order_book_ids":["600519.XSHG"],"start_date":"2026-12-01","end_date":"2026-12-04"}'
libfinance call get_price - < args.json
libfinance call get_price - --out price.csv < args.json
```

`--timeout <秒>` 是从发请求到读完应答的总时限，默认 60。每个命令的说明见 `libfinance <命令> --help`。

`search` 的证券目录缓存在 `~/.cache/libfinance/`，数据版本变化后自动更新。

## 输出

成功时 stdout 是一个 JSON，stderr 为空；失败时 stdout 为空，stderr 是一行 JSON 错误，退出码非零。
（`coverage` 只有一部分失败时例外：成功的部分照常输出，失败的列在 `failed`，退出码非零。）

`call` 的结果都有这些字段：

| 字段 | 内容 |
| --- | --- |
| `type` | `table`、`list`、`value`、`preview` 或 `file` |
| `function` | 函数名 |
| `params` | 本次的参数，包括默认值；超过 10 项的列表缩写为 `{"count","first"}` |
| `warnings` | `[{"code","message"}]`：影响结论的提示，没有时为 `[]` |
| `data_version` | 数据版本 |
| `quota` | 今日流量额度 `{"used_bytes","limit_bytes"}` |

然后是数据：

| `type` | 数据字段 |
| --- | --- |
| `table` | `total_rows`、`columns`、`rows` |
| `list` | `total_items`、`items` |
| `value` | `value` |
| `preview` | 结果超过 10 000 个字符：`head`、`tail` 是开头和结尾，**完整数据在 `saved_to`** 指向的文件里（表格和列表为 CSV，其他为 JSON） |
| `file` | 用了 `--out`：`path`、`format`、`bytes`、`total_rows`、`columns`，CSV 另有 `head`、`tail` |

脚本要完整 JSON 时加 `--full`，结果再大也写到 stdout。缺失值为 `null`，在 CSV 里是空。

`warnings` 的代码：

| code | 含义 |
| --- | --- |
| `server_notice` | 服务端的提示原文 |
| `clamped` | 服务端收窄了请求范围，返回的比请求的少 |
| `empty` | 结果为空 |
| `missing_codes` | 请求的证券中有一部分在结果里没有数据 |
| `as_of_omitted` | 函数支持 `as_of` 但没有传，返回的是当前状态或最新版本 |
| `quota_low` | 今日额度已用 80% 以上 |
| `save_failed` | 大结果没能存成文件，已直接输出 |
| `ambiguous`、`more_matches`、`stale_catalog` | `search`：有多个匹配；匹配太多没列全；目录可能不是最新 |

### 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 1 | 内部错误：服务端错误、写文件失败、收到的不是 libfinance 的应答 |
| 2 | 需要修改请求：命令写错、参数不对、超出覆盖范围、结果太大 |
| 3 | 权限不足 |
| 4 | 今日额度用尽，北京时间次日 0 点重置 |
| 5 | 可稍后重试：请求过快、服务暂时不可用、网络错误、超时 |

错误的格式是 `{"error":{"message","hint","status","code","kind","reason","retryable","retry_after"}}`，`hint` 是建议的下一步。

## 保存为文件

`--out` 支持 `.csv` 和 `.arrow`，旁边另写 `<文件>.meta.json`，记录函数、完整参数、提示和数据版本。文件已存在时报错，加 `--force` 才覆盖。

CSV 与 JSON 一样最多 100 000 行，更大的结果用 `.arrow`。`.arrow` 有两点要注意：

- 它是 **Arrow IPC stream** 格式：

  ```python
  import pyarrow as pa
  with open("price.arrow", "rb") as f:
      table = pa.ipc.open_stream(f).read_all()

  import polars as pl
  df = pl.read_ipc_stream("price.arrow")
  ```

- 列名是服务端原表的，与 JSON、CSV 可能不同，例如 `get_price` 是 `session_date` 而不是 `datetime`。
  改名的列列在结果的 `renamed_columns` 里（原表列名 → JSON、CSV 列名）。

## 网络

服务地址默认 `https://libfinance.tech:8443`，用环境变量 `LIBFINANCE_HTTP_URL` 修改。

Node 默认不使用 `HTTPS_PROXY`。需要走代理时，在 Node ≥ 22.21 或 ≥ 24 上设置：

```bash
export NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://<代理地址>
```

## 开发

```bash
cd cli
npm ci
npm test                 # 生成、类型检查、构建，然后对本地模拟服务器测试 dist/libfinance.mjs
npm run check-gen        # src/metadata.ts 与契约一致
npm run check-version    # package.json 与仓库的 VERSION 一致
e2e/run.sh               # 让 Claude Code 用装好的命令回答问题；要用模型用量和数据服务
```

`src/metadata.ts` 由 `scripts/gen.mjs` 从 `contract/` 生成，不要手改。`test/interface.json` 记录命令、选项、函数和输出字段；
有意改动时用 `UPDATE_INTERFACE=1 npm test` 更新并检查差异。
