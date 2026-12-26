#!/usr/bin/env python3
"""contract.json's version must follow its interface. Compares the contract with another one (the PR's base):

    python contract/check_version.py BASE_CONTRACT.json [contract/contract.json]

The interface is everything but `version` and `notes`. Rules (0.x: the minor number is the breaking one):

    breaking change   0.y.z -> 0.(y+1).0     (from 1.0.0 on: x.y.z -> (x+1).0.0)
      a wire function or user function removed; a parameter removed, renamed, reordered, made required
      or given another type or default; a return encoding changed; a function's wire list shrunk
    compatible change 0.y.z -> 0.y.(z+1)     (from 1.0.0 on: x.y.z -> x.(y+1).0)
      a function added; an optional parameter appended; documentation (notes, summary, description, enum,
      columns, param_docs), targets, client remarks, a function's wire
      list (old wire functions stay: switching a function to a new one breaks no client) edited
    no change         any version (a renumbering alone passes)

A breaking change with only a patch bump fails, as does an interface change with the same version.
"""
import json
import re
import sys


def semver(text):
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", text or "")
    if not m:
        sys.exit(f"contract version {text!r} is not MAJOR.MINOR.PATCH")
    return tuple(int(x) for x in m.groups())


def interface(c):
    return {k: v for k, v in c.items() if k not in ("version", "notes")}


_REQUIRED = object()


def _param(p):
    """What a caller relies on: name, type, default (annotations such as client_only, description and enum are not interface)."""
    return (p["name"], p.get("type"), p.get("default", _REQUIRED))


def wire_params(entry):
    return list(entry.get("params", []))


def breaks(old, new):
    """Reasons the change breaks an existing caller ([] = compatible)."""
    why = []
    for name, o in old["wire"].items():
        n = new["wire"].get(name)
        if n is None:
            why.append(f"wire {name} removed")
            continue
        op, np_ = wire_params(o), wire_params(n)
        if np_[:len(op)] != op:
            why.append(f"wire {name}: parameters {op} -> {np_}")
        if o.get("returns") != n.get("returns"):
            why.append(f"wire {name}: returns {o.get('returns')} -> {n.get('returns')}")
    new_functions = {f["name"]: f for f in new["functions"]}
    for o in old["functions"]:
        name = o["name"]
        n = new_functions.get(name)
        if n is None:
            why.append(f"function {name} removed")
            continue
        op, np_ = [_param(p) for p in o["params"]], [_param(p) for p in n["params"]]
        if np_[:len(op)] != op:
            why.append(f"function {name}: parameters changed")
        elif any(p[2] is _REQUIRED for p in np_[len(op):]):
            why.append(f"function {name}: a required parameter added")
        if o.get("returns") != n.get("returns"):
            why.append(f"function {name}: returns changed")
    return why


def main(argv):
    if len(argv) not in (2, 3):
        sys.exit(__doc__)
    old = json.load(open(argv[1], encoding="utf-8"))
    new = json.load(open(argv[2] if len(argv) == 3 else "contract/contract.json", encoding="utf-8"))
    ov, nv = semver(old["version"]), semver(new["version"])
    if interface(old) == interface(new):
        print(f"contract interface unchanged ({old['version']} -> {new['version']})")
        return 0
    why = breaks(old, new)
    # the number that a breaking change must raise: minor in 0.x, major from 1.0.0
    level = 1 if nv[0] == 0 and ov[0] == 0 else 0
    if nv <= ov and nv[0] == ov[0]:
        sys.exit(f"contract changed but its version did not grow ({old['version']} -> {new['version']}): "
                 + ("breaking: " + "; ".join(why) if why else "a compatible change needs a patch bump in 0.x"))
    if why and nv[:level + 1] == ov[:level + 1]:
        need = f"{ov[0]}.{ov[1] + 1}.0" if level == 1 else f"{ov[0] + 1}.0.0"
        sys.exit(f"contract {old['version']} -> {new['version']} is breaking, so at least {need}: " + "; ".join(why))
    print(f"contract {old['version']} -> {new['version']}: " + ("breaking: " + "; ".join(why) if why else "compatible"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
