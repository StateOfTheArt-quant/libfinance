// 公司行动：分红、拆股与送转、配股、分拆（与 docs/examples/python/05_corporate_actions.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.js";

{  // [get_dividends.1] 一只股票的全部分红事件
  show((await lf.get_dividends({ order_book_ids: "600000.XSHG" })).data);
}  // [/get_dividends.1]

{  // [get_dividends.2] 多只股票、限定日期与字段
  show((await lf.get_dividends({ order_book_ids: ["600000.XSHG", "000001.XSHE"], start_date: "2024-01-01",
                                 end_date: "2024-06-28", fields: ["ex_date", "cash_per_share"] })).data, 0);
}  // [/get_dividends.2]

{  // [get_dividends.3] as_of：只看截至那天已知的事件
  show((await lf.get_dividends({ order_book_ids: "600000.XSHG", start_date: "2024-01-01", end_date: "2024-06-28",
                                 fields: ["ex_date", "cash_per_share"], as_of: "2024-06-28" })).data, 0);
}  // [/get_dividends.3]

{  // [get_dividends.4] A 股与美股混在一批
  show((await lf.get_dividends({ order_book_ids: ["600000.XSHG", "AAPL.US"], start_date: "2024-01-01",
                                 end_date: "2024-12-31", fields: ["ex_date", "cash_per_share"] })).data, 0);
}  // [/get_dividends.4]

{  // [get_splits.1] 一只 A 股的全部拆股事件：ratio_from 股变为 ratio_to 股
  show((await lf.get_splits({ order_book_ids: "600000.XSHG" })).data, 0);
}  // [/get_splits.1]

{  // [get_splits.2] 拆股（美股）
  show((await lf.get_splits({ order_book_ids: "NVDA.US", start_date: "2024-01-01", end_date: "2024-12-31" })).data, 0);
}  // [/get_splits.2]

{  // [get_allotments.1] 一只股票的配股事件
  show((await lf.get_allotments({ order_book_ids: "600000.XSHG" })).data, 0);
}  // [/get_allotments.1]

{  // [get_allotments.2] 窗口内没有配股时返回空表
  show((await lf.get_allotments({ order_book_ids: "600000.XSHG", start_date: "2024-01-01", end_date: "2024-12-31" })).data, 0);
}  // [/get_allotments.2]

{  // [get_spinoffs.1] 美股分拆及其估值口径
  show((await lf.get_spinoffs({ order_book_ids: "MMM.US", start_date: "2024-01-01", end_date: "2024-12-31" })).data, 0);
}  // [/get_spinoffs.1]
