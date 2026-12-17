import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleBench } from "./bench/benchLauncher.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "out", ".tmp", ".claude"]);
const SCRIPT_FILE = /\.(ts|tsx|js|mjs)$/;
const VALID_GROUPS = new Set(["kinds", "ui", "targets", "all"]);
const DEFAULT_TARGET_DIRS = ["packages", "impower-dev", "vscode-sparkdown", "docs", "scripts/bench"];

function usage() {
  return "usage: node scripts/migrate-builtin-names.mjs [--group kinds|ui|targets|all] [--check] [directory or file ...]";
}

function isSelfMigrationFile(filePath) {
  const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
  return (
    rel === "scripts/migrate-builtin-names.mjs" ||
    rel.startsWith("scripts/migrate-builtin-names/") ||
    /^packages\/sparkdown\/test\/.*migrateBuiltinNames.*\.test\.ts$/.test(rel)
  );
}

function walk(target, files) {
  if (fs.statSync(target).isFile()) {
    if (!isSelfMigrationFile(target)) files.push(target);
    return files;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, files);
    } else if (entry.isFile() && (/\.(sd|md)$/.test(entry.name) || SCRIPT_FILE.test(entry.name))) {
      if (!isSelfMigrationFile(full)) files.push(full);
    }
  }
  return files;
}

async function loadCodemod() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-builtin-names-"));
  try {
    const bundle = await bundleBench(
      path.join(HERE, "migrate-builtin-names", "migrateBuiltinNames.ts"),
      scratch,
      null,
    );
    return await import(pathToFileURL(bundle).href);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

export async function migrateBuiltinNameFiles(
  targets,
  { group = "all", check = false, log = console.log } = {},
) {
  if (!VALID_GROUPS.has(group)) {
    throw new Error(`unknown group "${group}"; expected kinds, ui, targets, or all`);
  }
  const codemod = await loadCodemod();
  const typescript = createRequire(import.meta.url)("typescript");
  const files = [...new Set(targets.flatMap((target) => walk(path.resolve(target), [])))].sort();
  const relativeOf = (file) => path.relative(process.cwd(), file).split(path.sep).join("/");
  const changed = [];
  const skipped = [];
  const failed = [];
  for (const file of files) {
    const relative = relativeOf(file);
    let source;
    try {
      source = fs.readFileSync(file, "utf8");
    } catch (error) {
      failed.push(`${relative}: ${error.message}`);
      continue;
    }
    let result;
    try {
      result = file.endsWith(".md")
        ? codemod.migrateMarkdownBuiltinNames(source, { group })
        : SCRIPT_FILE.test(file)
          ? codemod.migrateScriptBuiltinNames(source, typescript, file, { group })
          : codemod.migrateBuiltinNames(source, { group });
    } catch (error) {
      failed.push(`${relative}: ${error.message}`);
      continue;
    }
    for (const skip of result.skipped) {
      skipped.push(`${relative}:${skip.line}: left unchanged, ${skip.reason}`);
    }
    if (result.text !== source) {
      changed.push({ relative, migrated: result.migrated });
      if (!check) fs.writeFileSync(file, result.text);
    }
  }
  for (const { relative, migrated } of changed) {
    log(`${check ? "would migrate" : "migrated"} ${migrated} rename${migrated === 1 ? "" : "s"} in ${relative}`);
  }
  for (const line of skipped) log(line);
  for (const line of failed) log(`error: ${line}`);
  return { changed, skipped, failed };
}

function parseArgs(argv) {
  let group = "all";
  let check = false;
  const targets = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      check = true;
    } else if (arg === "--group") {
      const next = argv[i + 1];
      if (!next || !VALID_GROUPS.has(next)) return null;
      group = next;
      i += 1;
    } else if (arg.startsWith("--group=")) {
      const value = arg.slice("--group=".length);
      if (!VALID_GROUPS.has(value)) return null;
      group = value;
    } else if (arg.startsWith("-")) {
      return null;
    } else {
      targets.push(arg);
    }
  }
  return { group, check, targets };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) {
    console.error(usage());
    process.exit(2);
  }
  const resolvedTargets =
    parsed.targets.length > 0
      ? parsed.targets
      : DEFAULT_TARGET_DIRS.map((dir) => path.join(REPO_ROOT, dir)).filter((dir) => fs.existsSync(dir));
  if (resolvedTargets.length === 0 || resolvedTargets.some((target) => !fs.existsSync(target))) {
    console.error(usage());
    process.exit(2);
  }
  const { changed, skipped, failed } = await migrateBuiltinNameFiles(resolvedTargets, {
    group: parsed.group,
    check: parsed.check,
  });
  console.log(
    `${changed.length} file${changed.length === 1 ? "" : "s"} ${parsed.check ? "to migrate" : "migrated"}, ${skipped.length} skipped, ${failed.length} error${failed.length === 1 ? "" : "s"}`,
  );
  process.exit(failed.length > 0 || (parsed.check && (changed.length > 0 || skipped.length > 0)) ? 1 : 0);
}
