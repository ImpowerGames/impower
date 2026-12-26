import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    objects: { type: "string" },
    jobs: { type: "string" },
    "upstream-only": { type: "boolean" },
  },
});
if (!positionals[0])
  throw new Error(
    "Usage: node buildOfficialFixture.mjs <clean Luau checkout> [output directory] [--objects <directory>] [--jobs <n>] [--upstream-only]",
  );

const target = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../test/luau-conformance/upstream",
);
const adapterDir = join(target, "typecheck-fixture");
const outputDir = positionals[1] ? resolve(positionals[1]) : adapterDir;
const upstream = resolve(positionals[0]);
const pin = JSON.parse(
  readFileSync(join(target, "typecheck-cases.json"), "utf8"),
).pin;
const git = (...args) =>
  execFileSync("git", ["-C", upstream, ...args], { encoding: "utf8" }).trim();
const head = git("rev-parse", "HEAD");
if (head !== pin)
  throw new Error(`Expected type-checker pin ${pin}, got ${head}`);
if (git("status", "--porcelain", "--untracked-files=no"))
  throw new Error("Upstream checkout must be clean");

const sdk = process.env.EMSDK;
if (!sdk)
  throw new Error(
    "Activate Emscripten 4.0.10 before rebuilding (EMSDK is absent)",
  );
const python = process.env.EMSDK_PYTHON || "python";
const compiler = join(sdk, "upstream/emscripten/em++.py");
const env = {
  ...process.env,
  EM_CONFIG: process.env.EM_CONFIG ?? join(sdk, ".emscripten"),
};
const version = execFileSync(python, [compiler, "--version"], {
  encoding: "utf8",
  env,
}).split("\n")[0];
if (!version.includes("4.0.10"))
  throw new Error(`Expected Emscripten 4.0.10, got ${version}`);

const portable = (path) => path.split(sep).join("/");
const ADAPTER_SOURCES = ["bridge.cpp", "fixtures.cpp", "session.cpp"];
const ADAPTER_HEADERS = ["fixtures.h", "session.h"];
const PRODUCTION_SOURCES = ["error-kind.cpp"];
const PRODUCTION_HEADERS = ["error-kind.h"];
const productionDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../native/luau-analysis",
);
const targets = [
  "Common",
  "Ast",
  "Bytecode",
  "Compiler",
  "Config",
  "VM",
  "Analysis",
];
const sourcesCmake = readFileSync(join(upstream, "Sources.cmake"), "utf8");
const upstreamSources = targets.flatMap((name) => {
  const block = sourcesCmake.match(
    new RegExp(`target_sources\\(Luau\\.${name} PRIVATE([\\s\\S]*?)\\n\\)`),
  );
  if (!block) throw new Error(`Missing upstream target ${name}`);
  return block[1]
    .trim()
    .split(/\s+/)
    .filter((path) => path.endsWith(".cpp"))
    .map((path) => join(upstream, path));
});
upstreamSources.push(
  join(upstream, "tests/Fixture.cpp"),
  join(upstream, "tests/ClassFixture.cpp"),
);

const compileFlags = [
  "-std=c++17",
  "-O2",
  "-fwasm-exceptions",
  "-DNDEBUG",
  "-DLUAU_ENABLE_ASSERT",
  "-DDOCTEST_CONFIG_DISABLE",
  "-ffile-reproducible",
  "-Wno-builtin-macro-redefined",
  "-D__FILE__=__FILE_NAME__",
];
const pathFlags = [
  `-ffile-prefix-map=${portable(upstream)}=luau`,
  `-ffile-prefix-map=${portable(adapterDir)}=fixture`,
  `-ffile-prefix-map=${portable(productionDir)}=analysis`,
  ...targets.map((name) => `-I${portable(join(upstream, name, "include"))}`),
  `-I${portable(join(upstream, "VM/src"))}`,
  `-I${portable(join(upstream, "tests"))}`,
  `-I${portable(join(upstream, "extern"))}`,
  `-I${portable(productionDir)}`,
];
const linkFlags = [
  "-O2",
  "-fwasm-exceptions",
  "-sMODULARIZE=1",
  "-sENVIRONMENT=node",
  "-sWASM_ASYNC_COMPILATION=0",
  "-sALLOW_MEMORY_GROWTH=1",
  "-sINITIAL_MEMORY=16777216",
  "-sMAXIMUM_MEMORY=1073741824",
  "-sSTACK_SIZE=8388608",
  "-sABORTING_MALLOC=0",
  "-sERROR_ON_UNDEFINED_SYMBOLS=1",
  "-sEXPORTED_RUNTIME_METHODS=ccall,HEAPU8",
  "-Wl,--wrap=munmap",
];

const objects = options.objects
  ? resolve(options.objects)
  : mkdtempSync(join(tmpdir(), "luau-fixture-"));
mkdirSync(objects, { recursive: true });
mkdirSync(outputDir, { recursive: true });
const profile = createHash("sha256")
  .update(JSON.stringify([pin, version, compileFlags]))
  .digest("hex")
  .slice(0, 12);
const objectOf = (file) =>
  join(
    objects,
    `${profile}-${portable(relative(upstream, file)).replace(/[^\w.]+/g, "_")}.o`,
  );
const adapterObject = (file) => join(objects, `adapter-${file}.o`);
const response = (name, args) => {
  const path = join(objects, name);
  writeFileSync(
    path,
    args.map((arg) => JSON.stringify(portable(arg))).join("\n"),
  );
  return `@${path}`;
};
const run = (args) =>
  new Promise((done, fail) => {
    const child = spawn(python, [compiler, ...args], { env });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0
        ? done(text)
        : fail(new Error(`em++ failed (${code}):\n${text.slice(0, 12000)}`)),
    );
  });

const upstreamObjects = upstreamSources.map((file) => [file, objectOf(file)]);
const adapterObjects = [
  ...ADAPTER_SOURCES.map((file) => [
    join(adapterDir, file),
    adapterObject(file),
  ]),
  ...PRODUCTION_SOURCES.map((file) => [
    join(productionDir, file),
    adapterObject(file),
  ]),
];
const pending = [
  ...(options["upstream-only"] ? [] : adapterObjects),
  ...upstreamObjects.filter(([, object]) => !existsSync(object)),
];
const flags = response("compile.rsp", [...compileFlags, ...pathFlags]);
const jobs = Number(
  options.jobs ?? Math.max(1, Math.floor(availableParallelism() / 2)),
);
console.log(`compiling ${pending.length} files, ${jobs} at a time`);
let next = 0;
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < pending.length) {
      const [file, object] = pending[next++];
      const partial = object.replace(/\.o$/, ".partial.o");
      try {
        await run([flags, "-c", portable(file), "-o", portable(partial)]);
      } catch (error) {
        next = pending.length;
        throw error;
      }
      renameSync(partial, object);
    }
  }),
);
if (options["upstream-only"]) process.exit(0);

const loader = join(outputDir, "luau-fixture.cjs");
await run([
  response("link.rsp", [
    ...[...adapterObjects, ...upstreamObjects].map(([, object]) => object),
    ...linkFlags,
    "-o",
    loader,
  ]),
]);
writeFileSync(
  loader,
  readFileSync(loader, "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/^[ \t]+$/gm, ""),
);
const sha256 = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const hashes = (directory, files) =>
  Object.fromEntries(files.map((file) => [file, sha256(join(directory, file))]));
const manifest = {
  upstream: pin,
  emscripten: "4.0.10",
  compileFlags,
  linkFlags,
  sources: {
    ...hashes(adapterDir, [...ADAPTER_SOURCES, ...ADAPTER_HEADERS]),
    ...hashes(productionDir, [...PRODUCTION_SOURCES, ...PRODUCTION_HEADERS]),
  },
  artifacts: hashes(outputDir, ["luau-fixture.cjs", "luau-fixture.wasm"]),
};
writeFileSync(
  join(outputDir, "build.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(
  `luau-fixture.wasm: ${readFileSync(join(outputDir, "luau-fixture.wasm")).length} bytes`,
);
