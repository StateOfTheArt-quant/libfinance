#!/usr/bin/env node
// package.json's version must be the repository's one version (../VERSION), which the Python and C++ clients
// share: one tag v<VERSION> publishes PyPI and npm together (.github/workflows/*-publish.yml).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;
const repo = readFileSync(join(here, "..", "..", "VERSION"), "utf8").trim();
if (pkg !== repo) {
  console.error(`ts/package.json version ${pkg} is not VERSION ${repo}: set it with npm version ${repo} --no-git-tag-version`);
  process.exit(1);
}
console.log(`package.json version ${pkg} = VERSION`);
