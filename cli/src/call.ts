import { usage } from "./errors.js";
import { asTable, checkTarget, saveResult, writeError } from "./files.js";
import { stringify } from "./json.js";
import { FUNCTIONS } from "./metadata.js";
import { print, render, shortParams, tablePreview } from "./output.js";
import { Deadline, isTable, request } from "./transport.js";
import type { CallResult } from "../../ts/src/http.js";
import type { FunctionInfo, Head, Quota, Warning } from "./types.js";

export function findFunction(name: string): FunctionInfo {
  if (Object.hasOwn(FUNCTIONS, name)) return FUNCTIONS[name];
  const near = Object.keys(FUNCTIONS).map((n) => ({ n, d: distance(name.toLowerCase(), n) }))
    .sort((a, b) => a.d - b.d).slice(0, 3).filter((x) => x.d <= Math.max(3, x.n.length / 3)).map((x) => x.n);
  throw usage(`没有函数 ${name}`, near.length ? `最接近的是：${near.join("、")}；用 \`libfinance list\` 查看全部`
                                               : "运行 `libfinance list` 查看全部函数");
}

function distance(a: string, b: string): number {   // Levenshtein
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export function parseArguments(text: string, fn: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = text.trim() ? JSON.parse(text) : {};
  } catch (e) {
    throw usage(`参数不是合法的 JSON：${(e as Error).message}`,
                `参数写成一个 JSON 对象，并用单引号包住；\`libfinance describe ${fn}\` 有示例`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw usage("参数必须是 JSON 对象，如 '{\"market\":\"cn\"}'", `运行 \`libfinance describe ${fn}\` 查看参数`);
  }
  return value as Record<string, unknown>;
}

/** The request with the contract's defaults filled in, in the contract's order. */
function withDefaults(info: FunctionInfo, args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of info.params) {
    if (p.name in args) out[p.name] = args[p.name];
    else if (!p.required) out[p.name] = p.default ?? null;
  }
  return { ...out, ...args };
}

export function quotaOf(result: CallResult<unknown>): Quota | null {
  return result.quota && { used_bytes: result.quota.usedBytes, limit_bytes: result.quota.limitBytes };
}

/** What the service itself says about an answer. */
export function serviceWarnings(result: CallResult<unknown>): Warning[] {
  const out: Warning[] = result.notices.map((message) => ({ code: "server_notice", message }));
  if (result.clamped) {
    out.push({ code: "clamped", message: `服务端收窄了请求范围，返回的数据比请求的少：${result.clamped}` });
  }
  const { usedBytes = 0, limitBytes = 0 } = result.quota ?? {};
  if (limitBytes > 0 && usedBytes >= limitBytes * 0.8) {
    out.push({ code: "quota_low", message: `今日流量额度已用 ${Math.floor((usedBytes / limitBytes) * 100)}%，北京时间次日 0 点重置` });
  }
  return out;
}

function isEmpty(data: unknown): boolean {
  if (data instanceof ArrayBuffer) return false;
  if (isTable(data)) return data.rows.length === 0;
  if (Array.isArray(data)) return data.length === 0;
  return data === null || (typeof data === "object" && Object.keys(data as object).length === 0);
}

/** Codes asked for that the answer has no row for. The service leaves them out, often without a notice. */
function missingCodes(args: Record<string, unknown>, data: unknown, notices: string[]): Warning[] {
  const asked = args.order_book_ids;
  if (!Array.isArray(asked) || asked.length < 2) return [];
  let present: Set<unknown>;
  if (isTable(data) && data.columns.includes("order_book_id")) {
    const at = data.columns.indexOf("order_book_id");
    present = new Set(data.rows.map((r) => r[at]));
  } else if (Array.isArray(data) && data.every((x) => x && typeof x === "object" && "order_book_id" in x)) {
    present = new Set(data.map((x) => (x as { order_book_id: unknown }).order_book_id));
  } else return [];
  const missing = [...new Set(asked)].filter((c) => !present.has(c) && !notices.some((n) => n.includes(String(c))));
  if (!missing.length) return [];
  const names = missing.slice(0, 10).join("、") + (missing.length > 10 ? "……" : "");
  return [{ code: "missing_codes", message: `请求的证券中有 ${missing.length} 个在结果里没有数据：${names}。` +
    "可能是代码无效、区间内未上市或已退市、区间内没有事件，或该市场不提供此数据" }];
}

export interface CallOptions {
  out?: string;
  force: boolean;
  full: boolean;
}

export async function call(fn: string, argText: string, options: CallOptions, deadline: () => Deadline): Promise<void> {
  const info = findFunction(fn);
  const args = parseArguments(argText, fn);
  const target = options.out === undefined ? null : await checkTarget(options.out, options.force);
  if (target?.format === "arrow" && !info.arrow) {
    throw usage(`${fn} 不返回表格，不能保存为 .arrow`, info.returns.kind === "value" ? "去掉 --out，直接读取输出" : "改用 .csv");
  }
  if (target?.format === "csv" && info.returns.kind === "value") {
    throw usage(`${fn} 返回的不是表格或列表，不能保存为 .csv`, "去掉 --out，直接读取输出");
  }

  const arrow = target?.format === "arrow";
  const result = await request(fn, args, deadline(), arrow ? "arrow-zstd" : "json");
  const { data } = result;
  const warnings = serviceWarnings(result);
  if (isEmpty(data)) {
    warnings.push({ code: "empty", message:
      "结果为空，不等于数值为 0。可能的原因：代码无效、区间内未上市或已退市、区间内没有事件、当时还没有披露，或该市场不提供此数据" });
  } else {
    warnings.push(...missingCodes(args, data, result.notices));
  }
  if (info.params.some((p) => p.name === "as_of") && (args.as_of ?? null) === null) {
    warnings.push({ code: "as_of_omitted", message: "没有传 as_of：返回的是当前状态或最新版本。用于回测或还原历史时点时应显式传入" });
  }
  const params = withDefaults(info, args);
  const head: Head = { type: "", function: fn, params: shortParams(params), warnings,
                       data_version: result.dataVersion, quota: quotaOf(result) };

  if (!target) return print(await render(head, data, params, options.full));

  if (!arrow && !asTable(data)) {   // instruments answers one code with an object
    throw usage(`${fn} 这次返回的是单个对象，不能保存为 .csv`, "去掉 --out，或把代码写成列表");
  }
  const rename = arrow && info.present?.rename ? { renamed_columns: info.present.rename } : {};
  const saved = await saveResult(target.path, data, { ...head, params }, rename, options.force)
    .catch((e) => { throw writeError(target.path, e); });
  const before = { ...head, type: "file", path: target.path, format: target.format, bytes: saved.bytes };
  return print(stringify(saved.table ? tablePreview(before, saved.table)
                                     : { ...before, total_rows: null, columns: null, ...rename }));
}
