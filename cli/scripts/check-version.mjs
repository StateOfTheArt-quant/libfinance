#!/usr/bin/env node
// package.json's version is the repository's one version (../VERSION), like the clients'.
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const pkg = JSON.parse(read("../package.json")).version;
const repo = read("../../VERSION").trim();
if (pkg !== repo) {
  console.error(`cli/package.json version ${pkg} is not VERSION ${repo}: set it with npm version ${repo} --no-git-tag-version`);
  process.exit(1);
}
console.log(`package.json version ${pkg} = VERSION`);
