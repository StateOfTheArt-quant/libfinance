#!/usr/bin/env python3
"""Generate the HTTP API's OpenAPI 3.1 description from the contract.

    python contract/openapi.py                       # contract.json + capabilities.json -> openapi.json
    python contract/openapi.py --check               # exit 1 if openapi.json is stale (CI)
    python contract/openapi.py --fetch-capabilities https://libfinance.tech:8443 [--cacert ca.pem]

Inputs (both in contract/):
  contract.json      the wire functions (POST /v1/<name>), their parameters and how answers are encoded.
                     Parameter types come from the user functions that call each wire function.
  capabilities.json  a snapshot of the server's describe_capabilities: which parameters are required,
                     the server's defaults and a one-line summary. Optional: without it every
                     parameter is optional and descriptions come from the contract notes alone.

The server is the authority: this file documents it, it does not change what the server accepts.
"""

import argparse
import json
import os
import ssl
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CONTRACT = os.path.join(HERE, "contract.json")
CAPABILITIES = os.path.join(HERE, "capabilities.json")
OUT = os.path.join(HERE, "openapi.json")

ARROW = "application/vnd.apache.arrow.stream"

# Parameters of wire functions that no user function names with a type (types the contract leaves to
# the wire): name -> contract type.
WIRE_PARAM_TYPES = {
    "market": "str",
    "type": "str_or_list?",
    "library": "str?",
    "order_book_ids": "str_or_list",
}

# Functions the server serves outside the data contract that HTTP callers use.
EXTRA_PATHS = {
    "issue_quote_ticket": {
        "summary": "签发实时行情票据（PASETO v4.public），用于登录行情网关（WebSocket / DYN1）。",
        "description": (
            "不登录时按调用方 IP 签发最低一档的 grant。被封禁的 IP 得到 403。"
            "票据放在 WebSocket 连上后的第一条消息里（{\"op\":\"login\",\"ticket\":...}），不要放进 URL。"),
        "response": {
            "type": "object",
            "required": ["token", "expires_at", "grant"],
            "properties": {
                "token": {"type": "string", "description": "票据（v4.public....）"},
                "jti": {"type": "string"},
                "expires_at": {"type": "integer", "description": "到期时刻（Unix 秒）"},
                "gateways": {"type": "string", "description": "DYN1（TCP）网关地址 host:port"},
                "grant": {
                    "type": "object",
                    "properties": {
                        "markets": {"type": "array", "items": {"type": "string"}},
                        "max_conns": {"type": "integer"},
                        "max_msgs_per_sec": {"type": "integer"},
                        "max_subscriptions": {"type": "integer"},
                        "sub_all": {"type": "boolean"},
                    },
                },
            },
        },
    },
}


def schema_for(ctype):
    """contract type (str | int | bool | date | T? | list[T] | str_or_list) -> JSON schema."""
    if not ctype:
        return {}
    if ctype.endswith("?"):
        inner = schema_for(ctype[:-1])
        return {"anyOf": [inner, {"type": "null"}]} if inner else {}
    if ctype.startswith("list[") and ctype.endswith("]"):
        return {"type": "array", "items": schema_for(ctype[5:-1])}
    return {
        "str": {"type": "string"},
        "int": {"type": "integer"},
        "bool": {"type": "boolean"},
        "date": {"type": "string", "format": "date"},
        "str_or_list": {"anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]},
    }.get(ctype, {})


def param_types(contract):
    """wire name -> {param -> contract type}, from the user functions that call it (the function of
    the same name first), then any function, then WIRE_PARAM_TYPES."""
    by_wire, anywhere = {}, {}
    for fn in contract["functions"]:
        for p in fn["params"]:
            anywhere.setdefault(p["name"], p["type"])
    for fn in sorted(contract["functions"], key=lambda f: 0 if f["name"] in f.get("wire", []) else 1):
        for wire in fn.get("wire", []):
            types = by_wire.setdefault(wire, {})
            for p in fn["params"]:
                if p["name"] in contract["wire"].get(wire, {}).get("params", []):
                    types.setdefault(p["name"], p["type"])
    out = {}
    for wire, spec in contract["wire"].items():
        types = by_wire.get(wire, {})
        out[wire] = {p: types.get(p) or WIRE_PARAM_TYPES.get(p) or anywhere.get(p) for p in spec["params"]}
    return out


def param_docs(contract):
    """wire name -> {param -> {description, enum}}: the function of the same name documents them; a wire
    function no user function wraps carries its own `param_docs`."""
    functions = {fn["name"]: fn for fn in contract["functions"]}
    out = {}
    for wire, spec in contract["wire"].items():
        documented = {p["name"]: p for p in functions.get(wire, {}).get("params", [])}
        documented.update(spec.get("param_docs", {}))
        out[wire] = {p: {k: documented[p][k] for k in ("description", "enum") if k in documented[p]}
                     for p in spec["params"] if p in documented}
    return out


def with_enum(schema, values):
    """The schema with its strings limited to `values` (the items, where it takes a list)."""
    if schema.get("type") == "string":
        return {**schema, "enum": values}
    if "anyOf" in schema:
        return {**schema, "anyOf": [with_enum(s, values) for s in schema["anyOf"]]}
    if schema.get("type") == "array":
        return {**schema, "items": with_enum(schema["items"], values)}
    return schema


def load_capabilities(path):
    if not os.path.exists(path):
        return {}
    caps = json.load(open(path, encoding="utf-8"))
    return {c["name"]: c for c in caps.get("capabilities", [])}


def error_response(description, headers=None):
    r = {"description": description, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}}
    if headers:
        r["headers"] = headers
    return r


def common_errors():
    return {
        "400": error_response("参数错误（缺少必填参数、类型不对、未知代码等）"),
        "403": error_response("权限不足（档位不够，或该 IP 被封禁）"),
        "404": error_response("没有这个函数"),
        "406": error_response("Accept 不含服务端能给的格式"),
        "413": error_response("请求体过大，或应答超过单次上限 / json_max_rows（改用 Arrow）"),
        "415": error_response("请求体不是 JSON（要带 Content-Type: application/json）"),
        "429": error_response("限流（rps）或今日字节额度用尽", {"Retry-After": {"$ref": "#/components/headers/RetryAfter"}}),
        "503": error_response("该能力暂不可用（数据未就绪、服务端没接行情等）"),
        "500": error_response("服务端内部错误"),
    }


def ok_response(returns, note):
    headers = {
        "X-Quota-Used-Bytes": {"$ref": "#/components/headers/QuotaUsed"},
        "X-Quota-Limit-Bytes": {"$ref": "#/components/headers/QuotaLimit"},
        "X-Libfinance-Clamped": {"$ref": "#/components/headers/Clamped"},
    }
    if returns == "dataframe":
        content = {
            "application/json": {"schema": {"$ref": "#/components/schemas/Table"}},
            ARROW: {"schema": {"type": "string", "contentMediaType": ARROW,
                               "description": "Arrow IPC stream。`;codec=zstd` = 服务端原样字节（body 压缩）；不带 codec = 无压缩 IPC（可再加 Content-Encoding）"}},
        }
        desc = "表格。默认 JSON {columns, rows}；Accept: " + ARROW + " 得 Arrow"
    elif returns == "datetime_index":
        content = {"application/json": {"schema": {"type": "array", "items": {"type": "string", "format": "date-time"}}}}
        desc = "日期列表（ISO 8601，按日）"
    else:
        content = {"application/json": {"schema": {}}}
        desc = "JSON 值"
    if note:
        desc += "。" + note
    return {"description": desc, "headers": headers, "content": content}


def operation(name, spec, types, caps, contract=None, docs=None):
    cap = caps.get(spec.get("target") or "", {})
    cap_params = {p["name"]: p for p in cap.get("params", [])}
    if spec.get("target") is None and contract is not None:
        # a function the server implements itself: required parameters and defaults are the contract's own
        for fn in contract["functions"]:
            if fn["name"] == name:
                cap_params = {p["name"]: {"required": "default" not in p, "default": p.get("default")}
                              for p in fn["params"]}
    props, required = {}, []
    for p in spec["params"]:
        s = dict(schema_for(types.get(p)))
        doc = (docs or {}).get(p, {})
        if "enum" in doc:
            s = with_enum(s, doc["enum"])
        if "description" in doc:
            s["description"] = doc["description"]
        cp = cap_params.get(p)
        if cp is not None:
            if cp.get("required"):
                required.append(p)
            elif cp.get("default") is not None:
                s["default"] = cp["default"]
        props[p] = s
    if name == "get_last_quotes":
        required = ["order_book_ids"]
    body = {"type": "object", "properties": props, "additionalProperties": False}
    if required:
        body["required"] = required
    op = {
        "operationId": name.replace(".", "_"),
        "summary": spec.get("summary") or cap.get("summary") or spec.get("note") or name,
        "tags": [name.split(".")[0] if "." in name else (cap.get("namespace") or "service")],
        "requestBody": {"required": False, "content": {"application/json": {"schema": body}}},
        "responses": {"200": ok_response(spec["returns"], spec.get("note")), **common_errors()},
        "x-libfinance-returns": spec["returns"],
    }
    if spec.get("target"):
        op["x-libfinance-target"] = spec["target"]
    if cap.get("limits"):
        op["x-libfinance-limits"] = cap["limits"]
    function = next((fn for fn in (contract or {}).get("functions", []) if fn["name"] == name), {})
    if function.get("columns"):
        # the table's fixed columns as the clients show them (after x-libfinance-present): name, meaning, unit
        op["x-libfinance-columns"] = function["columns"]
    present = function.get("present")
    if present:
        # what every client does to this answer for its users (rename columns, index, records as a table)
        op["x-libfinance-present"] = present
    return op


def build(contract, caps):
    types = param_types(contract)
    docs = param_docs(contract)
    paths = {}
    for name, spec in contract["wire"].items():
        paths["/v1/" + name] = {"post": operation(name, spec, types[name], caps, contract, docs[name])}
    for name, extra in EXTRA_PATHS.items():
        paths["/v1/" + name] = {"post": {
            "operationId": name, "summary": extra["summary"], "description": extra["description"],
            "tags": ["live_quote"],
            "requestBody": {"required": False, "content": {"application/json": {"schema": {"type": "object"}}}},
            "responses": {"200": {"description": "票据", "content": {"application/json": {"schema": extra["response"]}}},
                          **common_errors()},
            "x-libfinance-returns": "raw",
        }}
    paths["/healthz"] = {"get": {
        "operationId": "healthz", "summary": "存活探测，不经过任何函数", "tags": ["service"],
        "responses": {"200": {"description": "ok", "content": {"text/plain": {"schema": {"type": "string"}}}}},
    }}
    return {
        "openapi": "3.1.0",
        "info": {
            "title": "libfinance HTTP API",
            "version": contract["version"],
            "description": (
                "libfinance 数据服务的 HTTP 接口：POST /v1/<函数名>，请求体是参数的 JSON 对象。"
                "与 TCP 二进制协议共用同一组函数、同一套额度与封禁。不登录，额度按调用方 IP 计。"
                "由 contract/openapi.py 从 contract.json 生成，勿手改。说明见 docs/http-api.md。"),
        },
        "servers": [{"url": "https://libfinance.tech:8443"}],
        "paths": paths,
        "components": {
            "schemas": {
                "Table": {
                    "type": "object", "required": ["columns", "rows"],
                    "properties": {
                        "columns": {"type": "array", "items": {"type": "string"}},
                        "rows": {"type": "array", "items": {"type": "array"}},
                    },
                },
                "Error": {
                    "type": "object", "required": ["code", "message"],
                    "properties": {
                        "code": {"type": "integer", "description": "错误码（与二进制协议相同）"},
                        "kind": {"type": "string", "description": "错误类别，如 CapabilityArgumentError、PermissionError"},
                        "message": {"type": "string"},
                        "reason": {"type": "string", "description": "429 / 413：rps、daily_bytes 或 response_too_large"},
                        "retry_after": {"type": "number", "description": "多少秒后可重试"},
                    },
                },
            },
            "headers": {
                "QuotaUsed": {"description": "调用后今日已用字节", "schema": {"type": "integer"}},
                "QuotaLimit": {"description": "今日字节额度（0 = 不限）", "schema": {"type": "integer"}},
                "Clamped": {"description": "档位限制改写了参数，如 clamp_date_window start_date=...", "schema": {"type": "string"}},
                "RetryAfter": {"description": "秒", "schema": {"type": "integer"}},
            },
        },
    }


def render(doc):
    return json.dumps(doc, ensure_ascii=False, indent=1) + "\n"


def fetch_capabilities(base, cacert):
    ctx = ssl.create_default_context(cafile=cacert) if cacert else None
    req = urllib.request.Request(base.rstrip("/") + "/v1/describe_capabilities", data=b"{}",
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, context=ctx, timeout=30) as r:
        caps = json.load(r)
    caps = {"schema_version": caps.get("schema_version"),
            "capabilities": [{k: c[k] for k in ("name", "namespace", "params", "returns", "summary", "limits") if k in c}
                             for c in caps.get("capabilities", [])]}
    with open(CAPABILITIES, "w", encoding="utf-8") as f:
        f.write(json.dumps(caps, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    print("wrote", CAPABILITIES, len(caps["capabilities"]), "capabilities")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="fail if openapi.json is not up to date")
    ap.add_argument("--fetch-capabilities", metavar="BASE_URL", help="refresh capabilities.json from a server first")
    ap.add_argument("--cacert", help="CA file for --fetch-capabilities (self-signed deployments)")
    args = ap.parse_args()
    if args.fetch_capabilities:
        fetch_capabilities(args.fetch_capabilities, args.cacert)
    doc = render(build(json.load(open(CONTRACT, encoding="utf-8")), load_capabilities(CAPABILITIES)))
    if args.check:
        current = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if current != doc:
            sys.exit("contract/openapi.json is stale: run python contract/openapi.py")
        print("openapi.json up to date")
        return
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(doc)
    print("wrote", OUT, len(json.loads(doc)["paths"]), "paths")


if __name__ == "__main__":
    main()
