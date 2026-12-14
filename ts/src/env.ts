// Where the default client and QuoteStream connect when not told (see default.ts). A leaf module: http.ts
// needs it, and default.ts needs http.ts through functions.ts.

export const DEFAULT_HTTP_URL = "https://libfinance.tech:8443";
export const DEFAULT_WS_URL = "wss://libfinance.tech:9443/";

/** An environment variable where there is an environment (Node, Bun, Deno with --allow-env); undefined when unset or empty. */
function env(name: string): string | undefined {
  try {
    const g = globalThis as { process?: { env?: Record<string, string | undefined> };
                              Deno?: { env?: { get(k: string): string | undefined } } };
    return g.process?.env?.[name] || g.Deno?.env?.get(name) || undefined;
  } catch {
    return undefined;   // Deno without the permission
  }
}

export function defaultHttpUrl(): string {
  return env("LIBFINANCE_HTTP_URL") ?? DEFAULT_HTTP_URL;
}

export function defaultWsUrl(): string {
  return env("LIBFINANCE_WS_URL") ?? DEFAULT_WS_URL;
}
