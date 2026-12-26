// 复权因子：单次因子 ex_factor 与累计因子 ex_cum_factor（与 example/python/04_exfactor.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.ts";

{  // 一只股票的除权事件与因子
  show((await lf.get_ex_factor({ order_book_ids: "600000.XSHG" })).data);
}

{  // 限定窗口（含两端）：累计值不从窗口起点重置
  show((await lf.get_ex_factor({ order_book_ids: "600000.XSHG", start_date: "2023-07-01", end_date: "2023-07-31" })).data, 0);
}

{  // 混合市场：代码自带市场
  show((await lf.get_ex_factor({ order_book_ids: ["600000.XSHG", "AAPL.US"], start_date: "2023-01-01",
                                 end_date: "2023-12-31" })).data, 0);
}
