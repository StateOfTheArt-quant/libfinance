// The securities catalog behind `search`: all_instruments, kept in ~/.cache/libfinance until the data version changes.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { serviceWarnings } from "./call.js";
import { CliError } from "./errors.js";
import { FUNCTIONS } from "./metadata.js";
import { baseUrl, type Deadline, isTable, request, type Table } from "./transport.js";
import type { Warning } from "./types.js";

const KEEP = 4;
const FORMAT = 1;   // of the cache file
export const TYPES = FUNCTIONS.all_instruments.params.find((p) => p.name === "type")!.enum!;
export const MARKETS = FUNCTIONS.all_instruments.params.find((p) => p.name === "market")!.enum!;

interface Stored {
  format: number;
  base_url: string;
  data_version: string | null;
  as_of: string | null;
  /** Types the service has no catalog of on that day, in its words. */
  uncovered: Record<string, string>;
  table: Table;
}

export interface Catalog extends Stored {
  warnings: Warning[];
}

const cacheDir = () => join(homedir(), ".cache", "libfinance");
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
/** instruments-<service and day>-<data version>.json */
const prefix = (url: string, asOf: string | null) => `instruments-${hash(`${url}\n${asOf ?? ""}`)}-`;

async function load(path: string, url: string, asOf: string | null): Promise<Stored | null> {
  try {
    const c = JSON.parse(await readFile(path, "utf8")) as Stored;
    return c.format === FORMAT && c.base_url === url && c.as_of === asOf && isTable(c.table) ? c : null;
  } catch { return null; }
}

/** The cache files, newest first. */
async function listed(start: string): Promise<string[]> {
  const names = await readdir(cacheDir()).catch(() => [] as string[]);
  const files = await Promise.all(names.filter((n) => n.startsWith(start) && n.endsWith(".json")).map(async (n) => {
    const path = join(cacheDir(), n);
    return { path, at: (await stat(path).catch(() => null))?.mtimeMs ?? 0 };
  }));
  return files.sort((a, b) => b.at - a.at).map((f) => f.path);
}

/** Without a cache the search still answers, so nothing here fails the command. */
async function store(name: string, c: Stored): Promise<void> {
  const temporary = join(cacheDir(), `.${name}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await mkdir(cacheDir(), { recursive: true });
    await writeFile(temporary, JSON.stringify(c), { flag: "wx" });
    await rename(temporary, join(cacheDir(), name));
    for (const old of (await listed("instruments-")).slice(KEEP)) await rm(old, { force: true });
  } catch {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export async function catalog(asOf: string | null, deadline: Deadline): Promise<Catalog> {
  const url = baseUrl();
  let version: string;
  try {
    const pong = (await request("ping", {}, deadline)).data as { data_version?: unknown } | null;
    version = String(pong?.data_version ?? "");
  } catch (e) {
    for (const path of await listed(prefix(url, asOf))) {
      const old = await load(path, url, asOf);
      if (old) {
        return { ...old, warnings: [{ code: "stale_catalog",
          message: `无法确认目录是否最新（${(e as Error).message}），使用的是本地缓存，可能不是最新` }] };
      }
    }
    throw e;
  }

  const name = `${prefix(url, asOf)}${hash(version)}.json`;
  const cached = version ? await load(join(cacheDir(), name), url, asOf) : null;
  if (cached) return { ...cached, warnings: [] };

  // On a past day some types may have no catalog yet, which fails a request for all of them: ask for each.
  const uncovered: Record<string, string> = {};
  const answers = asOf === null ? [await request("all_instruments", {}, deadline)]
    : (await Promise.all(TYPES.map((type) => request("all_instruments", { type, as_of: asOf }, deadline).catch((e) => {
        if (!(e instanceof CliError && e.info.kind === "CoverageError")) throw e;
        uncovered[type] = e.message;
        return e;
      })))).filter((r) => !(r instanceof CliError)) as Awaited<ReturnType<typeof request>>[];
  const tables = answers.map((a) => a.data as Table);
  const found: Stored = {
    format: FORMAT, base_url: url, as_of: asOf, uncovered,
    data_version: answers[0]?.dataVersion ?? (version || null),
    table: { columns: tables[0]?.columns ?? [], rows: tables.flatMap((t) => t.rows) },
  };
  if (version && tables.length) await store(name, found);
  return { ...found, warnings: answers.length ? serviceWarnings(answers[answers.length - 1]) : [] };
}
