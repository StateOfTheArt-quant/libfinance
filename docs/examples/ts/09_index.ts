// 指数：证券所属指数、指数成分与指数权重（与 docs/examples/python/09_index.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { column, show, showList } from "./show.js";

{  // [get_instrument_indices.1] 一只 A 股、一只美股所属的指数
  show((await lf.get_instrument_indices({ order_book_ids: ["600000.XSHG", "AAPL.US"], as_of: "2024-06-28" })).data, 10);
}  // [/get_instrument_indices.1]

{  // [get_instrument_indices.2] 只看中证指数公司（CSI）发布的指数
  show((await lf.get_instrument_indices({ order_book_ids: "600000.XSHG", source: "CSI", as_of: "2024-06-28" })).data, 0);
}  // [/get_instrument_indices.2]

{  // [get_index_constituents.1] 沪深 300 在 2024-06-28 的成分
  showList((await lf.get_index_constituents<string[]>({ order_book_id: "000300.XSHG", as_of: "2024-06-28" })).data);
}  // [/get_index_constituents.1]

{  // [get_index_constituents.2] 省略 as_of：已确认的最新成分
  showList((await lf.get_index_constituents<string[]>({ order_book_id: "SPX.US" })).data);
}  // [/get_index_constituents.2]

{  // [get_index_weights.1] 成分权重与 methodology；非月末日按复权收益率漂移
  const { data: weights } = await lf.get_index_weights({ order_book_id: "000300.XSHG", as_of: "2024-06-28" });
  show(weights);
  console.log(column<number>(weights, "weight").reduce((a, b) => a + (b ?? 0), 0));
}  // [/get_index_weights.1]
