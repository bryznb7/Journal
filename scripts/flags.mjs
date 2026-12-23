#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY = new URL("../apps/web/lib/flags.json", import.meta.url);
const NAME = /^[a-z][a-z0-9-]*$/;
const DAY = 86_400_000;

const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

export function registryProblems(registry) {
  return Object.entries(registry).flatMap(([name, flag]) => [
    !NAME.test(name) && `${name}: the name must match ${NAME.source}`,
    !isDate(flag?.since) && `${name}: since must be a YYYY-MM-DD date`,
    !(Number.isInteger(flag?.issue) && flag.issue > 0) && `${name}: issue must be an issue number`,
    typeof flag?.on !== "boolean" && `${name}: on must be true or false`,
  ].filter(Boolean));
}

export function staleFlags(registry, today, days = 60) {
  return Object.entries(registry)
    .filter(([, flag]) => (Date.parse(today) - Date.parse(flag.since)) / DAY > days)
    .map(([name, flag]) => `${name} since ${flag.since} (#${flag.issue})`);
}

function main([command, option, value]) {
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8"));
  if (command === "all" && !option) {
    console.log(Object.keys(registry).join(","));
    return 0;
  }
  if (command === "stale" && (!option || (option === "--today" && isDate(value)))) {
    for (const line of staleFlags(registry, value ?? new Date().toISOString().slice(0, 10))) console.log(line);
    return 0;
  }
  if (command === "check" && !option) {
    const problems = registryProblems(registry);
    for (const line of problems) console.error(line);
    return problems.length ? 1 : 0;
  }
  console.error("usage: node scripts/flags.mjs all | stale [--today YYYY-MM-DD] | check");
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
