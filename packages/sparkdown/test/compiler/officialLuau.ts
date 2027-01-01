import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { columnBefore, toLuau, type Respelling } from "../luauSpelling.ts";

const artifact = new URL(
  "../luau-conformance/upstream/ast/luau-ast.cjs",
  import.meta.url,
);
const wasm = new URL(
  "../luau-conformance/upstream/ast/luau-ast.wasm",
  import.meta.url,
);
export const officialLuauAvailable = existsSync(artifact) && existsSync(wasm);
export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };
export interface OfficialResult {
  root: Json;
  errors: number;
  diagnostics: OfficialSyntaxError[];
}

export interface OfficialSyntaxError {
  message: string;
  location: {
    begin: { line: number; column: number };
    end: { line: number; column: number };
  };
}

interface Module {
  HEAPU8: Uint8Array;
  ccall(name: string, result: string, types: string[], args: unknown[]): number;
}

const LOCATION = /^(\d+),(\d+) - (\d+),(\d+)$/;

function placeAsWritten(place: string, respelling: Respelling): string {
  const [, line, column, endLine, endColumn] = LOCATION.exec(place) ?? [];
  if (endColumn === undefined) return place;
  const at = (onLine: string, atColumn: string) => `${onLine},${columnBefore(respelling, Number(onLine), Number(atColumn), "byte")}`;
  return `${at(line!, column!)} - ${at(endLine!, endColumn)}`;
}

function treeAsWritten(value: Json, respelling: Respelling): Json {
  if (Array.isArray(value)) return value.map((item) => treeAsWritten(item, respelling));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      typeof item === "string" && /^(location|.*Location)$/.test(key) ? placeAsWritten(item, respelling) : treeAsWritten(item, respelling),
    ]),
  );
}

function errorAsWritten({ message, location }: OfficialSyntaxError, respelling: Respelling, sourceLines: readonly string[]): OfficialSyntaxError {
  const at = ({ line, column }: { line: number; column: number }) => ({ line, column: columnBefore(respelling, line, column, "byte") });
  const begin = at(location.begin);
  const sign = /^\\=?/.exec(Buffer.from(sourceLines[begin.line] ?? "").toString("latin1").slice(begin.column))?.[0];
  const quoted = sign && `'${sign.replace("\\", "//")}'`;
  if (!quoted || !message.includes(quoted)) return { message, location: { begin, end: at(location.end) } };
  return { message: message.replace(quoted, () => `'${sign}'`), location: { begin, end: { line: begin.line, column: begin.column + sign.length } } };
}

function resultAsWritten(result: OfficialResult, respelling: Respelling, source: string): OfficialResult {
  if (respelling.text === source) return result;
  const sourceLines = source.split("\n");
  return {
    root: respelling.moves.length > 0 ? treeAsWritten(result.root, respelling) : result.root,
    errors: result.errors,
    diagnostics: result.diagnostics.map((error) => errorAsWritten(error, respelling, sourceLines)),
  };
}

export async function loadOfficialLuau(
  snapshot: "runtime" | "typecheck" = "runtime",
): Promise<(source: string) => OfficialResult> {
  const selectedArtifact =
    snapshot === "runtime"
      ? artifact
      : new URL(
          "../luau-conformance/upstream/typecheck-ast/luau-ast.cjs",
          import.meta.url,
        );
  const selectedWasm = new URL("luau-ast.wasm", selectedArtifact);
  const manifest = JSON.parse(
    readFileSync(new URL("build.json", selectedArtifact), "utf8"),
  ) as { upstream: string; sha256: Record<string, string> };
  const pin =
    snapshot === "typecheck"
      ? JSON.parse(
          readFileSync(
            new URL("../typecheck-cases.json", selectedArtifact),
            "utf8",
          ),
        ).pin
      : readFileSync(new URL("../VENDORING.md", artifact), "utf8").match(
          /copied from: `([a-f0-9]+)`/,
        )?.[1];
  if (manifest.upstream !== pin)
    throw new Error(
      "Official parser differs from the conformance pin; rebuild it (VENDORING.md)",
    );
  for (const file of ["bridge.cpp", "luau-ast.cjs", "luau-ast.wasm"]) {
    const hash = createHash("sha256")
      .update(readFileSync(new URL(file, selectedArtifact)))
      .digest("hex");
    if (manifest.sha256[file] !== hash)
      throw new Error(
        `Official parser artifact hash mismatch: ${file}; rebuild it (VENDORING.md)`,
      );
  }
  const factory = createRequire(import.meta.url)(
    fileURLToPath(selectedArtifact),
  );
  const module: Module = await factory({
    wasmBinary: readFileSync(selectedWasm),
  });
  const readString = (pointer: number) => {
    const end = module.HEAPU8.indexOf(0, pointer);
    return Buffer.from(module.HEAPU8.subarray(pointer, end)).toString("latin1");
  };
  return (source) => {
    const respelling = toLuau(source, "divisions");
    const pointer = module.ccall("parse_ast", "number", ["string"], [respelling.text]);
    const output = readString(pointer);
    const json = output.replace(/"(?:[^"\\]|\\.)*"|-?Infinity|NaN/g, (token) =>
      token.startsWith('"') ? token : JSON.stringify(token),
    );
    const result: OfficialResult = {
      root: JSON.parse(json) as Json,
      errors: module.ccall("parse_errors", "number", [], []),
      diagnostics: JSON.parse(
        readString(module.ccall("parse_error_json", "number", [], [])),
      ) as OfficialSyntaxError[],
    };
    return resultAsWritten(result, respelling, source);
  };
}
