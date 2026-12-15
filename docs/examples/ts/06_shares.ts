// 股本：发行股本、可流通股本与自由流通股本的逐日面板（与 docs/examples/python/06_shares.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.js";

{  // [get_shares.1] 一只股票的全部股本字段
  show((await lf.get_shares({ order_book_ids: "600000.XSHG" })).data);
}  // [/get_shares.1]

{  // [get_shares.2] 多只股票、限定窗口与字段
  show((await lf.get_shares({ order_book_ids: ["000001.XSHE", "600000.XSHG"], start_date: "2024-06-24",
                              end_date: "2024-06-28", fields: ["issued_shares", "tradable_shares"] })).data, 0);
}  // [/get_shares.2]

{  // [get_shares.3] 单日截面：开始日等于结束日
  show((await lf.get_shares({ order_book_ids: ["000001.XSHE", "600000.XSHG"], start_date: "2024-06-28",
                              end_date: "2024-06-28", fields: ["tradable_shares", "free_float_shares"] })).data, 0);
}  // [/get_shares.3]
