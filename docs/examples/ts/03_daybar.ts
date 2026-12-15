// 日频行情：股票与指数、字段、复权方式与查询窗口（与 docs/examples/python/03_daybar.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.js";

type Coverage = Record<string, Record<string, { start: string; end: string }>>;

{  // [get_price.1] 单只股票的收盘价与成交量（默认前复权）
  show((await lf.get_price({ order_book_ids: "000001.XSHE", start_date: "2024-03-01", end_date: "2024-03-11",
                             fields: ["close", "volume"] })).data, 0);
}  // [/get_price.1]

{  // [get_price.2] 股票与指数混在一批
  show((await lf.get_price({ order_book_ids: ["000001.XSHE", "000300.XSHG"], start_date: "2024-03-01",
                             end_date: "2024-03-05", fields: ["open", "high", "low", "close"] })).data, 0);
}  // [/get_price.2]

{  // [get_price.3] 复权方式：不复权、前复权、后复权
  for (const adjust_type of ["none", "pre", "post"]) {
    console.log(adjust_type);
    show((await lf.get_price({ order_book_ids: "600519.XSHG", start_date: "2024-03-01", end_date: "2024-03-05",
                               fields: ["close", "volume"], adjust_type })).data, 0);
  }
}  // [/get_price.3]

{  // [get_price.4] 排除停牌日
  show((await lf.get_price({ order_book_ids: "000001.XSHE", start_date: "2024-03-01", end_date: "2024-03-11",
                             fields: ["close"], skip_suspended: true })).data, 0);
}  // [/get_price.4]

{  // [get_price.5] 美股：代码自带市场
  show((await lf.get_price({ order_book_ids: ["AAPL.US", "NVDA.US"], start_date: "2026-03-02", end_date: "2026-03-04",
                             fields: ["close", "volume"] })).data, 0);
}  // [/get_price.5]

{  // [get_price_coverage.1] 行情覆盖到哪天：按证券类型与交易所给出
  show((await lf.get_price_coverage<Coverage>({ market: "cn" })).data.stock);
}  // [/get_price_coverage.1]

{  // [get_price_coverage.2] 最近 5 个有行情的交易日：以覆盖上界为终点
  const end = (await lf.get_price_coverage<Coverage>({ market: "cn" })).data.stock.XSHE.end;
  const { data: dates } = await lf.get_n_trading_dates_until({ date: end, n: 5, market: "cn" });
  show((await lf.get_price({ order_book_ids: "000001.XSHE", start_date: dates[0], end_date: dates[dates.length - 1],
                             fields: ["close"] })).data, 0);
}  // [/get_price_coverage.2]
