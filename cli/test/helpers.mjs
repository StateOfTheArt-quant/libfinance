// The built CLI against a server in this process. Every run gets its own HOME and TMPDIR.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const BIN = fileURLToPath(new URL("../dist/libfinance.mjs", import.meta.url));
export const ARROW = "application/vnd.apache.arrow.stream";

/** routes: {function: (args, req, res, nth call) => value | {status, headers, body | raw} | undefined when it answered itself} */
export async function serve(routes) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const fn = req.url.replace("/v1/", "");
      const args = JSON.parse(body || "{}");
      seen.push({ fn, args, accept: req.headers.accept, at: Date.now() });
      const nth = seen.filter((s) => s.fn === fn).length;
      if (!routes[fn]) return send(res, 404, { code: 1101, message: `Function not found: ${fn}` });
      const answer = routes[fn](args, req, res, nth);
      if (answer === undefined) return;
      if (answer?.reply) return send(res, answer.status ?? 200, answer.body, answer.headers, answer.raw);
      send(res, 200, answer);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    seen, url: `http://127.0.0.1:${server.address().port}`,
    calls: (fn) => seen.filter((s) => s.fn === fn).length,
    close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); },
  };
}

function send(res, status, value, headers = {}, raw) {
  res.writeHead(status, { "Content-Type": "application/json", "X-Libfinance-Data-Version": "sha256:v1", ...headers });
  res.end(raw ?? JSON.stringify(value));
}

/** A reply with a status, headers, or a body that is not JSON. */
export const reply = (o) => ({ reply: true, ...o });

export function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), "lf-cli-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function run(args, { url = "http://127.0.0.1:1", dir, env = {}, stdin = "", cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: cwd ?? dir,
      env: { PATH: process.env.PATH, HOME: dir ?? "/nonexistent", TMPDIR: dir ?? "/nonexistent", LIBFINANCE_HTTP_URL: url, ...env },
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("close", (code) => resolve({ code, stdout, stderr,
      get json() { return JSON.parse(stdout); }, get error() { return JSON.parse(stderr).error; } }));
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}
