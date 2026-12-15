// 行业：证券所属行业、行业成分与行业权重（与 docs/examples/python/08_industry.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show, showList } from "./show.js";

{  // [get_instrument_industry.1] 申万一级行业
  show((await lf.get_instrument_industry({ order_book_ids: ["000001.XSHE", "600000.XSHG"], source: "SW", level: 1,
                                           as_of: "2024-06-28" })).data, 0);
}  // [/get_instrument_industry.1]

{  // [get_instrument_industry.2] 省略 source 与 level：全部分类体系、全部层级
  show((await lf.get_instrument_industry({ order_book_ids: "600000.XSHG", as_of: "2024-06-28" })).data, 0);
}  // [/get_instrument_industry.2]

{  // [get_industry_constituents.1] 申万银行业（480000.SW）的成分
  showList((await lf.get_industry_constituents<string[]>({ order_book_id: "480000.SW", as_of: "2024-06-28" })).data);
}  // [/get_industry_constituents.1]

{  // [get_industry_weights.1] 行业成分的权重与 methodology
  show((await lf.get_industry_weights({ order_book_id: "480000.SW", as_of: "2024-06-28" })).data);
}  // [/get_industry_weights.1]
