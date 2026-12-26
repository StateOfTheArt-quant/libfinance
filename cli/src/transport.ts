// One call to the service through the ts/ client: the client builds the request, reads the headers, parses the
// error and applies the contract's `present` rules. What is added here, through the `fetch` it is given:
//   - the body is read inside that fetch, so one deadline covers the whole exchange (the client stops its own
//     timer once the headers are in) and a connection cut in the middle of the body is a network error;
//   - numbers keep their source text (json.ts);
//   - an answer that is not libfinance's (a proxy's HTML page) is told apart from an answer that is.
import { LibfinanceClient } from "../../ts/src/functions.js";
import { LibfinanceError, type CallResult, type Format } from "../../ts/src/http.js";
import { CliError, EXIT } from "./errors.js";
import { parse } from "./json.js";
import { FUNCTIONS } from "./metadata.js";

const MAX_RETRIES = 2;
const MAX_WAIT_SECONDS = 10;

/** The time limit of one command, retries included. */
export class Deadline {
  private readonly controller = new AbortController();
  private readonly end: number;
  private readonly timer: NodeJS.Timeout;

  constructor(readonly seconds: number) {
    this.end = Date.now() + seconds * 1000;
    this.timer = setTimeout(() => this.controller.abort(), seconds * 1000);
  }
  get signal() { return this.controller.signal; }
  get passed() { return this.controller.signal.aborted; }
  allows(waitSeconds: number) { return Date.now() + waitSeconds * 1000 < this.end; }
  clear() { clearTimeout(this.timer); }
}

interface Seen {
  cause?: unknown;
  notices: string[];
  foreign?: boolean;
}

class NotLibfinance extends Error {}

function decodeNotices(headers: Headers): string[] {
  return (headers.get("x-libfinance-notice") ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch { return s; }
  });
}

/** The answer, read to its end. */
function readingFetch(seen: Seen): typeof fetch {
  return async (url, init) => {
    let resp: Response;
    let bytes: ArrayBuffer;
    try {
      resp = await fetch(url, init);
      bytes = await resp.arrayBuffer();
    } catch (e) {
      seen.cause = e;
      throw e;
    }
    seen.notices = decodeNotices(resp.headers);
    const text = () => new TextDecoder().decode(bytes);
    const json = () => {
      try { return parse(text()); } catch { throw new NotLibfinance(); }
    };
    if (!resp.ok) {
      try {
        const body = json() as { message?: unknown } | null;
        seen.foreign = typeof body?.message !== "string";
      } catch { seen.foreign = true; }
    }
    return { ok: resp.ok, status: resp.status, statusText: resp.statusText, headers: resp.headers,
             arrayBuffer: async () => bytes, text: async () => text(), json: async () => json() } as Response;
  };
}

function networkReason(cause: unknown): string {
  const inner = (cause as { cause?: { code?: string; message?: string } })?.cause;
  return inner?.code ?? inner?.message ?? String((cause as Error)?.message ?? cause);
}

function foreign(fn: string, baseUrl: string, status: number): CliError {
  const retry = status === 429 || status === 503;
  return new CliError(retry ? EXIT.retry : EXIT.internal,
    `${fn}: ${baseUrl} 返回的不是 libfinance 的应答（HTTP ${status}）`,
    { status, retryable: retry, hint: "检查代理、网络或环境变量 LIBFINANCE_HTTP_URL；可能是代理或网关返回了自己的页面" });
}

function hintFor(fn: string, e: LibfinanceError, notices: string[]): string | null {
  const kind = e.kind ?? "";
  if (/Coverage/.test(kind)) {
    return [...notices, "运行 `libfinance coverage` 查看行情和日历的覆盖范围，把日期改到范围内"].join(" ");
  }
  if (/UnknownInstrument|OrderBookId/.test(kind)) return "先运行 `libfinance search <名称或代码>` 找到正确的代码";
  if (e.status === 413) {
    const arrow = FUNCTIONS[fn]?.arrow && e.reason !== "response_too_large";
    return "缩小证券、日期或字段的范围" + (arrow ? "，或改用 `--out 文件.arrow`（不受 JSON 100000 行的限制）" : "");
  }
  if (e.reason === "daily_bytes") return "今日流量额度已用尽，北京时间次日 0 点重置；不要重试";
  if (e.status === 404) return "服务端没有这个函数，可能版本较旧；运行 `libfinance list` 查看其他函数";
  if (e.status === 401 || e.status === 403) return "没有权限或该 IP 被限制，重试无效";
  if (e.status === 400) return `运行 \`libfinance describe ${fn}\` 查看参数`;
  return null;
}

function toCliError(fn: string, e: unknown, seen: Seen, baseUrl: string, deadline: Deadline): CliError {
  if (e instanceof NotLibfinance) return foreign(fn, baseUrl, 200);
  if (!(e instanceof LibfinanceError)) return new CliError(EXIT.internal, `${fn}: ${String((e as Error)?.message ?? e)}`);
  if (e.status === 0) {
    return deadline.passed
      ? new CliError(EXIT.retry, `${fn}: 超过 ${deadline.seconds} 秒仍未收完应答`,
          { retryable: true, hint: "缩小请求范围，或用 --timeout 加长时限" })
      : new CliError(EXIT.retry, `${fn}: 网络错误：${networkReason(seen.cause)}`,
          { retryable: true, hint: "检查网络、代理或环境变量 LIBFINANCE_HTTP_URL" });
  }
  if (seen.foreign) return foreign(fn, baseUrl, e.status);
  const exit = e.status === 429 ? (e.reason === "daily_bytes" ? EXIT.quota : EXIT.retry)
    : e.status === 503 ? EXIT.retry
    : e.status === 401 || e.status === 403 ? EXIT.permission
    : [400, 404, 406, 413, 415].includes(e.status) ? EXIT.request
    : EXIT.internal;
  return new CliError(exit, (e.body as { message: string }).message, {
    hint: hintFor(fn, e, seen.notices), status: e.status, code: e.code, kind: e.kind, reason: e.reason,
    retryable: exit === EXIT.retry, retry_after: e.retryAfter,
  });
}

/** Call a function by its wire name; its answer is in the clients' shape. */
export async function request(fn: string, args: Record<string, unknown>, deadline: Deadline,
                              format: Format = "json"): Promise<CallResult<unknown>> {
  for (let attempt = 0; ; attempt++) {
    const seen: Seen = { notices: [] };
    const client = new LibfinanceClient({ fetch: readingFetch(seen), timeoutMs: 0 });
    const method = (client as unknown as Record<string, (a: object, o: object) => Promise<CallResult<unknown>>>)[fn.replace(/\./g, "_")];
    try {
      const result = await method.call(client, args, { format, signal: deadline.signal });
      const isBytes = result.data instanceof ArrayBuffer;
      const wantsTable = FUNCTIONS[fn].returns.kind === "table" && result.data !== null;
      if (isBytes !== (format !== "json") || (wantsTable && !isBytes && !isTable(result.data))) throw new NotLibfinance();
      return result;
    } catch (e) {
      const error = toCliError(fn, e, seen, client.baseUrl, deadline);
      // A lost connection or a timeout is not repeated: the server may have counted the bytes already.
      const { status, reason, retry_after } = error.info;
      const again = (status === 429 && reason === "rps") || status === 503;
      const wait = retry_after ?? attempt + 1;
      if (!again || attempt >= MAX_RETRIES || wait > MAX_WAIT_SECONDS || !deadline.allows(wait)) throw error;
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
}

export interface Table {
  columns: string[];
  rows: unknown[][];
}

export function isTable(value: unknown): value is Table {
  const t = value as Table | null;
  return !!t && typeof t === "object" && Array.isArray(t.columns) && Array.isArray(t.rows);
}

export function baseUrl(): string {
  return new LibfinanceClient().baseUrl;
}
