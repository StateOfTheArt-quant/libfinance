// 因子：qlib、alpha158 与 Barra CNE5（factors-daybar），因子名写全名（与 docs/examples/python/11_factors.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { selectColumns, show } from "./show.js";

{  // [list_factor_libraries.1] 因子库一览
  show((await lf.list_factor_libraries()).data, 0);
}  // [/list_factor_libraries.1]

{  // [list_factors.1] 一个库里的因子全名
  console.log((await lf.list_factors<string[]>({ library: "system/barra-cne5" })).data.slice(0, 12));
}  // [/list_factors.1]

{  // [get_factor_exposure.1] Barra CNE5 风格因子：库名展开为 42 列（10 个风格、31 个行业、COUNTRY）
  const { data: f } = await lf.get_factor_exposure({ order_book_ids: ["600000.XSHG", "000001.XSHE"],
                                                     factor_names: "system/barra-cne5",
                                                     start_date: "2026-09-07", end_date: "2026-09-10" });
  console.log(f.rows.length, f.columns.length);
  const first = selectColumns(f, 10, (c) => c.split("/").pop()!);
  show({ ...first, rows: first.rows.map((r) => r.map((v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v))) }, 0);
}  // [/get_factor_exposure.1]

{  // [get_factor_exposure.2] 原始描述符与标准化后的风格因子混在一次请求里
  show((await lf.get_factor_exposure({
    order_book_ids: ["600000.XSHG", "600519.XSHG"],
    factor_names: ["system/barra-cne5-descriptor/LNCAP", "system/barra-cne5/SIZE", "system/barra-cne5/BANKS"],
    start_date: "2026-09-10", end_date: "2026-09-10",
  })).data, 0);
}  // [/get_factor_exposure.2]

{  // [get_factor_exposure.3] universe：截面因子在给定的代码上重新标准化，时序因子不变
  const banks = ["600000.XSHG", "000001.XSHE", "601398.XSHG", "601288.XSHG", "600036.XSHG"];
  show((await lf.get_factor_exposure({
    order_book_ids: ["600000.XSHG", "000001.XSHE"],
    factor_names: ["system/barra-cne5/SIZE", "system/barra-cne5-descriptor/LNCAP"],
    start_date: "2026-09-10", end_date: "2026-09-10", universe: banks,
  })).data, 0);
}  // [/get_factor_exposure.3]

{  // [get_factor_exposure.4] alpha158：当天的截面
  show((await lf.get_factor_exposure({
    order_book_ids: ["600000.XSHG", "000001.XSHE", "600519.XSHG"],
    factor_names: ["system/alpha158/KMID", "system/alpha158/ROC5", "system/alpha158/STD20"],
    start_date: "2026-09-10", end_date: "2026-09-10",
  })).data, 0);
}  // [/get_factor_exposure.4]
