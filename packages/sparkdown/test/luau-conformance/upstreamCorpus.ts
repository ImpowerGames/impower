import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAIN_FILE, type CorpusCase } from "../corpus/caseFormat";
import { toSparkdown } from "../luauSpelling";
import { applyUpstreamPatches } from "./upstreamPatches";

export const UPSTREAM_DIR = join(dirname(fileURLToPath(import.meta.url)), "upstream", "conformance");

export const UPSTREAM_AREA = "luau-upstream";

export const UPSTREAM_RESULT = "conformance_result";

export const UPSTREAM_SKIPS: Readonly<Record<string, string>> = {
  "buffers.luau": "Sparkdown has no buffer type.",
  "classes.luau": "Sparkdown has no Luau classes.",
  "coroutine.luau": "Sparkdown has no coroutines.",
  "coverage.luau": "Sparkdown has no coverage reporting.",
  "cyield.luau": "Sparkdown has no coroutines, so nothing yields from C.",
  "debugger.luau": "Sparkdown has no Luau debugger interface.",
  "errors.luau": "Sparkdown has no runtime compiler (loadstring).",
  "gc.luau": "Sparkdown has no garbage collector interface.",
  "integers.luau": "Sparkdown has no 64-bit integer type.",
  "integers_regspill.luau": "Sparkdown has no 64-bit integer type.",
  "literals.luau": "Sparkdown has no runtime compiler (loadstring), which the scanner tests drive.",
  "locals.luau": "Sparkdown has no function environments or runtime compiler.",
  "native.luau": "Sparkdown has no native code generation.",
  "native_integer_spills.luau": "Sparkdown has no native code generation.",
  "native_types.luau": "Sparkdown has no native code generation.",
  "native_userdata.luau": "Sparkdown has no native code generation.",
  "ndebug_upvalues.luau": "Sparkdown has no coroutines.",
  "pcall.luau": "Sparkdown has no coroutines, so pcall never crosses a yield.",
  "types.luau": "Sparkdown has no runtime type table from the test harness.",
  "udata_direct.luau": "Sparkdown has no userdata.",
  "userdata.luau": "Sparkdown has no userdata.",
  "vector.luau": "Sparkdown has no vector type.",
  "vector_library.luau": "Sparkdown has no vector type.",
};

export const upstreamFiles = (): string[] =>
  readdirSync(UPSTREAM_DIR)
    .filter((file) => file.endsWith(".luau"))
    .sort();

export const upstreamCaseName = (file: string): string =>
  file.replace(/\.luau$/, "").replace(/_/g, "-");

const strict = new TextDecoder("utf-8", { fatal: true });

const hex = (byte: number): string => `\\x${byte.toString(16).padStart(2, "0")}`;

export const escapedText = (bytes: Uint8Array): string => {
  let text = "";
  let start = 0;
  let at = 0;
  while (at < bytes.length) {
    const width = utf8Width(bytes, at);
    if (width > 0) {
      at += width;
      continue;
    }
    text += strict.decode(bytes.subarray(start, at)) + hex(bytes[at]!);
    at += 1;
    start = at;
  }
  return text + strict.decode(bytes.subarray(start));
};

const continuation = (bytes: Uint8Array, at: number, count: number): boolean => {
  for (let index = 1; index <= count; index += 1) {
    const byte = bytes[at + index];
    if (byte === undefined || (byte & 0xc0) !== 0x80) {
      return false;
    }
  }
  return true;
};

const utf8Width = (bytes: Uint8Array, at: number): number => {
  const lead = bytes[at]!;
  if (lead < 0x80) return 1;
  const width = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  if (width === 0 || !continuation(bytes, at, width - 1)) return 0;
  try {
    strict.decode(bytes.subarray(at, at + width));
    return width;
  } catch {
    return 0;
  }
};

export const upstreamLuau = (file: string): string =>
  applyUpstreamPatches(file, escapedText(readFileSync(join(UPSTREAM_DIR, file))));

const UPSTREAM_STORE = `store result = ${UPSTREAM_RESULT}()`;

export const upstreamSource = (luau: string): string =>
  [
    UPSTREAM_STORE,
    "",
    `function ${UPSTREAM_RESULT}()`,
    "  local _, value = pcall(conformance_file)",
    "  return value",
    "end",
    "",
    "function conformance_file()",
    toSparkdown(luau, "divisions").text,
    "end",
    "",
  ].join("\n");

export const upstreamOracleSource = (file: string): string =>
  `${upstreamSource(upstreamLuau(file)).replace(UPSTREAM_STORE, "")}return ${UPSTREAM_RESULT}()\n`;

export const upstreamCase = (file: string): CorpusCase => {
  const name = upstreamCaseName(file);
  return {
    area: UPSTREAM_AREA,
    name,
    marks: { area: UPSTREAM_AREA, layer: "luau" },
    project: new Map([[MAIN_FILE, upstreamSource(upstreamLuau(file))]]),
    edits: new Map(),
    steps: [{ op: "createVm" }, { op: "global", name: "result" }],
    expected: [
      { op: "createVm", ok: true, diagnostics: [] },
      { op: "global", ok: true, value: "OK" },
    ],
  };
};
