// 因子：alpha158 与 Barra CNE5 的日频因子暴露，因子名写全名（与 example/python/13_factors.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { selectColumns, show } from "./show.ts";

const short = (name: string) => name.split("/").pop()!;   // 列名只留因子名

{  // alpha158：库名展开为它的 158 个因子，每个因子一列
  const { data } = await lf.get_factor_exposure({ order_book_ids: ["600000.XSHG", "000001.XSHE"], factor_names: ["system/alpha158"],
                                                  start_date: "2026-08-27", end_date: "2026-09-10" });
  console.log(data.rows.length, data.columns.length);     // 列里含 order_book_id 与 date
  show(selectColumns(data, 8, short), 0);
}

{  // Barra CNE5：42 列（10 个风格、31 个行业、COUNTRY）；风格因子在当天全部 A 股上标准化
  const { data } = await lf.get_factor_exposure({ order_book_ids: ["600000.XSHG", "000001.XSHE"], factor_names: "system/barra-cne5",
                                                  start_date: "2026-09-01", end_date: "2026-09-10" });
  console.log(data.rows.length, data.columns.length);
  show(selectColumns(data, 8, short), 0);
}
