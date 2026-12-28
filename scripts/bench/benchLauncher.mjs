import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

export const ANALYSIS_WORKER = pathToFileURL(path.join(ROOT, "packages", "sparkdown", "src", "analysis-backend", "node-worker.mjs")).href;

export function workspaceAliases(root = ROOT) {
  const aliases = {};
  const add = (dir) => {
    const file = path.join(dir, "package.json");
    if (!fs.existsSync(file)) return;
    const { name } = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof name === "string" && name.startsWith("@impower/")) aliases[name] = dir;
  };
  const packages = path.join(root, "packages");
  for (const entry of fs.readdirSync(packages, { withFileTypes: true })) if (entry.isDirectory()) add(path.join(packages, entry.name));
  add(path.join(root, "definitions"));
  return aliases;
}

export const TYPE_CHECK_FIGURES = [
  "the type check, which runs after compile() (each figure in ms):",
  "  compile()                 stops when compile() returns; the type check is not in it, and its validateTypes phase only prepares the request",
  "  wait                      from the end of compile() to the check's first work, less the transport encode where that is a row of its own",
  "  checker start             opening the program's checker: its worker, the WASM module and its built-in types on the first check, nearly nothing later",
  "  conversion                on the compiler's thread: reading the documents' units and the definition shapes, and encoding each unit that is sent",
  "  transfer                  the messages to the checker's worker and back, without the worker's own time",
  "  native check              inside the WASM checker",
  "  worker encoding           on the worker: writing the input into the checker's memory and its answer as JSON",
  "  everything else           the rest, so that the rows add up: placing units, decoding them in the checker, placing the warnings, yields",
  "  end of compile() to the type warnings   the sum of the rows above but compile()",
  "  the whole way to the type warnings      the same and the compile: how long until a type warning is ready",
  "The warnings are then ready in the compiler; sending them on to the editor is what the drivers' `diagnostics` time.",
];

export function value(args, i, name) {
  const v = args[i + 1];
  if (v == null || v === "" || v.startsWith("--")) throw new Error(`${name} needs a value`);
  return v;
}

export function count(text, name, min) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer of at least ${min}`);
  return n;
}

export function optionOffers(text, name) {
  return text.split(",").map((entry) => {
    const [, line, offer = "1"] = /^([1-9]\d*)(?::([1-9]\d*))?$/.exec(entry) ?? [];
    if (!line) throw new Error(`${name} is <line>[:<time offered>],..., the lines of options of main.sd`);
    return { line: Number(line), offer: Number(offer) };
  });
}

export function bundleOptions() {
  return {
    bundle: true,
    alias: workspaceAliases(),
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  };
}

export async function bundleBench(entry, outDir, mapDir) {
  const require = createRequire(path.join(ROOT, "package.json"));
  const esbuild = require("esbuild");
  const outfile = path.join(outDir, path.basename(entry).replace(/\.ts$/, ".mjs"));
  await esbuild.build({
    ...bundleOptions(),
    entryPoints: [path.resolve(HERE, entry)],
    outfile,
    keepNames: Boolean(mapDir),
    sourcemap: mapDir ? "external" : false,
  });
  if (mapDir) {
    fs.mkdirSync(mapDir, { recursive: true });
    fs.copyFileSync(outfile + ".map", path.join(mapDir, path.basename(outfile) + ".map"));
  }
  return outfile;
}
