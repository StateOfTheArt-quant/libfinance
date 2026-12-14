// The HTTP transport: POST <baseUrl>/v1/<function> with the arguments as a JSON object.
//
// One call, one request; the server decides everything (limits, quota, bans) and says so in the status
// and headers, which this file turns into a LibfinanceError or a CallResult. Works on any fetch: browsers,
// Node >= 18, Deno, Bun, workers.

import { defaultHttpUrl } from "./env.js";

export type Format = "json" | "arrow" | "arrow-zstd";

/** A table answered as JSON: column names and rows (one array per row, in column order). */
export interface Table {
  columns: string[];
  rows: unknown[][];
}

export interface ClientOptions {
  /** e.g. "https://libfinance.tech:8443" (no trailing /v1). Default: LIBFINANCE_HTTP_URL, else
   *  https://libfinance.tech:8443. */
  baseUrl?: string;
  /** A fetch implementation; defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Extra headers on every request. */
  headers?: Record<string, string>;
  /** Per-request timeout in milliseconds (default 60 000; 0 = none). */
  timeoutMs?: number;
}

export interface CallOptions {
  /** Tables only: "json" (default) {columns, rows}; "arrow" uncompressed Arrow IPC (apache-arrow JS can
   *  read it); "arrow-zstd" the server's own zstd-compressed IPC bytes (pyarrow / C++ / Go). */
  format?: Format;
  signal?: AbortSignal;
}

export interface Quota {
  /** Bytes counted today after this call. */
  usedBytes: number;
  /** Today's limit in bytes (0 = unlimited). */
  limitBytes: number;
}

export interface CallResult<T> {
  data: T;
  /** null when the server did not report a quota (exempt functions such as ping). */
  quota: Quota | null;
  /** Set when the caller's level changed the arguments, e.g. "clamp_date_window start_date=2025-12-11". */
  clamped: string | null;
  /** What the server says about this answer (a tier limit in words, unknown codes...): X-Libfinance-Notice. */
  notices: string[];
  /** The data release the answer comes from (X-Libfinance-Data-Version). */
  dataVersion: string | null;
  status: number;
}

export class LibfinanceError extends Error {
  /** HTTP status (0 = no response: network error or timeout). */
  readonly status: number;
  /** The server's error code (same numbers as the binary protocol). */
  readonly code: number | null;
  /** e.g. CapabilityArgumentError, PermissionError. */
  readonly kind: string | null;
  /** 429 / 413: "rps", "daily_bytes" or "response_too_large". */
  readonly reason: string | null;
  /** Seconds until a retry can succeed (429). */
  readonly retryAfter: number | null;
  readonly body: unknown;

  constructor(message: string, init: { status: number; code?: number | null; kind?: string | null;
                                       reason?: string | null; retryAfter?: number | null; body?: unknown }) {
    super(message);
    this.name = "LibfinanceError";
    this.status = init.status;
    this.code = init.code ?? null;
    this.kind = init.kind ?? null;
    this.reason = init.reason ?? null;
    this.retryAfter = init.retryAfter ?? null;
    this.body = init.body;
  }

  /** Worth retrying later as is: rate limited (not the daily quota), or the capability is unavailable. */
  get retryable(): boolean {
    return (this.status === 429 && this.reason !== "daily_bytes") || this.status === 503 || this.status === 0;
  }
}

const ARROW = "application/vnd.apache.arrow.stream";

function acceptFor(format: Format | undefined): string {
  switch (format) {
    case "arrow": return ARROW;
    case "arrow-zstd": return `${ARROW};codec=zstd`;
    default: return "application/json";
  }
}

function numberHeader(headers: Headers, name: string): number | null {
  const v = headers.get(name);
  if (v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** X-Libfinance-Notice: one header per notice, percent-encoded (commas too), so the joined value splits on ",". */
function noticesOf(headers: Headers): string[] {
  const joined = headers.get("x-libfinance-notice");
  if (!joined) return [];
  return joined.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
}

export class HttpClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  constructor(options: ClientOptions = {}) {
    this.baseUrl = (options.baseUrl || defaultHttpUrl()).replace(/\/+$/, "");
    const f = options.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (!f) throw new TypeError("no fetch: pass options.fetch (Node < 18)");
    this.fetchImpl = f.bind(globalThis);
    this.headers = options.headers ?? {};
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  /** Call any wire function; the generated methods are thin wrappers over this. */
  async call<T = unknown>(fn: string, args: object = {}, options: CallOptions = {}): Promise<CallResult<T>> {
    const controller = new AbortController();
    const timer = this.timeoutMs > 0 ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    let resp: Response;
    try {
      resp = await this.fetchImpl(`${this.baseUrl}/v1/${fn}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: acceptFor(options.format), ...this.headers },
        body: JSON.stringify(stripUndefined(args)),
        signal: controller.signal,
      });
    } catch (e) {
      const why = controller.signal.aborted && !options.signal?.aborted ? `timed out after ${this.timeoutMs} ms` : String(e);
      throw new LibfinanceError(`${fn}: ${why}`, { status: 0 });
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }

    const contentType = resp.headers.get("content-type") ?? "";
    if (!resp.ok) {
      let body: unknown = null;
      try { body = contentType.includes("json") ? await resp.json() : await resp.text(); } catch { /* empty */ }
      const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
      const retryAfter = numberHeader(resp.headers, "retry-after") ??
                         (typeof b.retry_after === "number" ? b.retry_after : null);
      const message = typeof b.message === "string" ? b.message : (typeof body === "string" && body) || resp.statusText;
      throw new LibfinanceError(`${fn}: HTTP ${resp.status}: ${message}`, {
        status: resp.status,
        code: typeof b.code === "number" ? b.code : null,
        kind: typeof b.kind === "string" ? b.kind : null,
        reason: typeof b.reason === "string" ? b.reason : null,
        retryAfter,
        body,
      });
    }

    const data = (contentType.startsWith(ARROW) ? await resp.arrayBuffer() : await resp.json()) as T;
    const used = numberHeader(resp.headers, "x-quota-used-bytes");
    const limit = numberHeader(resp.headers, "x-quota-limit-bytes");
    return {
      data,
      quota: used === null ? null : { usedBytes: used, limitBytes: limit ?? 0 },
      clamped: resp.headers.get("x-libfinance-clamped"),
      notices: noticesOf(resp.headers),
      dataVersion: resp.headers.get("x-libfinance-data-version"),
      status: resp.status,
    };
  }

  /** GET /healthz: true when the service answers "ok". */
  async healthy(): Promise<boolean> {
    try {
      const r = await this.fetchImpl(`${this.baseUrl}/healthz`);
      return r.ok && (await r.text()).startsWith("ok");
    } catch {
      return false;
    }
  }
}

function stripUndefined(args: object): object {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = v;
  return out;
}

/** A JSON table as one object per row: [{order_book_id: ..., close: ...}, ...]. */
export function rowsToObjects<R = Record<string, unknown>>(table: Table): R[] {
  return table.rows.map((row) => {
    const o: Record<string, unknown> = {};
    table.columns.forEach((c, i) => { o[c] = row[i]; });
    return o as R;
  });
}
