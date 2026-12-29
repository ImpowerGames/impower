import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, freemem, tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";

const PIN = "7d5f73364fdbbaa984fa545071630eba73cfea98";
const root = dirname(fileURLToPath(import.meta.url));
const NATIVE_SOURCES = ["bridge.cpp", "completions.cpp", "definition-types.cpp", "error-kind.cpp", "global-reads.cpp", "sparkdown-types.cpp", "unit-ast.cpp", "unit-exports.cpp", "unit-queries.cpp", "units.cpp"];
const NATIVE_HEADERS = ["completions.h", "definition-types.h", "error-kind.h", "global-reads.h", "sparkdown-types.h", "unit-ast.h", "unit-exports.h", "unit-queries.h", "units.h"];
const BACKPORTS = [
  { patch: "patches/luau-750-shared-empty-pack.patch", target: "Analysis/src/ConstraintSolver.cpp", release: "0.750", commit: "d87dca357ec377579c12e68651356f7d08fbedfb" },
  { patch: "patches/luau-750-infinite-type-finder.patch", target: "Analysis/src/ConstraintSolver.cpp", release: "0.750", commit: "d87dca357ec377579c12e68651356f7d08fbedfb" },
];
const OWN_PATCHES = [
  { patch: "patches/sparkdown-type-function-properties.patch", target: "Analysis/src/TypeFunctionRuntimeBuilder.cpp" },
  { patch: "patches/sparkdown-tested-any-call.patch", target: "Analysis/src/ConstraintSolver.cpp" },
  { patch: "patches/sparkdown-tested-missing-key.patch", target: "Analysis/src/ConstraintSolver.cpp" },
  { patch: "patches/sparkdown-tested-key-mark.patch", target: "Analysis/src/ConstraintGenerator.cpp" },
  { patch: "patches/sparkdown-definition-of-kind.patch", target: "Analysis/src/Subtyping.cpp" },
  { patch: "patches/sparkdown-last-declaration.patch", target: "Analysis/src/AutocompleteCore.cpp" },
];
const PATCHES = [...BACKPORTS, ...OWN_PATCHES];
const BYTES_PER_COMPILER = 1024 ** 3;
const { values: options, positionals: [sourceArg, sdkArg, outputArg] } = parseArgs({ allowPositionals: true, options: { jobs: { type: "string" } } });
if (!sourceArg || !sdkArg) throw Error("Usage: node build.mjs <clean Luau source> <Emscripten 4.0.10 SDK> [output] [--jobs <n>]");
if (options.jobs !== undefined && !/^[1-9]\d*$/.test(options.jobs)) throw Error(`--jobs must be a whole number from 1, not ${options.jobs}`);
const jobs = Number(options.jobs ?? Math.max(1, Math.min(availableParallelism(), Math.floor(freemem() / BYTES_PER_COMPILER))));
const source = resolve(sourceArg), sdk = resolve(sdkArg);
const output = resolve(outputArg ?? join(root, "../../vendor/luau-analysis"));
function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options });
  if (r.status !== 0) throw Error(`${command} failed (${r.status}): ${r.stderr ?? r.error}\n${r.stdout}`);
  return r.stdout.trim();
}
if (run("git", ["-C", source, "rev-parse", "HEAD"]) !== PIN) throw Error("Incorrect Luau source pin");
if (run("git", ["-C", source, "status", "--porcelain", "--untracked-files=no"])) throw Error("Source has tracked modifications");
const env = { ...process.env, EM_CONFIG: join(sdk, ".emscripten") };
const windows = process.platform === "win32";
const python = windows ? join(sdk, "python/3.13.3_64bit/python.exe") : "python3";
const compiler = join(sdk, "upstream/emscripten/em++.py");
const version = run(python, [compiler, "--version"], { env });
if (!version.includes("4.0.10")) throw Error("Emscripten must be 4.0.10");
const sourcesCmake = readFileSync(join(source, "Sources.cmake"), "utf8");
const targets = ["Common", "Ast", "Bytecode", "Compiler", "Config", "VM", "Analysis"];
const sources = [];
for (const target of targets) {
  const block = sourcesCmake.match(new RegExp(`target_sources\\(Luau\\.${target} PRIVATE([\\s\\S]*?)\\n\\)`));
  if (!block) throw Error(`Missing upstream target ${target}`);
  sources.push(...block[1].trim().split(/\s+/).filter(p => p.endsWith(".cpp")).map(p => join(source, p)));
}
mkdirSync(output, { recursive: true });
const workspace = mkdtempSync(join(tmpdir(), "luau-analysis-build-"));
process.on("exit", () => rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
for (const { patch, target, release, commit } of PATCHES) {
  const patched = join(workspace, target);
  const compiled = sources.findIndex((file) => file === patched || file === join(source, target));
  if (compiled < 0) throw Error(`${patch} changes ${target}, which the build does not compile`);
  mkdirSync(dirname(patched), { recursive: true });
  writeFileSync(patched, readFileSync(sources[compiled], "utf8").replaceAll("\r\n", "\n"));
  try {
    run("git", ["-c", "core.autocrlf=false", "apply", "--whitespace=nowarn", join(root, patch)], { cwd: workspace, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(workspace) } });
  } catch (error) {
    const remedy = release
      ? `It is a backport from Luau ${release} (${commit}): if the pin is at that release or later, follow the README on removing backports.`
      : "It is Sparkdown's own change, which no Luau release has: carry it over to the pinned commit, as the README says.";
    throw Error(`${patch} does not apply to ${target} at ${PIN}. ${remedy}\n${error.message}`);
  }
  sources[compiled] = patched;
}
const compileFlags = ["-std=c++17", "-O2", "-fwasm-exceptions", "-DNDEBUG"];
const includes = [...targets.map(t => `-I${join(source, t, "include")}`), `-I${join(source, "VM/src")}`, `-I${join(source, "Analysis/src")}`];
const linkFlags = ["-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sENVIRONMENT=web,worker,node", "-sEXPORT_NAME=createLuauAnalysis",
  "-sALLOW_MEMORY_GROWTH=1", "-sMAXIMUM_MEMORY=268435456", "-sINITIAL_MEMORY=16777216", "-sSTACK_SIZE=2097152",
  "-sABORTING_MALLOC=0", "-sERROR_ON_UNDEFINED_SYMBOLS=1",
  '-sEXPORTED_RUNTIME_METHODS=["ccall","writeArrayToMemory"]'];
const running = new Set();
function stopCompilers() {
  for (const { pid } of running) {
    if (windows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"]);
    else try { process.kill(-pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { stopCompilers(); process.exit(1); });
function emscripten(subject, responseName, args) {
  const response = join(workspace, responseName);
  writeFileSync(response, args.map(a => JSON.stringify(a.replaceAll("\\", "/"))).join("\n"));
  return new Promise((done, fail) => {
    const child = spawn(python, [compiler, `@${response}`], { env, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    if (child.pid) running.add(child);
    let text = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", chunk => { text += chunk; });
    child.on("error", fail);
    child.on("close", code => {
      running.delete(child);
      if (code === 0) done();
      else fail(Error(`em++ failed (${code}) on ${subject}:\n${text}`));
    });
  });
}
const compilations = [...NATIVE_SOURCES.map(file => join(root, file)), ...sources].map((file, index) => ({ file, name: String(index), object: join(workspace, `${index}.o`) }));
console.error(`Compiling ${compilations.length} sources, ${jobs} at a time`);
const queue = [...compilations];
let failure;
await Promise.all(Array.from({ length: jobs }, async () => {
  while (!failure && queue.length) {
    const { file, name, object } = queue.shift();
    try {
      await emscripten(file, `${name}.rsp`, [...compileFlags, ...includes, "-c", file, "-o", object]);
    } catch (error) {
      if (failure) return;
      failure = error;
      stopCompilers();
    }
  }
}));
if (failure) throw failure;
await emscripten("the link", "link.rsp", [...compileFlags, ...compilations.map(({ object }) => object), ...linkFlags, "-o", join(output, "backend.js")]);
copyFileSync(join(source, "LICENSE.txt"), join(output, "LICENSE.txt"));
for (const file of ["backend.js", "LICENSE.txt"])
  writeFileSync(join(output, file), readFileSync(join(output, file), "utf8").replaceAll("\r\n", "\n"));
const hash = p => createHash("sha256").update(readFileSync(p)).digest("hex");
const manifest = { abi: 2, source: PIN, compiler: "Emscripten 4.0.10", compilerVersion: version,
  nativeSha256: Object.fromEntries([...NATIVE_SOURCES, ...NATIVE_HEADERS, ...PATCHES.map(({ patch }) => patch)].map(file => [file, hash(join(root, file))])), sourceManifestSha256: hash(join(source, "Sources.cmake")),
  compilerScriptSha256: hash(compiler), flags: [...compileFlags, ...linkFlags],
  includeTargets: targets, memoryMaximumBytes: 268435456, textNormalization: "LF",
  artifacts: Object.fromEntries(["backend.js", "backend.wasm", "LICENSE.txt"].map(p => [p, { sha256: hash(join(output, p)), bytes: readFileSync(join(output, p)).length }])) };
writeFileSync(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest, null, 2));
