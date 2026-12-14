// Live quotes over WebSocket (the dynamics gateway's JSON text protocol, subprotocol "dyn1.json").
//
// QuoteStream owns one connection and keeps it alive: it logs in with a ticket, renews the ticket before
// it expires (reauth), reconnects with backoff, and resumes by seq so a reconnect neither loses nor
// repeats records while the gateway's sequence epoch is unchanged. The gateway is the one that enforces
// everything (grant, max_conns, rate, revocation); this only follows its answers:
//
//   login error 21 (expired) / 22 (unknown kid)   fetch a new ticket and try again
//   login error 23 (revoked) / 24 (max_conns)     stop: retrying cannot help
//   session_closed "revoked"                      stop
//   session_closed "expired", connection lost     reconnect (new ticket when the old one is near expiry)
//
// Protocol reference: dynamics docs/websocket.md.

import { get_client } from "./default.js";
import { defaultWsUrl } from "./env.js";

export interface QuoteGrant {
  markets?: string[];
  max_conns?: number;
  max_msgs_per_sec?: number;
  max_subscriptions?: number;
  sub_all?: boolean;
}

/** What POST /v1/issue_quote_ticket answers. */
export interface QuoteTicket {
  token: string;
  /** Unix seconds. */
  expires_at: number;
  jti?: string;
  /** The DYN1 (TCP) gateway, host:port. */
  gateways?: string;
  grant: QuoteGrant;
}

export interface QuoteRecord {
  stream_id: number;
  seq: number;
  inst_seq: number;
  /** true: a snapshot replacing what came before (resume past the journal, or the first state). */
  snapshot: boolean;
  /** Nanosecond timestamps as decimal strings (beyond 2^53). */
  received_ns: string;
  sequenced_ns: string;
  type: "quote" | "entrust" | "transaction" | "depth" | "tick" | string;
  order_book_id: string;
  /** The record's fields (schema/types.h names; enums as numbers; 64-bit values as strings). */
  data: Record<string, unknown>;
}

export interface ServerMessage {
  op: string;
  [key: string]: unknown;
}

export type QuoteState = "idle" | "connecting" | "live" | "reconnecting" | "closed";

/** The minimal WebSocket surface used here (the browser's, Node >= 22's global, or the `ws` package). */
export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type WebSocketFactory = new (url: string, protocols?: string | string[]) => WebSocketLike;

export interface QuoteStreamOptions {
  /** Default: LIBFINANCE_WS_URL, else wss://libfinance.tech:9443/. */
  url?: string;
  /** A fresh ticket. Default: issue_quote_ticket on the default client (see init_client). */
  getTicket?: () => Promise<QuoteTicket | string>;
  /** Codes to subscribe once logged in (and again after every reconnect). */
  subscribe?: string[];
  onRecords?: (records: QuoteRecord[]) => void;
  /** Every other message from the gateway (login/subscribe acks, stream_status, sources, error, ...). */
  onMessage?: (message: ServerMessage) => void;
  onStateChange?: (state: QuoteState) => void;
  /** A stop the stream cannot recover from (revoked, max_conns, bad ticket provider), or a reconnect cause. */
  onError?: (error: QuoteStreamError) => void;
  /** Defaults to globalThis.WebSocket. */
  WebSocket?: WebSocketFactory;
  /** Reconnect after a lost connection (default true). */
  reconnect?: boolean;
  /** Backoff between reconnects: starts at initialMs, doubles up to maxMs (defaults 500 / 30 000). */
  backoff?: { initialMs?: number; maxMs?: number };
  clientId?: string;
}

export class QuoteStreamError extends Error {
  /** The gateway's error_id (21..24), when it gave one. */
  readonly errorId: number | null;
  /** true: the stream has stopped. */
  readonly fatal: boolean;
  constructor(message: string, errorId: number | null, fatal: boolean) {
    super(message);
    this.name = "QuoteStreamError";
    this.errorId = errorId;
    this.fatal = fatal;
  }
}

const RETRY_WITH_NEW_TICKET = new Set([21, 22]);
const OPEN = 1;

export class QuoteStream {
  private readonly opts: QuoteStreamOptions & Required<Pick<QuoteStreamOptions, "url" | "getTicket">>;
  private readonly WS: WebSocketFactory;
  private ws: WebSocketLike | null = null;
  private state: QuoteState = "idle";
  private ticket: QuoteTicket | null = null;
  private readonly wanted = new Set<string>();
  /** stream_id -> last seq delivered, valid within `epoch`. */
  private readonly positions = new Map<number, number>();
  private epoch: string | null = null;
  private backoffMs: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticketRetries = 0;

  constructor(options: QuoteStreamOptions = {}) {
    this.opts = {
      ...options,
      url: options.url || defaultWsUrl(),
      getTicket: options.getTicket ?? (async () => (await get_client().issue_quote_ticket()).data),
    };
    const WS = options.WebSocket ?? (globalThis as { WebSocket?: WebSocketFactory }).WebSocket;
    if (!WS) throw new TypeError("no WebSocket: pass options.WebSocket (Node < 22: the `ws` package)");
    this.WS = WS;
    for (const id of options.subscribe ?? []) this.wanted.add(id);
    this.backoffMs = options.backoff?.initialMs ?? 500;
  }

  get currentState(): QuoteState {
    return this.state;
  }

  /** The last seq seen per stream_id (what a resume would send). */
  get resumePositions(): Record<string, number> {
    return Object.fromEntries([...this.positions].map(([k, v]) => [String(k), v]));
  }

  /** Connect (idempotent). */
  start(): void {
    if (this.state === "idle" || this.state === "closed") void this.connect(false);
  }

  subscribe(ids: string[]): void {
    const fresh = ids.filter((id) => !this.wanted.has(id));
    fresh.forEach((id) => this.wanted.add(id));
    if (fresh.length && this.state === "live") this.send({ op: "subscribe", order_book_ids: fresh });
  }

  unsubscribe(id: string): void {
    if (!this.wanted.delete(id)) return;
    if (this.state === "live") this.send({ op: "unsubscribe", order_book_id: id });
  }

  /** Send any client message the protocol defines (subscribe_market, query_sources, ...). */
  send(message: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === OPEN) this.ws.send(JSON.stringify(message));
  }

  /** Stop for good (no reconnect). */
  close(): void {
    this.setState("closed");
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close(1000, "client closed");
  }

  private setState(s: QuoteState): void {
    if (this.state === s) return;
    this.state = s;
    this.opts.onStateChange?.(s);
  }

  private fail(message: string, errorId: number | null): void {
    this.close();
    this.opts.onError?.(new QuoteStreamError(message, errorId, true));
  }

  private async freshTicket(force: boolean): Promise<QuoteTicket> {
    const nearExpiry = this.ticket && this.ticket.expires_at && this.ticket.expires_at * 1000 - Date.now() < 30_000;
    if (force || !this.ticket || nearExpiry) {
      const t = await this.opts.getTicket();
      this.ticket = typeof t === "string" ? { token: t, expires_at: 0, grant: {} } : t;
    }
    return this.ticket;
  }

  private async connect(newTicket: boolean): Promise<void> {
    this.setState(this.state === "idle" || this.state === "closed" ? "connecting" : "reconnecting");
    let ticket: QuoteTicket;
    try {
      ticket = await this.freshTicket(newTicket);
    } catch (e) {
      this.opts.onError?.(new QuoteStreamError(`getTicket failed: ${String(e)}`, null, false));
      this.scheduleReconnect(false);
      return;
    }
    if ((this.state as QuoteState) === "closed") return;
    const ws = new this.WS(this.opts.url, "dyn1.json");
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ op: "login", ticket: ticket.token, client_id: this.opts.clientId ?? "libfinance-ts" }));
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let m: ServerMessage;
      try {
        m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)) as ServerMessage;
      } catch {
        return;
      }
      this.onServerMessage(m);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.state === "closed") return;
      this.opts.onError?.(new QuoteStreamError(`connection closed${ev?.code ? ` (${ev.code})` : ""}`, null, false));
      this.scheduleReconnect(false);
    };
  }

  private scheduleReconnect(newTicket: boolean): void {
    if (this.opts.reconnect === false) {
      this.fail("connection lost (reconnect disabled)", null);
      return;
    }
    this.setState("reconnecting");
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, this.opts.backoff?.maxMs ?? 30_000);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.connect(newTicket);
    }, delay);
  }

  private dropAndReconnect(newTicket: boolean): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close(1000, "reconnect");
    this.scheduleReconnect(newTicket);
  }

  private onServerMessage(m: ServerMessage): void {
    switch (m.op) {
      case "login": {
        const id = Number(m.error_id ?? 0);
        if (id === 0) {
          this.ticketRetries = 0;
          this.backoffMs = this.opts.backoff?.initialMs ?? 500;
          this.afterLogin(String(m.sequence_epoch_ns ?? ""));
          this.setState("live");
        } else if (RETRY_WITH_NEW_TICKET.has(id) && this.ticketRetries < 3) {
          this.ticketRetries += 1;
          this.dropAndReconnect(true);
        } else {
          this.fail(`login refused: ${String(m.error ?? id)}`, id);
        }
        break;
      }
      case "records":
        for (const r of (m.records as QuoteRecord[]) ?? []) {
          const prev = this.positions.get(r.stream_id);
          if (prev === undefined || r.seq > prev) this.positions.set(r.stream_id, r.seq);
        }
        this.opts.onRecords?.((m.records as QuoteRecord[]) ?? []);
        return;
      case "session_expiring":
        this.freshTicket(true).then(
          (t) => this.send({ op: "reauth", ticket: t.token }),
          (e) => this.opts.onError?.(new QuoteStreamError(`getTicket failed: ${String(e)}`, null, false)));
        break;
      case "reauth": {
        const id = Number(m.error_id ?? 0);
        if (id !== 0) this.opts.onError?.(new QuoteStreamError(`reauth refused: ${String(m.error ?? id)}`, id, false));
        break;
      }
      case "session_closed":
        if (m.reason === "revoked") this.fail("session revoked", 23);
        else this.dropAndReconnect(true);
        break;
    }
    this.opts.onMessage?.(m);
  }

  private afterLogin(epoch: string): void {
    const ids = [...this.wanted];
    if (epoch && epoch === this.epoch && this.positions.size > 0) {
      // Same journal: replay what was missed, exactly once.
      this.send({ op: "resume", positions: this.resumePositions });
      if (ids.length) this.send({ op: "subscribe", order_book_ids: ids });
      this.send({ op: "resume_start" });
    } else {
      // First login or a rebuilt journal: old seqs mean nothing here.
      this.positions.clear();
      this.epoch = epoch || null;
      if (ids.length) this.send({ op: "subscribe", order_book_ids: ids });
    }
  }
}
