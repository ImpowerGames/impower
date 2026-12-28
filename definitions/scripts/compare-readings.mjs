import { execFileSync, fork, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { workspaceAliases } from "../../scripts/bench/benchLauncher.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PARTS = path.join(HERE, "compare-readings");
const ROOT = path.resolve(HERE, "../..");
const PROCESSES = 8;
const PROCESS_BYTES = 1.5 * 2 ** 30;
const BATCH = 24;
const FORMATTER = "packages/sparkdown-language-server/test/formatter/";

const base = process.argv[2];
if (!base) {
  console.error("usage: node definitions/scripts/compare-readings.mjs <base-revision>");
  process.exit(2);
}

const git = (...args) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });

const extractBase = (folder) => {
  const archive = path.join(folder, "base.tar");
  git("archive", "--output", archive, base, "packages", "definitions", ":(exclude)packages/*/test");
  const { status, stderr } = spawnSync("tar", ["-xf", "base.tar"], { cwd: folder, encoding: "utf8" });
  if (status !== 0) throw new Error(`could not unpack ${base}: ${stderr}`);
  fs.rmSync(archive);
  return folder;
};

const bundle = async (root, outfile) => {
  const esbuild = createRequire(path.join(ROOT, "package.json"))("esbuild");
  const reader = path.join(path.dirname(outfile), `${path.basename(outfile, ".mjs")}.ts`);
  fs.copyFileSync(path.join(PARTS, "reader.ts"), reader);
  await esbuild.build({
    entryPoints: [reader],
    outfile,
    bundle: true,
    alias: workspaceAliases(root),
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
    external: ["vscode-oniguruma", "vscode-textmate"],
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  return pathToFileURL(outfile).href;
};

const readScripts = () => {
  const files = git("ls-files", "-z", "*.sd").split("\0").filter(Boolean);
  const scripts = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n?/g, "\n");
    scripts.push({ name: file, text, compiles: !file.startsWith(FORMATTER) });
    const commented = text.replace(/(\bend|\})[ \t]*$/gm, "$1 -- note");
    if (commented !== text) scripts.push({ name: `${file} with a comment after each end and }`, text: commented });
  }
  const lines = fs.readFileSync(path.join(PARTS, "lines.txt"), "utf8").replaceAll("\r", "").split("\n").filter(Boolean);
  for (const first of lines) {
    for (const second of lines) {
      scripts.push({ name: `${JSON.stringify(first)} then ${JSON.stringify(second)}`, text: `${first}\n${second}\n` });
    }
  }
  return scripts;
};

const compareAll = (scripts, bundles) => {
  const batches = [];
  for (let i = 0; i < scripts.length; i += BATCH) batches.push(scripts.slice(i, i + BATCH));
  const totals = { count: 0, compiled: 0, found: [], namedNow: [], namedBefore: [] };
  const run = () =>
    new Promise((resolve, reject) => {
      const worker = fork(path.join(PARTS, "worker.mjs"), bundles, { windowsHide: true });
      worker.on("message", (message) => {
        if (message !== "ready") {
          totals.count += message.count;
          totals.compiled += message.compiled;
          for (const list of ["found", "namedNow", "namedBefore"]) totals[list].push(...message[list]);
        }
        worker.send(batches.shift() ?? "done");
      });
      worker.on("error", reject);
      worker.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`a reading process exited with ${code}`))));
    });
  const fitting = Math.max(1, Math.floor(os.freemem() / PROCESS_BYTES));
  const length = Math.min(PROCESSES, os.availableParallelism(), fitting);
  return Promise.all(Array.from({ length }, run)).then(() => totals);
};

const report = (title, entries) => {
  console.log(`${title}: ${entries.length}`);
  for (const [name, details] of entries) console.log(`  ${name}${details.map((detail) => `\n    ${detail}`).join("")}`);
};

const reportNames = (title, names) => {
  if (names.length === 0) return;
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const listed = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).map(([name, count]) => `${name} ${count}`);
  console.log(`${title}: ${listed.join(", ")}`);
};

const started = performance.now();
const cache = path.join(ROOT, "node_modules", ".cache");
fs.mkdirSync(cache, { recursive: true });
const folder = fs.mkdtempSync(path.join(cache, "compare-readings-"));
try {
  const source = path.join(folder, "source");
  fs.mkdirSync(source);
  extractBase(source);
  const bundles = await Promise.all([bundle(source, path.join(folder, "base.mjs")), bundle(ROOT, path.join(folder, "head.mjs"))]);
  const { count, compiled, found, namedNow, namedBefore } = await compareAll(readScripts(), bundles);
  found.sort((a, b) => (a.name < b.name ? -1 : 1));
  const disagreeing = found.filter(({ disagrees }) => disagrees);
  const newly = disagreeing.filter(({ disagreedBefore }) => !disagreedBefore);
  const seconds = Math.round((performance.now() - started) / 1000);
  console.log(`${count} scripts read and ${compiled} compiled in ${seconds} s, with the grammar of ${base} and with this one`);
  const kinds = { "Coloured differently": "colours", "Compiled differently": "program", "Other nodes in our parser's tree": "nodes" };
  for (const [title, kind] of Object.entries(kinds)) {
    report(title, found.filter((each) => each[kind].length > 0).map((each) => [each.name, each[kind]]));
  }
  reportNames("A rule's node now, a numbered group's before (no difference)", namedNow);
  reportNames("A numbered group's node now, a rule's before (no difference)", namedBefore);
  report("The two engines disagree with this grammar", disagreeing.map(({ name, disagrees }) => [name, [disagrees]]));
  console.log(`Of those, the engines agreed on ${newly.length} with the grammar of ${base}${newly.map(({ name }) => `\n  ${name}`).join("")}`);
  const isChanged = found.some((each) => Object.values(kinds).some((kind) => each[kind].length > 0));
  process.exitCode = isChanged || newly.length > 0 ? 1 : 0;
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
