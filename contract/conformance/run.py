"""Conformance: the Python client, the C++ client, the TypeScript client and plain HTTP give the same answers,
against the same server.

    LIBFINANCE_HOST=127.0.0.1 LIBFINANCE_PORT=8080 \
        python contract/conformance/run.py [--call cpp/build/tools/libfinance-call] [--http http://127.0.0.1:8081] \
            [--ts http://127.0.0.1:8081] [--cli http://127.0.0.1:8081] [--only get_price]

--ts runs the built TypeScript client (ts/dist, `npm run build` first) through ts_call.mjs: its answers are
compared as they are, after the client's own presentation, where --http applies the contract's present rules
in this file.

--cli runs the built command (cli/dist, `npm run build` first), one process per case, with --full.

The Python answer is the reference (what a TCP user gets). --http posts the same arguments to /v1/<function>
and must give the same table, values, error and notices (the X-Libfinance-Notice headers) -- HTTP and TCP
answer alike only when the function itself, not the client, does the work.

Every case calls one contract function through both clients -- python/ in-process, cpp/ through
libfinance-call -- and compares the answers after putting both in one form: tables as columns +
rows (a DataFrame's index becomes columns; columns matched by name), dates as ISO days, NaN as null,
numbers to 1e-9 relative. Errors compare by kind and message, warnings as lists. The C++ client must
also implement exactly the functions contract/contract.json lists.
"""
from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import pathlib
import subprocess
import sys
import warnings

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

CN = ["600000.XSHG", "000001.XSHE", "300750.XSHE"]
US = ["AAPL.US", "MSFT.US"]

#: (function, keyword arguments). Normal calls, edge cases and the client-side refusals.
CASES = [
    # calendar
    ("get_all_trading_dates", {}),
    ("get_all_trading_dates", {"market": "us"}),
    ("get_calendar_coverage", {}),
    ("get_trading_dates", {"start_date": "2025-06-01", "end_date": "2025-06-30"}),
    ("get_trading_dates", {"start_date": "20250630", "end_date": "20250601"}),
    ("get_trading_dates", {"start_date": "1980-01-01", "end_date": "2025-06-30"}),
    ("get_trading_dates", {"start_date": "2025-06-01", "end_date": "2025-06-30", "market": "us"}),
    ("get_previous_trading_date", {"date": "2025-06-03"}),
    ("get_previous_trading_date", {"date": "2025-06-03", "n": 5}),
    ("get_previous_trading_date", {"date": "1990-12-19"}),
    ("get_next_trading_date", {"date": "2025-06-06", "n": 3}),
    ("get_next_trading_date", {"date": "2026-12-31"}),
    ("is_trading_date", {"date": "2025-06-07"}),
    ("is_trading_date", {"date": "2025-06-09"}),
    ("get_n_trading_dates_until", {"date": "2025-06-09", "n": 4}),
    ("get_n_trading_dates_until", {"date": "1990-12-20", "n": 4}),
    ("count_trading_dates", {"start_date": "2025-01-01", "end_date": "2025-12-31"}),
    # instrument
    ("all_instruments", {"type": "stock"}),
    ("all_instruments", {"type": ["stock", "index"], "as_of": "2020-01-02"}),
    ("all_instruments", {"type": "index", "source": "CSI"}),
    ("all_instruments", {"type": "CS"}),
    ("all_instruments", {"market": "us"}),
    ("instruments", {"order_book_ids": CN + ["000300.XSHG", "NOPE.XSHG"]}),
    ("instruments", {"order_book_ids": "600000.XSHG", "as_of": "2010-01-04"}),
    ("instruments", {"order_book_ids": "600837.XSHG", "last_known": True}),
    ("instruments", {"order_book_ids": []}),
    # price
    ("get_price", {"order_book_ids": CN, "start_date": "2025-06-02", "end_date": "2025-06-30"}),
    ("get_price", {"order_book_ids": CN[:2], "start_date": "2025-06-02", "end_date": "2025-06-06",
                   "fields": ["close", "volume"], "adjust_type": "none"}),
    ("get_price", {"order_book_ids": "600000.XSHG", "start_date": "2025-06-02", "end_date": "2025-06-06",
                   "adjust_type": "post"}),
    ("get_price", {"order_book_ids": ["600000.XSHG", "NOPE.XSHG"], "start_date": "2025-06-02", "end_date": "2025-06-06"}),
    ("get_price", {"order_book_ids": US, "start_date": "2025-06-02", "end_date": "2025-06-06"}),
    ("get_price", {"order_book_ids": CN[:1] + ["000300.XSHG"], "start_date": "2025-06-02", "end_date": "2025-06-06"}),
    ("get_price", {"order_book_ids": CN, "start_date": "2025-06-02", "end_date": "2025-06-06", "frequency": "1m"}),
    ("get_price", {"order_book_ids": CN, "start_date": "2025-06-02", "end_date": "2025-06-06", "adjust_type": "both"}),
    ("get_price", {"order_book_ids": CN, "start_date": "2025-06-02", "end_date": "2025-06-06", "fields": ["vwap"]}),
    ("get_price", {"order_book_ids": ["NOPE.XSHG"], "start_date": "2025-06-02", "end_date": "2025-06-06"}),
    ("get_price_coverage", {}),
    ("get_price_coverage", {"market": "us"}),
    # corporate actions
    ("get_dividends", {"order_book_ids": CN, "start_date": "2020-01-01", "end_date": "2025-12-31"}),
    ("get_dividends", {"order_book_ids": CN, "start_date": "2025-12-31", "end_date": "2020-01-01"}),
    ("get_splits", {"order_book_ids": US, "start_date": "2015-01-01", "end_date": "2025-12-31"}),
    ("get_allotments", {"order_book_ids": CN, "start_date": "1995-01-01", "end_date": "2025-12-31"}),
    ("get_spinoffs", {"order_book_ids": US, "start_date": "2015-01-01", "end_date": "2025-12-31"}),
    ("get_spinoffs", {"order_book_ids": CN}),
    # exfactor
    ("get_ex_factor", {"order_book_ids": CN, "start_date": "2020-01-01", "end_date": "2025-12-31"}),
    ("get_ex_factor", {"order_book_ids": CN, "start_date": "2025-12-31", "end_date": "2020-01-01"}),
    # financials
    ("get_pit_financials_ex", {"order_book_ids": CN[:2], "fields": ["total_operating_revenue", "net_income_parent"],
                               "start_quarter": "2024q1", "end_quarter": "2024q4"}),
    ("get_pit_financials_ex", {"order_book_ids": CN[:2], "fields": ["total_operating_revenue"], "start_quarter": "2024",
                               "end_quarter": "2024q4"}),
    ("get_pit_financials_ex", {"order_book_ids": CN[:2] + ["AAPL.US"], "fields": ["assets"], "start_quarter": "2024q1",
                               "end_quarter": "2024q4", "as_of": "2024-11-01", "statements": "all"}),
    ("get_pit_financials_ex", {"order_book_ids": CN[:2], "fields": ["assets"], "start_quarter": "2024q1",
                               "end_quarter": "2024q4", "statements": "some"}),
    ("get_financial_metrics", {"order_book_ids": CN[:2] + ["AAPL.US"], "fields": ["roe_lf", "revenue_ttm"],
                               "start_date": "2024-11-01", "end_date": "2024-11-05"}),
    ("get_financial_metrics", {"order_book_ids": CN[:1], "fields": ["roe_lf"]}),
    # factors
    ("list_factor_libraries", {}),
    ("list_factors", {"library": "system/barra-cne5"}),
    ("get_factor_exposure", {"order_book_ids": CN[:2], "factor_names": "system/barra-cne5",
                             "start_date": "2026-09-07", "end_date": "2026-09-10"}),
    ("get_factor_exposure", {"order_book_ids": CN, "factor_names": ["system/alpha158/KMID", "system/barra-cne5-descriptor/LNCAP"],
                             "start_date": "20260910", "end_date": "2026-09-10"}),
    ("get_factor_exposure", {"order_book_ids": CN[:2], "factor_names": ["system/barra-cne5/SIZE"],
                             "start_date": "2026-09-10", "end_date": "2026-09-10", "universe": CN}),
    ("get_factor_exposure", {"order_book_ids": CN[:1], "factor_names": "SIZE", "start_date": "2026-09-10",
                             "end_date": "2026-09-10"}),
    ("get_factor_exposure", {"order_book_ids": CN[:1], "factor_names": "system/qlib", "start_date": "2026-09-10",
                             "end_date": "2026-09-01"}),
    # index, industry, theme: members and weights
    ("get_instrument_indices", {"order_book_ids": CN, "as_of": "2024-06-28"}),
    ("get_instrument_indices", {"order_book_ids": "600000.XSHG", "source": "CSI"}),
    ("get_index_constituents", {"order_book_id": "000300.XSHG", "as_of": "2024-06-28"}),
    ("get_index_constituents", {"order_book_id": "NOPE.XSHG"}),
    ("get_index_weights", {"order_book_id": "000300.XSHG", "as_of": "2024-06-28"}),
    ("get_instrument_industry", {"order_book_ids": CN}),
    ("get_instrument_industry", {"order_book_ids": CN, "source": "SW", "level": 2, "as_of": "2024-06-28"}),
    ("get_industry_constituents", {"order_book_id": "480000.SW"}),
    ("get_industry_constituents", {"order_book_id": "480000.SW", "as_of": "2024-06-28"}),
    ("get_industry_weights", {"order_book_id": "480000.SW", "as_of": "2024-06-28"}),
    ("get_instrument_themes", {"order_book_ids": CN, "source": "THS"}),
    ("get_theme_constituents", {"order_book_id": "300900.THS"}),
    ("get_theme_weights", {"order_book_id": "300900.THS"}),
    # shares, quotes
    ("get_shares", {"order_book_ids": CN, "start_date": "2025-01-01", "end_date": "2025-06-30"}),
    ("get_turnover_rate", {"order_book_ids": CN, "start_date": "2025-06-02", "end_date": "2025-06-30"}),
    ("get_turnover_rate", {"order_book_ids": CN + ["AAPL.US"], "start_date": "2025-06-02", "end_date": "2025-06-06"}),
    ("get_turnover_rate", {"order_book_ids": CN, "end_date": "2025-06-30"}),
    ("get_shares", {"order_book_ids": CN, "fields": ["float"]}),
    ("get_shares", {"order_book_ids": CN + ["AAPL.US"], "start_date": "2025-06-02", "end_date": "2025-06-06",
                    "fields": ["issued_shares", "tradable_shares"], "as_of": "2025-06-30"}),
    ("get_last_quotes", {"order_book_ids": CN}),
]


# ---------------------------------------------------------------- one form for both answers

def plain(value):
    """A scalar in the form libfinance-call prints."""
    import numpy as np
    import pandas as pd

    if value is None:
        return None
    if isinstance(value, str):
        return http_plain(value)  # an ISO timestamp string as its day, as on the other sides
    if isinstance(value, float) and math.isnan(value):
        return None
    if value is pd.NaT:
        return None
    if isinstance(value, (pd.Timestamp, datetime.datetime, datetime.date, np.datetime64)):
        return pd.Timestamp(value).strftime("%Y-%m-%d")
    if isinstance(value, np.generic):
        return plain(value.item())
    if isinstance(value, np.ndarray):
        return [plain(v) for v in value.tolist()]
    import dataclasses
    if dataclasses.is_dataclass(value) and not isinstance(value, type):   # Quote: a presentation of the dict
        return plain(dataclasses.asdict(value))
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value


def python_form(value):
    import pandas as pd

    if isinstance(value, pd.DataFrame):
        frame = value.reset_index() if any(name is not None for name in value.index.names) else value
        return {"columns": [str(c) for c in frame.columns],
                "rows": [[plain(v) for v in row] for row in frame.itertuples(index=False, name=None)]}
    if isinstance(value, pd.DatetimeIndex):
        return [plain(v) for v in value]
    if isinstance(value, list) and value and type(value[0]).__name__ == "Instrument":
        return [plain(item.__dict__) for item in value]
    if type(value).__name__ == "Instrument":
        return [plain(value.__dict__)]  # C++ always answers a list
    if value is None:
        return None
    return plain(value)


def by_column(table):
    """{column: [values]} -- column order is not part of the contract, the values are."""
    if not isinstance(table, dict) or "columns" not in table:
        return table
    return {name: [row[i] for row in table["rows"]] for i, name in enumerate(table["columns"])}


#: integers beyond 2**53 (nanosecond timestamps) are read as doubles in JavaScript: equal when they round alike
_EXACT = 2 ** 53


def same(a, b):
    if (type(a) is int and type(b) is int and max(abs(a), abs(b)) > _EXACT):
        return float(a) == float(b)
    if isinstance(a, float) or isinstance(b, float):
        if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
            return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12)
        return False
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


# ---------------------------------------------------------------- the two sides

ERROR_KINDS = {"TypeError": "ValueError", "AssertionError": "ValueError"}


def python_side(name, args):
    import libfinance

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            answer = ("ok", by_column(python_form(getattr(libfinance, name)(**args))))
        except Exception as error:  # noqa: BLE001
            kind = type(error).__name__
            message = str(error)
            if hasattr(error, "kind") and hasattr(error, "message"):  # RpcError and its subclasses: the server's kind
                kind, message = (error.kind or kind), error.message
            answer = ("error", (ERROR_KINDS.get(kind, kind), message.rstrip()))
    # libfinance's own warnings are UserWarnings; pandas' FutureWarnings and the like are not ours
    return answer, [str(w.message) for w in caught if w.category is UserWarning]


def cpp_side(call, name, args):
    done = subprocess.run([call, name, json.dumps(args)], capture_output=True, text=True)
    lines = done.stderr.strip().splitlines()
    warned = [line[len("warning: "):] for line in lines if line.startswith("warning: ")]
    # the error comes last and may span lines ("<Kind>: <message ...>")
    error = "\n".join(line for line in lines if not line.startswith("warning: "))
    if done.returncode != 0:
        if not error:
            return ("crash", done.returncode), warned
        kind, _, message = error.partition(": ")
        return ("error", (kind, message)), warned
    return ("ok", by_column(http_plain(json.loads(done.stdout)))), warned


#: plain() writes every timestamp as its day; HTTP's ISO timestamps are compared the same way
_ISO_DAY = __import__("re").compile(r"^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$")


def http_plain(value):
    """An HTTP JSON value in the form plain() gives: midnight timestamps and days as ISO days."""
    if isinstance(value, str):
        m = _ISO_DAY.match(value)
        return m.group(1) if m else value
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, dict):
        if set(value) == {"columns", "rows"}:
            return {"columns": [str(c) for c in value["columns"]],
                    "rows": [[http_plain(v) for v in row] for row in value["rows"]]}
        return {str(k): http_plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [http_plain(v) for v in value]
    return value


def present(name, value, contract):
    """What the clients do to the wire answer for their users (contract functions[].present): column renames,
    a list of records as a table, one instrument as a list (C++ and the comparison always use lists)."""
    rules = next((f.get("present") or {} for f in contract["functions"] if f["name"] == name), {})
    return as_list(name, apply_rules(value, rules))


def as_list(name, value):
    """One instrument as a list: C++ always answers a list, and the comparison uses lists."""
    if name == "instruments" and isinstance(value, dict) and "order_book_id" in value:
        return [value]
    return value


def apply_rules(value, rules):
    if isinstance(value, dict) and "columns" in value and rules.get("rename"):
        value = dict(value, columns=[rules["rename"].get(c, c) for c in value["columns"]])
    if rules.get("records") and isinstance(value, list):
        columns = rules["records"]
        value = {"columns": columns, "rows": [[item.get(c) for c in columns] for item in value]}
    return value


class TsSide:
    """The TypeScript client, one node process for all cases (ts_call.mjs)."""

    def __init__(self, base, cafile=None):
        env = dict(os.environ)
        if cafile:
            env["NODE_EXTRA_CA_CERTS"] = cafile
        self.base, self.env = base, env
        self.script = str(pathlib.Path(__file__).with_name("ts_call.mjs"))
        self.proc = subprocess.Popen(["node", self.script, base], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     text=True, env=env)

    def names(self):
        done = subprocess.run(["node", self.script, self.base, "--list"], capture_output=True, text=True, env=self.env)
        return set(done.stdout.split())

    def __call__(self, name, args):
        self.proc.stdin.write(json.dumps({"name": name, "args": args}) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            return ("crash", self.proc.poll()), []
        reply = json.loads(line)
        if "error" in reply:
            kind, message = reply["error"]
            return ("error", (kind, str(message).rstrip())), reply.get("notices", [])
        return ("ok", by_column(as_list(name, http_plain(reply["ok"])))), reply.get("notices", [])


CLI = str(ROOT / "cli" / "dist" / "libfinance.mjs")
#: contract functions the CLI does not offer: the ticket only opens a WebSocket
NOT_IN_CLI = {"issue_quote_ticket"}


def run_cli(base, cafile, *args, stdin=""):
    env = dict(os.environ, LIBFINANCE_HTTP_URL=base)
    if cafile:
        env["NODE_EXTRA_CA_CERTS"] = cafile
    return subprocess.run(["node", CLI, *args], input=stdin, capture_output=True, text=True, env=env)


def cli_side(base, name, args, cafile=None):
    """The libfinance command (cli/dist, built): --full, so that a large answer comes whole."""
    done = run_cli(base, cafile, "call", name, "-", "--full", "--timeout", "120", stdin=json.dumps(args))
    if done.returncode:
        if done.stdout:
            return ("crash", "stdout after a failure: " + done.stdout[:200]), []
        error = json.loads(done.stderr)["error"]
        return ("error", (error["kind"] or "HTTP{}".format(error["status"]), error["message"].rstrip())), []
    out = json.loads(done.stdout)
    value = {"table": lambda: {"columns": out["columns"], "rows": out["rows"]},
             "list": lambda: out["items"], "value": lambda: out["value"]}[out["type"]]()
    notices = [w["message"] for w in out["warnings"] if w["code"] == "server_notice"]
    return ("ok", by_column(as_list(name, http_plain(value)))), notices


def http_side(base, name, args, cafile=None, contract=None):
    import ssl
    import urllib.error
    import urllib.request

    body = json.dumps(args).encode()
    request = urllib.request.Request(base.rstrip("/") + "/v1/" + name, data=body, method="POST",
                                     headers={"Content-Type": "application/json", "Accept": "application/json"})
    context = ssl.create_default_context(cafile=cafile) if base.startswith("https") else None
    try:
        with urllib.request.urlopen(request, timeout=120, context=context) as response:
            notices = response.headers.get_all("X-Libfinance-Notice") or []
            answer = ("ok", by_column(present(name, http_plain(json.loads(response.read())), contract or {"functions": []})))
    except urllib.error.HTTPError as error:
        notices = error.headers.get_all("X-Libfinance-Notice") or []
        try:
            payload = json.loads(error.read())
        except ValueError:
            payload = {}
        answer = ("error", (payload.get("kind") or "HTTP{}".format(error.code), str(payload.get("message", "")).rstrip()))
    return answer, [__import__("urllib.parse").parse.unquote(n) for n in notices]


#: live answers: fields that move between the sides' calls (a quote's data_time is refreshed as time passes)
LIVE_FIELDS = {"get_last_quotes": ("data_time",)}


def without_live(name, answer):
    fields = LIVE_FIELDS.get(name)
    if not fields or answer[0] != "ok" or not isinstance(answer[1], dict):
        return answer
    return (answer[0], {code: ({k: v for k, v in q.items() if k not in fields} if isinstance(q, dict) else q)
                        for code, q in answer[1].items()})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--call", help="cpp/build/tools/libfinance-call (the C++ side)")
    parser.add_argument("--http", help="base URL of the same server's HTTP port (the HTTP side)")
    parser.add_argument("--ts", help="base URL for the TypeScript client (ts/dist, built) -- the TypeScript side")
    parser.add_argument("--cli", help="base URL for the libfinance command (cli/dist, built) -- the CLI side")
    parser.add_argument("--cafile", help="CA for a self-signed HTTPS server")
    parser.add_argument("--only", help="run the cases of one function")
    opts = parser.parse_args()

    contract = json.loads((ROOT / "contract" / "contract.json").read_text())
    declared = {entry["name"] for entry in contract["functions"]}
    if not (opts.call or opts.http or opts.ts or opts.cli):
        parser.error("give --call, --http, --ts, --cli or several")
    sides = []
    if opts.call:
        sides.append(("c++", lambda name, args: cpp_side(opts.call, name, args)))
    if opts.http:
        sides.append(("http", lambda name, args: http_side(opts.http, name, args, opts.cafile, contract)))
    failures = 0
    if opts.ts:
        ts = TsSide(opts.ts, opts.cafile)
        sides.append(("ts", ts))
        missing = declared - ts.names()
        if missing:
            failures += 1
            print("DIFF  TypeScript client lacks contract functions: {}".format(sorted(missing)))
    if opts.cli:
        sides.append(("cli", lambda name, args: cli_side(opts.cli, name, args, opts.cafile)))
        listed = {f["name"] for f in json.loads(run_cli(opts.cli, opts.cafile, "list").stdout)}
        paths = json.loads((ROOT / "contract" / "openapi.json").read_text())["paths"]
        served = {p[len("/v1/"):] for p in paths if p.startswith("/v1/")} - NOT_IN_CLI
        if listed != served:
            failures += 1
            print("DIFF  CLI functions vs openapi.json: {}".format(sorted(listed ^ served)))
    implemented = (set(subprocess.run([opts.call, "--list"], capture_output=True, text=True).stdout.split())
                   if opts.call else declared)
    if implemented != declared:
        failures += 1
        print("DIFF  C++ functions vs contract: missing {}, extra {}".format(
            sorted(declared - implemented), sorted(implemented - declared)))
    uncovered = declared - {name for name, _ in CASES}
    if uncovered:
        print("note: no case for {}".format(sorted(uncovered)))

    for name, args in CASES:
        if opts.only and name != opts.only:
            continue
        want, want_warned = python_side(name, args)
        want = without_live(name, want)
        answers = [(label, without_live(name, got), warned) for label, side in sides
                   if not (label == "cli" and name in NOT_IN_CLI) for got, warned in [side(name, args)]]
        differing = [(label, got, got_warned) for label, got, got_warned in answers
                     if not (same(list(want), list(got)) and sorted(want_warned) == sorted(got_warned))]
        failures += bool(differing)
        columns = list(want[1].values()) if want[0] == "ok" and isinstance(want[1], dict) else []
        size = len(columns[0]) if columns and isinstance(columns[0], list) else ""
        label = "{}({}) {}".format(name, json.dumps(args, ensure_ascii=False)[:100], size)
        print("{:<5} {}{}".format("ok" if not differing else "DIFF", label,
                                  "" if not differing else "  [" + ", ".join(d[0] for d in differing) + "]"))
        if differing:
            print("    python: {} warnings={}".format(str(want)[:400], want_warned))
            for side_label, got, got_warned in differing:
                print("    {:<7} {} warnings={}".format(side_label + ":", str(got)[:400], got_warned))
    print("\n{} cases, {} differ".format(len(CASES), failures))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
