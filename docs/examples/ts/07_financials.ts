// 财务：季度报表的 point-in-time 视图与逐交易日的财务衍生指标（与 docs/examples/python/07_financials.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.js";

{  // [get_pit_financials_ex.1] 最新可见版本
  show((await lf.get_pit_financials_ex({ order_book_ids: "600000.XSHG", fields: ["total_operating_revenue", "net_income_parent"],
                                         start_quarter: "2024q1", end_quarter: "2024q3" })).data, 0);
}  // [/get_pit_financials_ex.1]

{  // [get_pit_financials_ex.2] as_of：只用截至那天已披露的信息
  show((await lf.get_pit_financials_ex({ order_book_ids: "600000.XSHG", fields: ["net_income_parent"], start_quarter: "2024q1",
                                         end_quarter: "2024q3", as_of: "2024-11-01", statements: "latest" })).data, 0);
}  // [/get_pit_financials_ex.2]

{  // [get_pit_financials_ex.3] statements="all"：当时可见的全部修订版本
  show((await lf.get_pit_financials_ex({ order_book_ids: ["600000.XSHG", "AAPL.US"], fields: ["net_income_parent"],
                                         start_quarter: "2024q1", end_quarter: "2024q3", as_of: "2024-11-01",
                                         statements: "all" })).data, 0);
}  // [/get_pit_financials_ex.3]

{  // [get_financial_metrics.1] 逐交易日的指标：在公告日跳变，其间持平
  show((await lf.get_financial_metrics({ order_book_ids: "600519.XSHG", fields: ["roe_lf", "revenue_ttm"],
                                         start_date: "2024-10-28", end_date: "2024-11-01" })).data, 0);
}  // [/get_financial_metrics.1]

{  // [get_financial_metrics.2] A 股与美股同一套公式；省略日期取最近一个交易日
  show((await lf.get_financial_metrics({ order_book_ids: ["600519.XSHG", "AAPL.US"],
                                         fields: ["net_profit_growth_lyr", "debt_to_assets_lf"] })).data, 0);
}  // [/get_financial_metrics.2]
