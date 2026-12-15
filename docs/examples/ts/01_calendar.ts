// 交易日历：A 股与美股的交易日、日期偏移与日历覆盖范围（与 docs/examples/python/01_calendar.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";
import { show } from "./show.js";

{  // [get_calendar_coverage.1] A 股日历确认到哪天（不是行情更新到哪天）
  show((await lf.get_calendar_coverage({ market: "cn" })).data);
}  // [/get_calendar_coverage.1]

{  // [get_calendar_coverage.2] 美股日历的覆盖范围
  show((await lf.get_calendar_coverage({ market: "us" })).data);
}  // [/get_calendar_coverage.2]

{  // [get_all_trading_dates.1] 当前日历包含的全部交易日
  const { data: dates } = await lf.get_all_trading_dates({ market: "cn" });
  console.log(dates.length, dates[0].slice(0, 10), dates[dates.length - 1].slice(0, 10));
}  // [/get_all_trading_dates.1]

{  // [get_trading_dates.1] 区间内的 A 股交易日
  show((await lf.get_trading_dates({ start_date: "2024-01-01", end_date: "2024-01-31", market: "cn" })).data);
}  // [/get_trading_dates.1]

{  // [get_trading_dates.2] 同一区间换成美股，交易日不同
  show((await lf.get_trading_dates({ start_date: "2024-01-01", end_date: "2024-01-31", market: "us" })).data);
}  // [/get_trading_dates.2]

{  // [is_trading_date.1] 周一开市
  show((await lf.is_trading_date({ date: "2024-01-08", market: "cn" })).data);
}  // [/is_trading_date.1]

{  // [is_trading_date.2] 周日休市
  show((await lf.is_trading_date({ date: "2024-01-07", market: "cn" })).data);
}  // [/is_trading_date.2]

{  // [get_previous_trading_date.1] 严格早于输入日的上一个交易日
  show((await lf.get_previous_trading_date({ date: "2024-01-08" })).data);
}  // [/get_previous_trading_date.1]

{  // [get_previous_trading_date.2] n=3：往前第三个交易日，不是减三天
  show((await lf.get_previous_trading_date({ date: "2024-01-08", n: 3 })).data);
}  // [/get_previous_trading_date.2]

{  // [get_next_trading_date.1] 严格晚于输入日的下一个交易日
  show((await lf.get_next_trading_date({ date: "2024-01-05" })).data);
}  // [/get_next_trading_date.1]

{  // [get_next_trading_date.2] n=3：往后第三个交易日
  show((await lf.get_next_trading_date({ date: "2024-01-05", n: 3 })).data);
}  // [/get_next_trading_date.2]

{  // [get_n_trading_dates_until.1] 截至周一（含）的最近 5 个交易日
  show((await lf.get_n_trading_dates_until({ date: "2024-01-08", n: 5 })).data);
}  // [/get_n_trading_dates_until.1]

{  // [get_n_trading_dates_until.2] 截至周日：从此前最近的交易日往回数
  show((await lf.get_n_trading_dates_until({ date: "2024-01-07", n: 5 })).data);
}  // [/get_n_trading_dates_until.2]

{  // [count_trading_dates.1] 只要样本数时直接计数
  show((await lf.count_trading_dates({ start_date: "2024-01-01", end_date: "2024-01-31", market: "cn" })).data);
}  // [/count_trading_dates.1]
