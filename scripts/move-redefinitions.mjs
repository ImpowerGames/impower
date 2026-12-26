import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleBench } from "./bench/benchLauncher.mjs";
import { isSource, SCRIPT_FILE, SKIP_DIRS, sourceFiles } from "./migrate-clear-prop.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = "move-redefinitions";
const FILES = {
  skip: new Set([...SKIP_DIRS, "dist", "out", ".tmp", NAME]),
  accepts: (name) => (isSource(name) && name !== "builtins.sd") || name.endsWith(".jsonl"),
};

function usage() {
  return `usage: node scripts/${NAME}.mjs <project directory or file> [...] [--check]`;
}

async function loadCodemod() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-`));
  try {
    const bundle = await bundleBench(path.join(HERE, NAME, "moveRedefinitions.ts"), scratch, null);
    return await import(pathToFileURL(bundle).href);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

export async function moveRedefinitions(targets, { check = false, log = console.log } = {}) {
  const codemod = await loadCodemod();
  const typescript = createRequire(import.meta.url)("typescript");
  const move = (file, source) => {
    if (file.endsWith(".md")) return codemod.moveMarkdown(source);
    if (file.endsWith(".jsonl")) return codemod.moveJsonLines(source);
    if (SCRIPT_FILE.test(file)) return codemod.moveScript(source, typescript, file);
    return codemod.moveSparkdown(source);
  };
  const changed = [];
  const unread = [];
  const failed = [];
  const files = new Set(targets.flatMap((target) => sourceFiles(path.resolve(target), [], FILES)));
  for (const file of [...files].sort()) {
    const source = fs.readFileSync(file, "utf8");
    const relative = path.relative(process.cwd(), file).split(path.sep).join("/");
    let result;
    try {
      result = move(file, source);
    } catch (error) {
      failed.push(`${relative}: ${error.message}`);
      continue;
    }
    unread.push(...result.unread.map((line) => `${relative}:${line}`));
    if (result.moved > 0) changed.push({ file, relative, moved: result.moved, text: result.text });
  }
  const written = !check && failed.length === 0;
  if (written) {
    for (const { file, text } of changed) fs.writeFileSync(file, text);
  }
  for (const { relative, moved } of changed) {
    log(`${written ? "moved" : "would move"} ${moved} declaration${moved === 1 ? "" : "s"} in ${relative}`);
  }
  for (const place of unread) log(`left for a person to read: ${place}`);
  for (const line of failed) log(`error: ${line}`);
  return { changed, unread, failed, written };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const targets = args.filter((arg) => arg !== "--check");
  if (targets.length === 0 || targets.some((target) => !fs.existsSync(target))) {
    console.error(usage());
    process.exit(2);
  }
  const { changed, unread, failed, written } = await moveRedefinitions(targets, { check });
  const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  console.log(
    `${count(changed.length, "file")} ${written ? "moved" : "to move"}, ${count(unread.length, "place")} left to read, ${count(failed.length, "error")}`,
  );
  process.exit(failed.length > 0 || (check && changed.length > 0) ? 1 : 0);
}
