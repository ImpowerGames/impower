import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const DIRECTORY = new URL("./upstream/typecheck-fixture/", import.meta.url);
const PRODUCTION = new URL("../../native/luau-analysis/", import.meta.url);
const EMSCRIPTEN = "4.0.10";
const BUILT_FILES = [
  "bridge.cpp",
  "fixtures.cpp",
  "fixtures.h",
  "session.cpp",
  "session.h",
  "error-kind.cpp",
  "error-kind.h",
  "luau-fixture.cjs",
  "luau-fixture.wasm",
];

export interface FixtureBuild {
  upstream: string;
  emscripten: string;
  compileFlags: string[];
  linkFlags: string[];
  sources: Record<string, string>;
  artifacts: Record<string, string>;
}

export type FixtureFailureKind =
  | "assertion"
  | "exception"
  | "internal-error"
  | "memory"
  | "request"
  | "time-limit"
  | "trap";

export class FixtureFailure extends Error {
  constructor(
    readonly kind: FixtureFailureKind,
    message: string,
    readonly handlerCalls?: number,
  ) {
    super(`${kind}: ${message}`);
    this.name = "FixtureFailure";
  }
}

interface FixtureModule {
  HEAPU8: Uint8Array;
  ccall(
    name: string,
    result: "number",
    types: string[],
    args: unknown[],
  ): number;
  _fixture_assertion(): number;
}

export function fixtureBuildProblems(
  build: FixtureBuild,
  pin: string,
  read: (file: string) => Uint8Array,
): string[] {
  const problems: string[] = [];
  if (build.upstream !== pin)
    problems.push(
      `built from Luau ${build.upstream}, but the cases are pinned to ${pin}`,
    );
  if (build.emscripten !== EMSCRIPTEN)
    problems.push(
      `built with Emscripten ${build.emscripten}, not ${EMSCRIPTEN}`,
    );
  const recorded = new Map(
    Object.entries({ ...build.sources, ...build.artifacts }),
  );
  for (const file of new Set([...BUILT_FILES, ...recorded.keys()])) {
    const expected = recorded.get(file);
    if (expected === undefined) {
      problems.push(`${file} is not recorded in build.json`);
      continue;
    }
    const actual = createHash("sha256").update(read(file)).digest("hex");
    if (actual !== expected)
      problems.push(`${file} is not the file that was built`);
  }
  return problems;
}

export function readFixtureFile(file: string): Uint8Array {
  const directory = file.startsWith("error-kind.") ? PRODUCTION : DIRECTORY;
  return readFileSync(new URL(file, directory));
}

export function readFixtureBuild(): FixtureBuild {
  return JSON.parse(
    readFileSync(new URL("build.json", DIRECTORY), "utf8"),
  ) as FixtureBuild;
}

export function fixturePin(): string {
  return (
    JSON.parse(
      readFileSync(new URL("../typecheck-cases.json", DIRECTORY), "utf8"),
    ) as { pin: string }
  ).pin;
}

let binary: Uint8Array | undefined;
let factory: ((options: object) => FixtureModule) | undefined;

function instantiate(): FixtureModule {
  if (!factory || !binary) {
    const problems = fixtureBuildProblems(
      readFixtureBuild(),
      fixturePin(),
      readFixtureFile,
    );
    if (problems.length)
      throw new Error(
        `The official Luau test fixture is stale; rebuild it (upstream/VENDORING.md):\n${problems.join("\n")}`,
      );
    binary = readFixtureFile("luau-fixture.wasm");
    factory = createRequire(import.meta.url)(
      fileURLToPath(new URL("luau-fixture.cjs", DIRECTORY)),
    ) as (options: object) => FixtureModule;
  }
  return factory({ wasmBinary: binary, print: () => {}, printErr: () => {} });
}

function encode(parts: readonly string[]): Uint8Array {
  return Buffer.concat(
    parts.flatMap((part) => {
      const bytes = Buffer.from(part, "utf8");
      return [Buffer.from(`${bytes.length}:`), bytes];
    }),
  );
}

let shared: OfficialFixture | undefined;

export class OfficialFixture {
  private constructor(private readonly module: FixtureModule) {}

  static open(): OfficialFixture {
    return (shared ??= new OfficialFixture(instantiate()));
  }

  call<T = null>(...parts: string[]): T {
    if (shared !== this)
      throw new FixtureFailure(
        "request",
        "this native fixture was discarded after a failure",
      );
    const request = encode(parts);
    let pointer: number;
    try {
      pointer = this.module.ccall(
        "fixture_call",
        "number",
        ["array", "number"],
        [request, request.length],
      );
    } catch (error) {
      shared = undefined;
      const assertion = this.text(this.module._fixture_assertion());
      throw assertion
        ? new FixtureFailure("assertion", assertion)
        : new FixtureFailure("trap", String(error));
    }
    const answer = JSON.parse(this.text(pointer)) as
      | { value: T }
      | {
          failure: FixtureFailureKind;
          message: string;
          handlerCalls?: number;
        };
    if (!("failure" in answer)) return answer.value;
    if (answer.failure !== "request" && answer.failure !== "internal-error")
      shared = undefined;
    throw new FixtureFailure(
      answer.failure,
      answer.message,
      answer.handlerCalls,
    );
  }

  get discarded(): boolean {
    return shared !== this;
  }

  private text(pointer: number): string {
    const end = this.module.HEAPU8.indexOf(0, pointer);
    return Buffer.from(this.module.HEAPU8.subarray(pointer, end)).toString(
      "utf8",
    );
  }
}
