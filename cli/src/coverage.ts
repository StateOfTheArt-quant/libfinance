import type { CallResult } from "../../ts/src/http.js";
import { MARKETS } from "./catalog.js";
import { quotaOf, serviceWarnings } from "./call.js";
import { CliError, EXIT, usage } from "./errors.js";
import { stringify } from "./json.js";
import { print } from "./output.js";
import { type Deadline, request } from "./transport.js";
import type { Quota, Warning } from "./types.js";

const PARTS = { price: "get_price_coverage", calendar: "get_calendar_coverage" } as const;
const NOTES = [
  "price 按证券类型和交易所给出行情范围：end 是默认前复权价能查到的最后一天，可直接用作 end_date；raw_end 是不复权价的最后一天；adjust_cutoff 是复权因子的截止日。各市场、各交易所可能不同。",
  "calendar 是交易日历确认到的日期，包含未来；日历到某天，不代表行情也到那天。",
  "财务、因子等其他数据的更新日期不在此命令范围内。",
];

/** Exit code: 0, or the first failure's when some requests failed (what succeeded is still printed). */
export async function coverage(market: string | null, deadline: () => Deadline): Promise<number> {
  if (market !== null && !MARKETS.includes(market)) throw usage(`--market 只能是 ${MARKETS.join("、")}`);
  const limit = deadline();
  const wanted = (market ? [market] : MARKETS).flatMap((m) =>
    Object.entries(PARTS).map(([part, fn]) => ({ market: m, part, fn })));
  const answers: { market: string; part: string; fn: string; result?: CallResult<unknown>; error?: CliError }[] = await Promise.all(wanted.map(async (w) => {
    try {
      return { ...w, result: await request(w.fn, { market: w.market }, limit) };
    } catch (e) {
      return { ...w, error: e instanceof CliError ? e : new CliError(EXIT.internal, String(e)) };
    }
  }));

  const failures = answers.filter((a) => a.error);
  if (failures.length === answers.length) throw failures[0].error;
  const markets: Record<string, Record<string, unknown>> = {};
  const warnings: Warning[] = [];
  let version: string | null = null;
  let quota: Quota | null = null;
  for (const a of answers) {
    if (!a.result) continue;
    (markets[a.market] ??= {})[a.part] = a.result.data;
    for (const w of serviceWarnings(a.result)) if (!warnings.some((x) => x.message === w.message)) warnings.push(w);
    version ??= a.result.dataVersion;
    const q = quotaOf(a.result);
    if (q && (!quota || q.used_bytes > quota.used_bytes)) quota = q;
  }
  const failed = failures.map((a) => ({ market: a.market, function: a.fn, error: a.error }));
  await print(stringify({ type: "coverage", params: { market }, warnings, data_version: version, quota, markets, notes: NOTES, failed }));
  return failures.length ? failures[0].error!.exit : 0;
}
