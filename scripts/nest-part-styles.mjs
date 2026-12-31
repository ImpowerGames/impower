import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleBench } from "./bench/benchLauncher.mjs";
import { isSource, SCRIPT_FILE, SKIP_DIRS, sourceFiles } from "./migrate-clear-prop.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = "nest-part-styles";
const BUILTINS = path.join(HERE, "..", "packages", "sparkdown", "src", "compiler", "builtins", "builtins.sd");
const FILES = {
  skip: new Set([...SKIP_DIRS, "dist", "out", ".tmp", NAME, "move-redefinitions"]),
  accepts: (name) => (isSource(name) && name !== "builtins.sd") || name.endsWith(".jsonl"),
};

async function loadCodemod() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-`));
  try {
    return await import(pathToFileURL(await bundleBench(path.join(HERE, NAME, "nestPartStyles.ts"), scratch, null)).href);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const DECLARED = /(?:layout|component)[ ]+([A-Za-z0-9_@]+)/g;

const args = process.argv.slice(2);
const given = args.find((arg) => arg.startsWith("--owners="))?.slice("--owners=".length);
const owners = given ? JSON.parse(fs.readFileSync(given, "utf8")) : {};
const check = args.includes("--check");
const targets = args.filter((arg) => !arg.startsWith("--"));
if (targets.length === 0 || targets.some((target) => !fs.existsSync(target))) {
  console.error(`usage: node scripts/${NAME}.mjs <directory or file> [...] [--check] [--builtin] [--owners=<file>]`);
  process.exit(2);
}
const codemod = await loadCodemod();
const typescript = createRequire(import.meta.url)("typescript");
const options = {
  builtinStyles: new Set([...fs.readFileSync(BUILTINS, "utf8").matchAll(/^define style[.](\w+)/gm)].map((match) => match[1])),
  intoBuiltin: args.includes("--builtin"),
};
const nest = (file, source, relative) => {
  options.owners = owners[relative];
  if (file.endsWith(".md")) return codemod.nestMarkdown(source, options);
  if (file.endsWith(".jsonl")) return codemod.nestJsonLines(source, options);
  if (SCRIPT_FILE.test(file)) return codemod.nestScript(source, typescript, options, file);
  return codemod.nestSparkdown(source, options);
};
const total = { nested: 0, files: 0, left: 0, errors: 0 };
for (const file of new Set(targets.flatMap((target) => sourceFiles(path.resolve(target), [], FILES)))) {
  const relative = path.relative(process.cwd(), file).split(path.sep).join("/");
  const source = fs.readFileSync(file, "utf8");
  try {
    const { text, nested, left: found } = nest(file, source, relative);
    const beside = new Set([...source.matchAll(DECLARED)].map(([, name]) => name));
    const left = found.filter(({ name }) => !beside.has(name));
    for (const { line, name, why } of left) console.log(`left: ${relative}:${line} ${name}: ${why}`);
    total.left += left.length;
    if (nested === 0) continue;
    total.nested += nested;
    total.files += 1;
    console.log(`${check ? "would nest" : "nested"} ${nested} in ${relative}`);
    if (!check) fs.writeFileSync(file, text);
  } catch (error) {
    total.errors += 1;
    console.log(`error: ${relative}: ${error.message}`);
  }
}
console.log(`${total.nested} styles in ${total.files} files ${check ? "to nest" : "nested"}, ${total.left} left, ${total.errors} errors`);
process.exit(total.errors > 0 || (check && total.nested + total.left > 0) ? 1 : 0);
