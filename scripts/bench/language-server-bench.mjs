#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANALYSIS_WORKER, bundleBench, count, TYPE_CHECK_FIGURES, value } from "./benchLauncher.mjs";
import { imageOptions, tokenAround } from "./preview-bench.mjs";
import { writePreviewFixture } from "./preview-fixture.mjs";

export const USAGE = [
  "node scripts/bench/language-server-bench.mjs (--project <dir> --line <N> --word <text> | --fixture)",
  "  --file <path>         the script to edit, inside the project (default main.sd)",
  "  --options <a,b,...>   what each sample puts in place of the word, in turn",
  "  --samples <K>         measured edits (default 12)",
  "  --warmup <W>          discarded edits first (default 4)",
  "  --json <file>         also write the report with every sample",
  "",
  "wall clock and process CPU:",
  "  compile               from handing over the edit (updateDocument) to compile() returning, without the type check",
  "  transport encode      encoding the program for the language server",
  "  together              both: how long an edit keeps the compiler's thread busy before its type check",
  ...TYPE_CHECK_FIGURES,
].join("\n");

export function projectFile(file) {
  const rel = file.split("\\").join("/").replace(/^\.\//, "");
  if (!rel || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split("/").some((part) => part === ".." || part === "" || part === ".")) {
    throw new Error(`--file is a path inside the project, such as Scripts/ui.sd: ${JSON.stringify(file)}`);
  }
  return rel;
}

export function parseLanguageServerBenchArgs(args) {
  const out = { file: "main.sd", samples: 12, warmup: 4 };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    switch (name) {
      case "--project":
        out.project = value(args, i++, name);
        break;
      case "--fixture":
        out.fixture = true;
        break;
      case "--file":
        out.file = projectFile(value(args, i++, name));
        break;
      case "--line":
        out.line = count(value(args, i++, name), name, 1);
        break;
      case "--word":
        out.word = value(args, i++, name);
        break;
      case "--options":
        out.options = value(args, i++, name).split(",").filter(Boolean);
        break;
      case "--samples":
        out.samples = count(value(args, i++, name), name, 1);
        break;
      case "--warmup":
        out.warmup = count(value(args, i++, name), name, 0);
        break;
      case "--json":
        out.json = value(args, i++, name);
        break;
      default:
        throw new Error(`unknown argument ${name}`);
    }
  }
  if (out.project && out.fixture) throw new Error("--project and --fixture are exclusive");
  if (!out.project && !out.fixture) throw new Error("pass --project <dir> or --fixture");
  if (out.project && (out.line == null || out.word == null)) throw new Error("--project needs --line <N> and --word <text>");
  if (out.fixture && out.file !== "main.sd" && (out.line == null || out.word == null)) throw new Error("--fixture --file needs --line <N> and --word <text>");
  return out;
}

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else out.push(full);
  }
  return out;
}

async function main(args) {
  if (args.includes("--help")) return console.log(USAGE);
  const options = parseLanguageServerBenchArgs(args);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "impower-language-server-bench-"));
  try {
    let { project, line, word } = options;
    if (options.fixture) {
      project = path.join(scratch, "fixture");
      const target = writePreviewFixture(project);
      line ??= target.line;
      word ??= target.word;
      console.log(`fixture: ${project}`);
    }
    project = path.resolve(project);
    const source = path.join(project, ...options.file.split("/"));
    if (!fs.existsSync(source)) throw new Error(`${project} has no ${options.file}`);
    const lineText = fs.readFileSync(source, "utf8").split(/\r?\n/)[line - 1] ?? "";
    const around = tokenAround(lineText, word);
    if (!around) throw new Error(`"${word}" is not on line ${line} of ${options.file}: ${JSON.stringify(lineText)}`);
    const replacements = options.options ?? imageOptions(listFiles(project), around.prefix, around.token);
    if (!replacements.length) throw new Error(`no image file starts with ${around.prefix}: pass --options`);
    const script = await bundleBench("languageServerBench.ts", scratch, null);
    const json = options.json ? path.resolve(options.json) : undefined;
    const config = { project, file: options.file, line, word, options: replacements, samples: options.samples, warmup: options.warmup, json, analysisWorker: ANALYSIS_WORKER };
    const run = spawnSync(process.execPath, ["--max-old-space-size=4096", script, JSON.stringify(config)], { stdio: "inherit", windowsHide: true });
    process.exitCode = run.status === 0 ? 0 : 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
