// 实时快照：一次查询多只证券的最新行情（与 example/python/11_live_quote.py 一一对应）。
import * as lf from "@stateoftheart-quant/libfinance";

type Quote = { last_price: number; volume: number };

{  // 一次查询多只证券；还没有快照的为 null
  const { data } = await lf.get_last_quotes<Record<string, Quote | null>>({ order_book_ids: ["600000.XSHG", "000001.XSHE"] });
  for (const [code, quote] of Object.entries(data)) console.log(code, quote && [quote.last_price, quote.volume]);
}
