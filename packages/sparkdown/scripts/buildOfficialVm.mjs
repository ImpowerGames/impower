import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const target = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../test/luau-conformance/upstream",
);
const artifactDir = join(target, "vm");
const outputDir = process.argv[3] ? resolve(process.argv[3]) : artifactDir;
const pin = readFileSync(join(target, "VENDORING.md"), "utf8").match(
  /copied from: `([a-f0-9]+)`/,
)[1];
if (!process.argv[2])
  throw new Error("Usage: node buildOfficialVm.mjs <clean Luau checkout> [output directory]");
const upstream = resolve(process.argv[2]);
const head = execFileSync("git", ["-C", upstream, "rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
if (head !== pin)
  throw new Error(`Expected conformance pin ${pin}, got ${head}`);
if (
  execFileSync(
    "git",
    ["-C", upstream, "status", "--porcelain", "--untracked-files=no"],
    { encoding: "utf8" },
  ).trim()
)
  throw new Error("Upstream checkout must be clean");
if (!process.env.EMSDK)
  throw new Error(
    "Activate Emscripten 4.0.10 before rebuilding (EMSDK is absent)",
  );
const python = process.env.EMSDK_PYTHON || "python";
const compiler = join(process.env.EMSDK, "upstream/emscripten/em++.py");
const version = execFileSync(python, [compiler, "--version"], {
  encoding: "utf8",
}).split("\n")[0];
if (!version.includes("4.0.10"))
  throw new Error(`Expected Emscripten 4.0.10, got ${version}`);
const portable = (path) => path.split(sep).join("/");
const targets = ["Common", "Ast", "Bytecode", "Compiler", "VM"];
const sourcesCmake = readFileSync(join(upstream, "Sources.cmake"), "utf8");
const sources = targets.flatMap((name) => {
  const block = sourcesCmake.match(
    new RegExp(`target_sources\\(Luau\\.${name} PRIVATE([\\s\\S]*?)\\n\\)`),
  );
  if (!block) throw new Error(`Missing upstream target ${name}`);
  return block[1]
    .trim()
    .split(/\s+/)
    .filter((path) => path.endsWith(".cpp"))
    .map((path) => portable(join(upstream, path)));
});
execFileSync(
  python,
  [
    compiler,
    "-std=c++17",
    "-O2",
    "-fexceptions",
    "-DNDEBUG",
    `-ffile-prefix-map=${portable(upstream)}=luau`,
    `-ffile-prefix-map=${portable(artifactDir)}=vm`,
    ...targets.map((name) => `-I${portable(join(upstream, name, "include"))}`),
    `-I${portable(join(upstream, "VM", "src"))}`,
    portable(join(artifactDir, "bridge.cpp")),
    ...sources,
    "-sMODULARIZE=1",
    "-sENVIRONMENT=node",
    "-sALLOW_MEMORY_GROWTH=1",
    "-sSTACK_SIZE=8388608",
    "-sEXPORTED_FUNCTIONS=_run_snippet,_output_data,_output_size,_print_count,_print_end,_returned_data,_returned_size,_failure_data,_failure_size,_malloc,_free",
    "-sEXPORTED_RUNTIME_METHODS=ccall,HEAPU8",
    "-o",
    join(outputDir, "luau-vm.cjs"),
  ],
  { stdio: "inherit" },
);
const loader = join(outputDir, "luau-vm.cjs");
writeFileSync(
  loader,
  readFileSync(loader, "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/^[ \t]+$/gm, ""),
);
const sha256 = (file) =>
  createHash("sha256")
    .update(
      readFileSync(join(file === "bridge.cpp" ? artifactDir : outputDir, file)),
    )
    .digest("hex");
writeFileSync(
  join(outputDir, "build.json"),
  JSON.stringify(
    {
      upstream: pin,
      emscripten: "4.0.10",
      sha256: Object.fromEntries(
        ["bridge.cpp", "luau-vm.cjs", "luau-vm.wasm"].map((file) => [
          file,
          sha256(file),
        ]),
      ),
    },
    null,
    2,
  ) + "\n",
);
