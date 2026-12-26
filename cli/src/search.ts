import { catalog, MARKETS, TYPES } from "./catalog.js";
import { usage } from "./errors.js";
import { stringify } from "./json.js";
import { print } from "./output.js";
import type { Deadline } from "./transport.js";
import type { Warning } from "./types.js";

const MAX_ROWS = 10;
const LEVELS = ["code_exact", "code", "name_exact", "name_prefix", "name_contains"] as const;
const COLUMNS = ["order_book_id", "name", "type", "market", "exchange"];

export interface SearchOptions {
  type: string | null;
  market: string | null;
  as_of: string | null;
}

/** Full-width to half-width, lower case, single spaces; names in Chinese without any ("张  裕Ａ" is 张裕a). */
export function normalize(text: string): string {
  const s = text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  return /\p{Script=Han}/u.test(s) ? s.replace(/ /g, "") : s;
}

/** How well a security matches (an index into LEVELS), or -1. */
function level(query: string, words: string[], code: string, name: string): number {
  if (code === query) return 0;
  if (code.slice(0, code.lastIndexOf(".")) === query) return 1;
  if (!name) return -1;
  if (name === query) return 2;
  if (name.startsWith(query)) return 3;
  return words.every((w) => name.includes(w)) ? 4 : -1;
}

export async function search(text: string, options: SearchOptions, deadline: () => Deadline): Promise<void> {
  const query = normalize(text);
  if (!query) throw usage("搜索内容不能为空", "如 `libfinance search 茅台`");
  if (options.type !== null && !TYPES.includes(options.type)) throw usage(`--type 只能是 ${TYPES.join("、")}`);
  if (options.market !== null && !MARKETS.includes(options.market)) throw usage(`--market 只能是 ${MARKETS.join("、")}`);

  const c = await catalog(options.as_of, deadline());
  const at = Object.fromEntries(c.table.columns.map((name, i) => [name, i]));
  const words = query.split(" ");
  const found: { level: number; type: number; row: unknown[] }[] = [];
  for (const r of c.table.rows) {
    if (options.type !== null && r[at.type] !== options.type) continue;
    if (options.market !== null && String(r[at.market]).toLowerCase() !== options.market) continue;
    const n = level(query, words, String(r[at.order_book_id]).toLowerCase(), normalize(String(r[at.name] ?? "")));
    if (n >= 0) found.push({ level: n, type: TYPES.indexOf(String(r[at.type])), row: COLUMNS.map((name) => r[at[name]] ?? null) });
  }
  const length = (row: unknown[]) => String(row[1] ?? "").length;
  found.sort((a, b) => a.level - b.level || a.type - b.type || length(a.row) - length(b.row) ||
                       (String(a.row[0]) < String(b.row[0]) ? -1 : 1));

  const warnings: Warning[] = [...c.warnings];
  for (const [type, message] of Object.entries(c.uncovered)) {
    if (options.type === null || options.type === type) {
      warnings.push({ code: "server_notice", message: `目录里没有当时的 ${type}：${message}` });
    }
  }
  if (!found.length) {
    warnings.push({ code: "empty", message: "没有匹配。A 股用中文简称（不是英文名），美股用英文名称或代码；" +
      "已退市或已更名的证券加 --as-of <当时的日期>；也可以换更短的关键词，或去掉 --type、--market" });
  } else if (found.length > 1 && found.filter((f) => f.level <= 2).length !== 1) {
    warnings.push({ code: "ambiguous", message: "有多个匹配，请根据用户意图选择；无法判断时向用户确认" });
  }
  if (found.length > MAX_ROWS) {
    warnings.push({ code: "more_matches", message: `共 ${found.length} 个匹配，只列出前 ${MAX_ROWS} 个；用更完整的名称，或加 --type、--market 缩小范围` });
  }
  await print(stringify({
    type: "search", query: text, params: options, warnings, data_version: c.data_version, total_matches: found.length,
    columns: [...COLUMNS, "match"], rows: found.slice(0, MAX_ROWS).map((f) => [...f.row, LEVELS[f.level]]),
  }));
}
