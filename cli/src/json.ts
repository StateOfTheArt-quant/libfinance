// JSON whose numbers come out as they went in. JSON.parse turns 1798285156855180301 into ...180400 and 1.0
// into 1; such a number is kept as its source text (in a marked string) and written back bare.
const MARK = "\u0000#";
const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[\d.eE+-]*/g;
const MARKED = /"\\u0000#([\d.eE+-]+)"/g;

export function parse(text: string): unknown {
  return JSON.parse(text.replace(TOKEN, (token) =>
    token[0] === '"' || String(Number(token)) === token ? token : `"\\u0000#${token}"`));
}

export function stringify(value: unknown): string {
  return JSON.stringify(value).replace(MARKED, "$1");
}

/** A scalar as text: a kept number is its source text. */
export function scalarText(value: string | number | boolean): string {
  const s = String(value);
  return s.startsWith(MARK) ? s.slice(MARK.length) : s;
}
