// The default client, as in Python: `import { get_price } from "@stateoftheart-quant/libfinance"` and call it; the client
// behind it is made on the first call. Pointing it elsewhere, without changing code:
//
//   LIBFINANCE_HTTP_URL=http://127.0.0.1:8081   (Node, Deno, Bun: read on the first call)
//   LIBFINANCE_WS_URL=ws://127.0.0.1:9001/
//
// or in code (browsers have no environment): init_client({ baseUrl: "http://127.0.0.1:8081" }).
// With neither, the built-in https://libfinance.tech:8443 is the production service.
import { LibfinanceClient } from "./functions.js";
import type { ClientOptions } from "./http.js";

export { DEFAULT_HTTP_URL, DEFAULT_WS_URL, defaultHttpUrl, defaultWsUrl } from "./env.js";

let client: LibfinanceClient | null = null;

/** Set the default client's options (base URL, fetch, headers, timeout). Calls after this use the new client. */
export function init_client(options: Partial<ClientOptions> = {}): LibfinanceClient {
  client = new LibfinanceClient(options);
  return client;
}

/** The default client: made on first use from LIBFINANCE_HTTP_URL or https://libfinance.tech:8443. */
export function get_client(): LibfinanceClient {
  return client ?? init_client();
}
