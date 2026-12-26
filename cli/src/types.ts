import type { Present } from "../../ts/src/present.js";

export interface ParamInfo {
  name: string;
  type: string;
  required: boolean;
  default?: unknown;
  enum?: string[];
  description: string;
}

export interface FunctionInfo {
  summary: string;
  group: string;
  params: ParamInfo[];
  returns: { kind: "table" | "list" | "value" | "any"; description: string; note?: string };
  columns?: { name: string; description: string; unit?: string }[];
  /** The server can answer it as Arrow (wire encoding "dataframe"). */
  arrow: boolean;
  present?: Present;
  example: Record<string, unknown>;
}

export interface Warning {
  code: string;
  message: string;
}

export interface Quota {
  used_bytes: number;
  limit_bytes: number;
}

/** What every data answer starts with, in this order (warnings before data: a host may cut the end off). */
export interface Head {
  type: string;
  function: string;
  params: Record<string, unknown>;
  warnings: Warning[];
  data_version: string | null;
  quota: Quota | null;
}
