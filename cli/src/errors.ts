// Failures: one JSON line on stderr and an exit code that says what to do next.

export const EXIT = { internal: 1, request: 2, permission: 3, quota: 4, retry: 5 } as const;

export interface ErrorInfo {
  hint?: string | null;
  status?: number | null;
  code?: number | null;
  kind?: string | null;
  reason?: string | null;
  retryable?: boolean;
  retry_after?: number | null;
}

export class CliError extends Error {
  constructor(readonly exit: number, message: string, readonly info: ErrorInfo = {}) {
    super(message);
  }

  toJSON() {
    const i = this.info;
    return {
      message: this.message,
      hint: i.hint ?? null,
      status: i.status ?? null,
      code: i.code ?? null,
      kind: i.kind ?? null,
      reason: i.reason ?? null,
      retryable: i.retryable ?? false,
      retry_after: i.retry_after ?? null,
    };
  }
}

/** The command line itself is wrong; nothing was sent. */
export function usage(message: string, hint = "运行 `libfinance --help` 查看用法"): CliError {
  return new CliError(EXIT.request, message, { hint });
}
