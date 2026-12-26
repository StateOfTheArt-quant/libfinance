// 实时订阅：按 order_book_id 订阅，Ctrl+C 退出（对应 example/python/12_live_subscription.py）。
//
// 不需要登录：QuoteStream 自动取行情票据、到期前续期、断线重连并重放订阅。
// 需要 Node >= 22（自带 WebSocket）。
import { QuoteStream } from "@stateoftheart-quant/libfinance";

let count = 0;

const stream = new QuoteStream({
  subscribe: ["600519.XSHG", "000001.XSHE"],   // 贵州茅台、平安银行；一次订阅可混合交易所
  onStateChange: (state) => console.log("[client]", state),
  onRecords: (records) => {
    for (const { type, order_book_id, data } of records) {
      if (type !== "quote") continue;
      count += 1;
      console.log(`[${count}] ${order_book_id}  last=${data.last_price}  vol=${data.volume}`);
    }
  },
  // fatal：不会再重连（票据被吊销、连接数超限）；其余错误会自动重连
  onError: (error) => console.error("[client]", error.message, error.fatal ? "（已停止）" : "（自动重连）"),
});

process.once("SIGINT", () => {
  stream.close();
  console.log(`\n[client] total quotes: ${count}`);
  process.exit(0);
});

stream.start();
