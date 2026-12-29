import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleBench } from "./bench/benchLauncher.mjs";
import { SCRIPT_FILE } from "./migrate-clear-prop.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const LEFT_ON_PURPOSE = [
  "scripts/migrate-clear-prop/fixtures/",
  "scripts/move-redefinitions/fixtures/",
  "scripts/migrate-content-kinds",
  "packages/sparkdown-language-server/test/migration/migrateClearProp.test.ts",
  "packages/sparkdown/test/compiler/morphDiscardedEntries3894.test.ts",
  "packages/sparkdown/test/compiler/kindNamedElements3605.test.ts",
  "packages/sparkdown/test/compiler/componentUses3603.test.ts",
];

const usage = "usage: node scripts/migrate-content-kinds.mjs [--check] [--diff] [<repository directory or file> ...]";

async function loadCodemod() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-content-kinds-"));
  try {
    const bundle = await bundleBench(path.join(HERE, "migrate-content-kinds", "migrateContentKinds.ts"), scratch, null);
    return await import(pathToFileURL(bundle).href);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function filesOf(target) {
  if (fs.statSync(target).isFile()) return [target];
  const listed = execFileSync("git", ["-C", target, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 });
  return listed.split("\0").filter(Boolean).map((file) => path.join(target, file));
}

const args = process.argv.slice(2);
const check = args.includes("--check");
const targets = args.filter((arg) => !arg.startsWith("--"));
if (targets.some((target) => !fs.existsSync(target))) {
  console.error(usage);
  process.exit(2);
}
const codemod = await loadCodemod();
const typescript = createRequire(import.meta.url)("typescript");
const files = [...new Set((targets.length ? targets : [process.cwd()]).flatMap((target) => filesOf(path.resolve(target))))].filter(
  (file) => (/\.(sd|md)$/.test(file) || SCRIPT_FILE.test(file)) && fs.existsSync(file),
);
let changed = 0;
let leftOver = 0;
for (const file of files) {
  const relative = path.relative(process.cwd(), file).split(path.sep).join("/");
  if (LEFT_ON_PURPOSE.some((place) => relative.startsWith(place))) continue;
  const source = fs.readFileSync(file, "utf8");
  if (!codemod.mayHoldKind(source)) continue;
  const result = file.endsWith(".sd")
    ? codemod.migrateContentKinds(source)
    : file.endsWith(".md")
      ? codemod.migrateMarkdownContentKinds(source)
      : codemod.migrateScriptContentKinds(source, typescript, file);
  for (const place of result.left) {
    leftOver += 1;
    console.log(`by hand: ${relative} ${place}`);
  }
  if (result.text === source) continue;
  changed += 1;
  console.log(`${check ? "would rewrite" : "rewrote"} ${result.migrated} in ${relative}`);
  if (args.includes("--diff")) {
    const before = source.split("\n");
    result.text.split("\n").forEach((line, index) => {
      if (line !== before[index]) console.log(`  ${index + 1} - ${before[index].trim()}\n  ${index + 1} + ${line.trim()}`);
    });
  }
  if (!check) fs.writeFileSync(file, result.text);
}
console.log(`${changed} files ${check ? "to rewrite" : "rewritten"}, ${leftOver} places by hand`);
process.exit(leftOver > 0 || (check && changed > 0) ? 1 : 0);
