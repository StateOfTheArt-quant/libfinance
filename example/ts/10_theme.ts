// 主题：证券所属主题、主题成分与主题权重（THS 主题）（与 example/python/10_theme.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show, showList } from "./show.ts";

{  // 证券当前所属的主题
  show((await lf.get_instrument_themes({ order_book_ids: ["600000.XSHG", "000001.XSHE"], source: "THS" })).data, 10);
}

{  // 一个主题的成分
  showList((await lf.get_theme_constituents<string[]>({ order_book_id: "300008.THS" })).data);
}

{  // 主题权重：由成分名单推出的等权
  show((await lf.get_theme_weights({ order_book_id: "300008.THS" })).data);
}
