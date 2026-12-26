// Results on disk: the data, and beside it <name>.meta.json saying what it is.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { CliError, EXIT, usage } from "./errors.js";
import { scalarText, stringify } from "./json.js";
import { isTable, type Table } from "./transport.js";
import type { Head } from "./types.js";

export type FileFormat = "csv" | "arrow";
export const metaPath = (path: string) => `${path}.meta.json`;

/** Everything about --out that can be refused before the request. */
export async function checkTarget(out: string, force: boolean): Promise<{ path: string; format: FileFormat }> {
  const format = /\.(csv|arrow)$/i.exec(out)?.[1].toLowerCase() as FileFormat | undefined;
  if (!format) throw usage(`--out 只支持 .csv 和 .arrow：${out}`, "把文件名改为以 .csv 或 .arrow 结尾");
  const path = resolve(out);
  if (!(await stat(dirname(path)).catch(() => null))?.isDirectory()) {
    throw usage(`目录不存在：${dirname(path)}`, "先创建目录，或改用其他路径");
  }
  if (!force) refuseExisting(path);
  return { path, format };
}

function refuseExisting(path: string) {
  const taken = [path, metaPath(path)].find((p) => existsSync(p));
  if (taken) throw usage(`文件已存在：${taken}`, "换一个文件名，或加 --force 覆盖");
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = typeof value === "object" ? stringify(value) : scalarText(value as string | number | boolean);
  return s === "" || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;   // "" is an empty string, nothing is null
}

export function toCsv(table: Table): string {
  const lines = [table.columns.map(cell).join(",")];
  for (const row of table.rows) lines.push(table.columns.map((_, i) => cell(row[i])).join(","));
  return lines.join("\n") + "\n";
}

/** A list is a CSV of one column; null (no such list) is one without rows. */
export function asTable(data: unknown): Table | null {
  if (isTable(data)) return data;
  if (data === null) return { columns: ["value"], rows: [] };
  return Array.isArray(data) ? { columns: ["value"], rows: data.map((v) => [v]) } : null;
}

/** Write the files under temporary names in the same directory, then rename: all of them, or none. */
async function writeAll(files: [string, string | Uint8Array][], force: boolean): Promise<void> {
  const temporary = files.map(([path]) => join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`));
  const placed: string[] = [];
  try {
    for (const [i, [, content]] of files.entries()) await writeFile(temporary[i], content, { flag: "wx" });
    if (!force) refuseExisting(files[0][0]);   // someone may have made it while the request ran
    for (const [i, [path]] of files.entries()) {
      const existed = existsSync(path);
      await rename(temporary[i], path);
      if (!existed) placed.push(path);
    }
  } catch (e) {
    for (const path of [...temporary, ...placed]) await rm(path, { force: true }).catch(() => {});
    throw e;
  }
}

export interface Saved {
  bytes: number;
  table: Table | null;
}

/** Save a result (CSV for a table or list, JSON for a value, the bytes as sent for Arrow) with its metadata. */
export async function saveResult(path: string, data: unknown, head: Head, extra: object = {}, force = false): Promise<Saved> {
  const table = data instanceof ArrayBuffer ? null : asTable(data);
  const content = data instanceof ArrayBuffer ? new Uint8Array(data) : Buffer.from(table ? toCsv(table) : stringify(data) + "\n");
  const meta = {
    function: head.function, params: head.params, warnings: head.warnings, data_version: head.data_version,
    columns: table?.columns ?? null, total_rows: table?.rows.length ?? null, ...extra,
    generated_at: new Date().toISOString(), cli_version: __VERSION__,
  };
  await writeAll([[path, content], [metaPath(path), JSON.stringify(meta, null, 2) + "\n"]], force);
  return { bytes: content.byteLength, table };
}

export function writeError(path: string, e: unknown): CliError {
  return e instanceof CliError ? e : new CliError(EXIT.internal, `写文件失败：${path}：${(e as Error).message}`,
    { hint: "检查磁盘空间和目录权限，或改用其他路径" });
}
