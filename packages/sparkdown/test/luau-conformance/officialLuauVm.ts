import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { toLuau } from "../luauSpelling.ts";

export const OFFICIAL_VM_DIR = new URL("./upstream/vm/", import.meta.url);
export const OFFICIAL_VM_FILES = [
  "bridge.cpp",
  "luau-vm.cjs",
  "luau-vm.wasm",
] as const;

const artifact = new URL("luau-vm.cjs", OFFICIAL_VM_DIR);
const wasm = new URL("luau-vm.wasm", OFFICIAL_VM_DIR);

export type LuauRunStatus = "ok" | "compile-error" | "runtime-error";

export interface LuauRun {
  status: LuauRunStatus;
  output: string;
  prints: string[];
  returned: string;
  error: string | null;
}

export interface LuauRunOptions {
  chunkname?: string;
  interruptLimit?: number;
}

export type LuauVm = (
  source: string | Uint8Array,
  options?: LuauRunOptions,
) => LuauRun;

interface Module {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  ccall(name: string, result: string, types: string[], args: unknown[]): number;
}

const STATUSES: LuauRunStatus[] = ["ok", "compile-error", "runtime-error"];

export function conformancePin(): string {
  const pin = readFileSync(
    new URL("../VENDORING.md", OFFICIAL_VM_DIR),
    "utf8",
  ).match(/copied from: `([a-f0-9]+)`/)?.[1];
  if (!pin) throw new Error("VENDORING.md names no conformance pin");
  return pin;
}

export function verifyOfficialLuauVm(dir: URL = OFFICIAL_VM_DIR): void {
  const manifest = JSON.parse(
    readFileSync(new URL("build.json", dir), "utf8"),
  ) as { upstream: string; sha256: Record<string, string> };
  if (manifest.upstream !== conformancePin())
    throw new Error(
      "Official Luau VM differs from the conformance pin; rebuild it (VENDORING.md)",
    );
  for (const file of OFFICIAL_VM_FILES) {
    const hash = createHash("sha256")
      .update(readFileSync(new URL(file, dir)))
      .digest("hex");
    if (manifest.sha256[file] !== hash)
      throw new Error(
        `Official Luau VM artifact hash mismatch: ${file}; rebuild it (VENDORING.md)`,
      );
  }
}

const decoder = new TextDecoder("utf-8");

export async function loadOfficialLuauVm(): Promise<LuauVm> {
  verifyOfficialLuauVm();
  const factory = createRequire(import.meta.url)(fileURLToPath(artifact));
  const module: Module = await factory({ wasmBinary: readFileSync(wasm) });
  const read = (data: string, size: string) => {
    const pointer = module.ccall(data, "number", [], []);
    const length = module.ccall(size, "number", [], []);
    return decoder.decode(module.HEAPU8.slice(pointer, pointer + length));
  };
  const prints = () => {
    const pointer = module.ccall("output_data", "number", [], []);
    const count = module.ccall("print_count", "number", [], []);
    const lines: string[] = [];
    let start = 0;
    for (let index = 0; index < count; index += 1) {
      const end = module.ccall("print_end", "number", ["number"], [index]);
      lines.push(decoder.decode(module.HEAPU8.slice(pointer + start, pointer + end - 1)));
      start = end;
    }
    return lines;
  };
  return (source, options = {}) => {
    const bytes =
      typeof source === "string" ? Buffer.from(toLuau(source, "divisions").text, "utf8") : source;
    const pointer = module._malloc(Math.max(bytes.length, 1));
    module.HEAPU8.set(bytes, pointer);
    let code: number;
    try {
      code = module.ccall(
        "run_snippet",
        "number",
        ["number", "number", "string", "number"],
        [
          pointer,
          bytes.length,
          options.chunkname ?? "=main",
          options.interruptLimit ?? 100_000_000,
        ],
      );
    } finally {
      module._free(pointer);
    }
    const status = STATUSES[code];
    if (!status) throw new Error(`Official Luau VM returned status ${code}`);
    return {
      status,
      output: read("output_data", "output_size"),
      prints: prints(),
      returned: read("returned_data", "returned_size"),
      error: status === "ok" ? null : read("failure_data", "failure_size"),
    };
  };
}
