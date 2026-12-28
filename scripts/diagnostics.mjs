#!/usr/bin/env node

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { quotedTexts } from "./diagnostic-quotes.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const USAGE = `Usage:
  npm run list:diagnostics
  npm run check:diagnostics
  npm run check:diagnostics -- --wording [folder]`;

const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "out", "coverage"]);
const TABLE_FILE = /\.diagnostics\.ts$/;
const SOURCE_FILE = /\.[cm]?tsx?$/;
const TEST_PATH = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[^/]+$/;
const TEST_FILE = /\.(?:[cm]?[jt]sx?|json|snap|sd|luau|txt|md)$/;
const LUAU_CASES = "packages/sparkdown/test/luau-conformance/typecheck/";
const HELPER_FILE = "packages/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts";
const BLANK = /\{\{([^{}]*)\}\}/g;
const BLANK_NAME = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const CODE_SPAN = /`[^`]*`/g;

function filesUnder(root, directory = "") {
  const found = readdirSync(path.join(root, directory), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  return found.flatMap((entry) => {
    const file = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name) ? [] : filesUnder(root, file);
    return entry.isFile() ? [file] : [];
  });
}

export async function readEntries(root, files = filesUnder(root)) {
  const entries = [];
  for (const file of files.filter((name) => TABLE_FILE.test(name) && !TEST_PATH.test(name))) {
    const { default: table } = await import(pathToFileURL(path.join(root, file)).href);
    if (!table || typeof table !== "object") throw new Error(`${file} exports no table; its default export is one defineDiagnostics call`);
    for (const [code, { severity, text, example, note }] of Object.entries(table)) entries.push({ file, code, severity, text, example, note });
  }
  return entries;
}

export const upstreamFiles = (root, files) =>
  files.filter(
    (file) =>
      file !== HELPER_FILE &&
      SOURCE_FILE.test(file) &&
      !TEST_PATH.test(file) &&
      /\breportUpstream\s*\(/.test(readFileSync(path.join(root, file), "utf8")),
  );

const groupsOf = (entries, key) => {
  const groups = new Map();
  for (const entry of entries) groups.set(key(entry), [...(groups.get(key(entry)) ?? []), entry]);
  return [...groups.values()].filter((group) => group.length > 1);
};

const place = ({ code, file }) => `\`${code}\` in ${file}`;

export function entryProblems(entries) {
  const repeatedCodes = groupsOf(entries, ({ code }) => code).map(
    (group) => `\`${group[0].code}\` is declared ${group.length} times: ${group.map(({ file }) => file).join(", ")}`,
  );
  const repeatedTexts = groupsOf(entries, ({ severity, text, note }) => JSON.stringify([severity, text, note])).map(
    (group) => `${group.map(place).join(" and ")} have the same severity, text and note; declare the diagnostic once and import its table`,
  );
  const blankNames = entries.flatMap((entry) =>
    [entry.text, entry.example, entry.note].flatMap((text) =>
      [...(text ?? "").matchAll(BLANK)]
        .filter(([, name]) => !BLANK_NAME.test(name))
        .map(([blank]) => `${place(entry)}: the blank \`${blank}\` is not lower-case words joined by \`_\``),
    ),
  );
  return [...repeatedCodes, ...repeatedTexts, ...blankNames];
}

const quotesOutsideCode = (text) => {
  const prose = text.replace(CODE_SPAN, "");
  return /["“”]/.test(prose) || /(?:^|[\s(])'[^']+'(?=[\s).,;:]|$)/.test(prose);
};

const WORDING_RULES = [
  ["starts with neither a capital letter nor a code span", ({ text }) => !/^(?:\p{Lu}|`|\{\{)/u.test(text)],
  ["has a sentence that ends without a full stop", ({ text }) => text.split("\n").some((line) => !line.trimEnd().endsWith("."))],
  ["quotes script text with quotation marks and not with backticks", ({ text }) => quotesOutsideCode(text)],
  [
    "holds an example outside `example`, or more than one",
    ({ text, example }) => /\be\.g\.|\bfor example\b|\n\s*>/i.test(text) || (example !== undefined && /\n|\be\.g\./.test(example)),
  ],
];

export const wordingProblems = (entries) =>
  entries.flatMap((entry) => WORDING_RULES.filter(([, breaks]) => breaks(entry)).map(([problem]) => `${place(entry)} ${problem}`));

export function quoteProblems(root, files, entries) {
  const tests = files.filter((file) => TEST_PATH.test(file) && TEST_FILE.test(file) && !TABLE_FILE.test(file) && !file.startsWith(LUAU_CASES));
  return quotedTexts(
    entries,
    tests.map((file) => ({ file, read: () => readFileSync(path.join(root, file), "utf8") })),
  ).map(({ file, line, quoted }) => `${file}:${line} quotes the text of ${quoted.map(place).join(" or ")}; assert its code and \`data.values\``);
}

const cell = (value) => (value ?? "").replaceAll("|", "\\|").replaceAll("\n", "<br>");

export function listing(entries, upstream) {
  const rows = entries.map(({ code, severity, text, example, note, file }) => [`\`${code}\``, severity, text, example, note, file]);
  return [
    "| Code | Severity | Text | Example | Note | File |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
    "",
    upstream.length ? "Files that call `reportUpstream`:" : "No file calls `reportUpstream`.",
    ...upstream.map((file) => `- ${file}`),
  ].join("\n");
}

const inFolder = (root, folder) => {
  const relative = path.relative(root, path.resolve(root, folder)).replaceAll(path.sep, "/");
  return ({ file }) => relative === "" || file.startsWith(`${relative}/`);
};

export async function main(args, { root = ROOT, print = console.log, printError = console.error } = {}) {
  const [command, ...rest] = args;
  const wording = rest.includes("--wording");
  const folders = rest.filter((arg) => arg !== "--wording");
  const isCheck = command === "check" && folders.length <= (wording ? 1 : 0) && !folders.some((folder) => folder.startsWith("-"));
  if (!isCheck && !(command === "list" && rest.length === 0)) {
    printError(USAGE);
    return 2;
  }
  const files = filesUnder(root);
  const entries = await readEntries(root, files);
  if (command === "list") {
    print(listing(entries, upstreamFiles(root, files)));
    return 0;
  }
  const worded = wording ? entries.filter(inFolder(root, folders[0] ?? ".")) : [];
  if (wording && worded.length === 0) {
    printError(`No *.diagnostics.ts table under ${folders[0] ?? "."}`);
    return 2;
  }
  const problems = [...entryProblems(entries), ...quoteProblems(root, files, entries), ...wordingProblems(worded)];
  if (problems.length > 0) {
    printError(problems.join("\n"));
    printError(`\n${problems.length} problem(s). docs/compiler/diagnostics.md states the rules.`);
    return 1;
  }
  print(`${entries.length} diagnostic(s) in ${new Set(entries.map(({ file }) => file)).size} table(s) follow the rules.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
