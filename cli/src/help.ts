const GLOBAL = `全局选项：
  --timeout <秒>   从发请求到读完应答的总时限，默认 60
  --help, -h       显示帮助
  --version        显示版本`;

export const HELP = `libfinance：在命令行查询 A 股、美股的行情、财务、指数成分、行业、公司行动和因子

用法：libfinance <命令> [参数] [选项]

  search <名称或代码>          用公司名、指数名或代码查 order_book_id
  list                         列出可调用的函数
  describe <函数>              查看参数、类型、默认值、可选值和返回说明
  call <函数> ['<JSON>'|-]     调用函数
  coverage                     行情、复权因子和交易日历的覆盖范围
  guide                        输出给 Agent 的使用说明

示例：
  libfinance search 茅台
  libfinance describe get_price
  libfinance call get_price '{"order_book_ids":["600519.XSHG"],"start_date":"2026-12-01","end_date":"2026-12-04"}'

${GLOBAL}

成功时 stdout 是一个 JSON；失败时退出码非零，stderr 是一行 JSON 错误，先看其中的 hint。
退出码：1 内部错误，2 需要修改请求，3 权限不足，4 今日额度用尽，5 可稍后重试。
服务地址用环境变量 LIBFINANCE_HTTP_URL 修改，默认 https://libfinance.tech:8443。

给 Agent 使用时，运行 \`libfinance guide\` 查看说明，并写进项目的 CLAUDE.md 或 AGENTS.md。
`;

export const COMMAND_HELP: Record<string, string> = {
  search: `用法：libfinance search <名称或代码> [--type <类型>] [--market cn|us] [--as-of <日期>]

用公司名、指数名或代码查 order_book_id。A 股是中文简称，美股是英文名称。最多列出 10 个匹配。

  --type <类型>     stock 股票、index 指数、industry 行业、theme 主题
  --market cn|us    只查一个市场
  --as-of <日期>    查当时的目录，用于已退市或已更名的证券

示例：
  libfinance search 茅台
  libfinance search apple --market us
  libfinance search 沪深300 --type index
  libfinance search 海通证券 --as-of 2022-09-20

证券目录缓存在 ~/.cache/libfinance/，数据版本变化后自动更新。
`,
  list: `用法：libfinance list

列出可调用的函数、一句话说明和分组，不联网。

示例：
  libfinance list
`,
  describe: `用法：libfinance describe <函数>

查看函数的参数、类型、默认值、可选值、返回说明和示例，不联网。

示例：
  libfinance describe get_price
`,
  call: `用法：libfinance call <函数> ['<JSON 对象>' | -] [--out <文件>] [--force] [--full]

调用函数。参数是一个 JSON 对象，省略时为 {}，写 - 时从 stdin 读取。

  --out <文件>   把完整结果存为 .csv 或 .arrow，旁边另写 <文件>.meta.json
  --force        覆盖已存在的文件
  --full         结果很大时也把完整 JSON 写到 stdout，供脚本使用

结果超过 10000 个字符时，完整数据自动存到临时文件，stdout 只给预览（type 为 preview，路径在 saved_to）。

示例：
  libfinance call get_price '{"order_book_ids":["600519.XSHG"],"start_date":"2026-12-01","end_date":"2026-12-04"}'
  libfinance call get_price - < args.json
  libfinance call get_price '{...}' --out price.csv

.arrow 是 Arrow IPC stream 格式，用 pyarrow.ipc.open_stream 或 polars.read_ipc_stream 读取；
列名是服务端原表的，与 JSON、CSV 可能不同（如 get_price 是 session_date，不是 datetime），见结果里的 renamed_columns。
`,
  coverage: `用法：libfinance coverage [--market cn|us]

查看日线行情、复权因子和交易日历覆盖到哪一天。日历包含未来，不代表行情也到那天。
财务、因子等其他数据的更新日期不在此命令范围内。

  --market cn|us   只查一个市场

示例：
  libfinance coverage
  libfinance coverage --market cn
`,
  guide: `用法：libfinance guide

输出给 Agent 的使用说明（Markdown），不联网。升级后请重新生成。

示例：
  libfinance guide >> CLAUDE.md
  libfinance guide >> AGENTS.md
`,
};
for (const [name, text] of Object.entries(COMMAND_HELP)) COMMAND_HELP[name] = `${text}\n${GLOBAL}\n`;
