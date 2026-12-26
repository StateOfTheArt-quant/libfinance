#!/usr/bin/env node
// One ESM file without runtime dependencies: the CLI, the ts/ client's HTTP functions, the metadata and AGENT.md.
import { chmodSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const { version } = JSON.parse(readFileSync(at("../package.json"), "utf8"));
const outfile = at("../dist/libfinance.mjs");
await build({
  entryPoints: [at("../src/main.ts")],
  outfile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node18.3",
  charset: "utf8",
  loader: { ".md": "text" },
  define: { __VERSION__: JSON.stringify(version) },
  banner: { js: "#!/usr/bin/env node" },
  legalComments: "none",
  logLevel: "warning",
});
chmodSync(outfile, 0o755);
