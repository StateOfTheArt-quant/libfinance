import { parseArgs } from "node:util";
import AGENT from "../AGENT.md";
import { call } from "./call.js";
import { coverage } from "./coverage.js";
import { describe, list } from "./describe.js";
import { CliError, EXIT, usage } from "./errors.js";
import { COMMAND_HELP, HELP } from "./help.js";
import { print } from "./output.js";
import { search } from "./search.js";
import { Deadline } from "./transport.js";

const OPTIONS = {
  help: { type: "boolean", short: "h" }, version: { type: "boolean" }, timeout: { type: "string" },
  type: { type: "string" }, market: { type: "string" }, "as-of": { type: "string" },
  out: { type: "string" }, force: { type: "boolean" }, full: { type: "boolean" },
} as const;

/** command -> its own options, and how many operands it takes (at least, at most) */
const COMMANDS: Record<string, { options: string[]; operands: [number, number] }> = {
  search: { options: ["type", "market", "as-of"], operands: [1, 1] },
  list: { options: [], operands: [0, 0] },
  describe: { options: [], operands: [1, 1] },
  call: { options: ["out", "force", "full"], operands: [1, 2] },
  coverage: { options: ["market"], operands: [0, 0] },
  guide: { options: [], operands: [0, 0] },
};

async function readStdin(): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

function parse(argv: string[]) {
  try {
    return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    throw usage((e as Error).message);
  }
}

async function run(argv: string[]): Promise<number> {
  const { values, positionals: [command, ...operands] } = parse(argv);
  if (values.version) { await print(__VERSION__); return 0; }
  if (command === undefined) { await print(HELP); return 0; }
  if (!Object.hasOwn(COMMANDS, command)) throw usage(`没有命令 ${command}`);
  if (values.help) { await print(COMMAND_HELP[command]); return 0; }

  const help = `运行 \`libfinance ${command} --help\` 查看用法`;
  const { options, operands: [least, most] } = COMMANDS[command];
  const wrong = Object.keys(values).find((o) => o !== "timeout" && !options.includes(o));
  if (wrong) throw usage(`${command} 没有选项 --${wrong}`, help);
  if (operands.length < least) throw usage(`${command} 缺少参数`, help);
  if (operands.length > most) {
    throw usage(`${command} 的参数太多：${operands.slice(most).join(" ")}`, `含空格的内容要用引号包住；${help}`);
  }
  const seconds = Number(values.timeout ?? 60);
  if (!(seconds > 0 && seconds <= 86_400)) throw usage(`--timeout 要是正数（秒）：${values.timeout}`, help);

  let limit: Deadline | undefined;
  const deadline = () => (limit = new Deadline(seconds));   // started by the first request, not by reading stdin
  try {
    switch (command) {
      case "guide": await print(AGENT); return 0;
      case "list": await list(); return 0;
      case "describe": await describe(operands[0]); return 0;
      case "coverage": return await coverage(values.market ?? null, deadline);
      case "search":
        await search(operands[0], { type: values.type ?? null, market: values.market ?? null, as_of: values["as-of"] ?? null }, deadline);
        return 0;
      default: {
        const { out, force = false, full = false } = values;
        if (out !== undefined && full) throw usage("--out 和 --full 不能同时使用", help);
        if (force && out === undefined) throw usage("--force 要和 --out 一起使用", help);
        await call(operands[0], operands[1] === "-" ? await readStdin() : operands[1] ?? "", { out, force, full }, deadline);
        return 0;
      }
    }
  } finally {
    limit?.clear();
  }
}

// Node 18 warns on stderr that fetch is experimental; stderr is for this program's errors only.
process.removeAllListeners("warning");
// A failed write rejects print(), which is handled below; without a listener it would also crash the process.
process.stdout.on("error", () => {});

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (e) {
  if ((e as NodeJS.ErrnoException)?.code === "EPIPE") {
    process.exitCode = 0;   // the reader closed the pipe (`| head`): it has what it wanted
  } else {
    const error = e instanceof CliError ? e : new CliError(EXIT.internal, `未预期的错误：${String((e as Error)?.message ?? e)}`);
    process.exitCode = error.exit;
    process.stderr.write(JSON.stringify({ error }) + "\n");
  }
}
