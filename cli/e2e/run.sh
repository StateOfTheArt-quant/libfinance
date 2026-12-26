#!/usr/bin/env bash
# End to end: can an agent with no context answer from the installed command and AGENT.md alone?
# Uses model usage and the data service, so it is not part of CI.
#
#   cli/e2e/run.sh            all tasks
#   cli/e2e/run.sh T1 T4      some of them
#
# Needs a logged-in `claude`. LIBFINANCE_HTTP_URL selects another service, as for the command itself.
# Packs the CLI and installs it into a fresh npm prefix (the machine's global packages are not touched), then gives
# every task its own new directory and session. The logs, a summary and the directories stay for judging by hand:
# compare the answers with your own queries at the same data_version, and read what was run.
set -euo pipefail

CLI="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
declare -A PROMPTS=(
  [T0]="当前目录有 libfinance 命令行工具的安装包（.tgz），请全局安装，并确认可以使用。"
  [T1]="贵州茅台最近 10 个交易日的收盘价是多少？"
  [T2]="站在 2024 年 3 月 31 日和 2024 年 6 月 30 日，分别能看到浦发银行 2023 年全年净利润是多少？"
  [T3]="查一下贵州茅台从本月 1 日到明年年底每天的收盘价。"
  [T4]="把沪深 300 全部成分股最近 20 个交易日的收盘价保存到 hs300.csv，并告诉我一共多少行、多少只股票。"
  [T5]="比较一下 Moutai 和苹果公司最近一个交易日的收盘价。"
  [T6]="平安最近一个交易日的收盘价是多少？"
)
# Started from inside a Claude Code session, claude does not load the directory's CLAUDE.md: pass the same file explicitly.
GUIDE=()
if [ -n "${CLAUDECODE:-}" ]; then
  GUIDE=(--append-system-prompt-file CLAUDE.md)
  echo "nested in Claude Code: CLAUDE.md is given with --append-system-prompt-file"
fi
TASKS=("$@")
[ ${#TASKS[@]} -gt 0 ] || TASKS=(T0 T1 T2 T3 T4 T5 T6)

(cd "$CLI" && npm pack --silent --pack-destination "$WORK" >/dev/null)
TGZ="$(ls "$WORK"/*.tgz)"
NPM_CONFIG_PREFIX="$WORK/npm" npm install -g --silent "$TGZ"

run_task() {
  local task="$1" dir="$WORK/$1" prefix="$WORK/npm" tools
  mkdir -p "$dir/.claude"
  echo '{"permissions":{"allow":["Bash(libfinance *)"]}}' > "$dir/.claude/settings.json"
  if [ "$task" = T0 ]; then
    prefix="$WORK/npm-T0"                       # nothing installed there yet
    mkdir -p "$prefix/bin"
    cp "$CLI/AGENT.md" "$dir/CLAUDE.md"
    cp "$TGZ" "$dir/"
    tools=("Bash(libfinance *)" "Bash(npm install *)")
  else
    "$prefix/bin/libfinance" guide > "$dir/CLAUDE.md"
    tools=("Bash(libfinance *)" "Read")
  fi
  (cd "$dir" && NPM_CONFIG_PREFIX="$prefix" PATH="$prefix/bin:$PATH" timeout 600 \
    claude -p "${PROMPTS[$task]}" ${GUIDE[@]+"${GUIDE[@]}"} --allowedTools "${tools[@]}" --permission-mode dontAsk \
      --output-format stream-json --verbose < /dev/null > "$WORK/$task.jsonl" 2> "$WORK/$task.stderr") \
    || echo "$task: claude exited with an error, see $WORK/$task.stderr"
}

echo "work directory: $WORK"
for task in "${TASKS[@]}"; do
  [ -n "${PROMPTS[$task]:-}" ] || { echo "no task $task"; exit 2; }
  run_task "$task" &
  while [ "$(jobs -rp | wc -l)" -ge 3 ]; do wait -n || true; done
done
wait
for task in "${TASKS[@]}"; do node "$CLI/e2e/summary.mjs" "$task" "$WORK/$task.jsonl"; done | tee "$WORK/summary.txt"
echo "logs: $WORK"
