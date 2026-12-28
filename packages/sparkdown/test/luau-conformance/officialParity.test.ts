import { afterEach, describe, expect, test, vi } from "vitest";
import type { TypecheckModeName } from "../../src/compiler/types/typecheckModes";
import {
  analyzedState,
  DEADLINE,
  disposeAnalyses,
  newAnalysis,
  newCompiler,
  URI,
} from "../analysis-backend/analysisSession";
import { checkWithOfficialLuau, closeOfficialSession } from "./officialCheck";
import type { LuauMode } from "./typecheckTestHarness";
import { wordedCode, wordedText } from "../../src/compiler/diagnostics/wordedDiagnostics";

vi.setConfig({ testTimeout: 60000 });
afterEach(async () => {
  closeOfficialSession();
  await disposeAnalyses();
});

const HEADER_LINES = 3;

interface Answers {
  diagnostics: string[];
  types: Record<string, string | undefined>;
}

const KEYWORDS = /^(and|else|end|if|or|return|then)$/;

function placesOf(luau: string): [line: number, column: number][] {
  return luau.split("\n").flatMap((text, line) => {
    const start = /^ +(?:(?:local .*?|\w+) = |return |if )/.exec(text);
    if (!start) return [];
    return [...text.matchAll(/\b[a-z]\w*\b/g)]
      .filter(
        (match) => match.index >= start[0].length && !KEYWORDS.test(match[0]),
      )
      .map((match): [number, number] => [line, match.index]);
  });
}

const diagnosticLine = (
  line: number,
  column: number,
  endLine: number,
  endColumn: number,
  code: string,
  message: string,
) => `${line}:${column}-${endLine}:${endColumn} ${code}: ${message}`;

type Place = { line: number; column: number };

const byPosition = (a: Place, b: Place) =>
  a.line - b.line || a.column - b.column;

async function integrated(
  luau: string,
  mode: TypecheckModeName,
): Promise<Answers> {
  const text = `---\ntypecheck: ${mode}\n---\n${luau}`;
  const state = analyzedState(newCompiler({ [URI]: text }), [URI]);
  const analysis = await newAnalysis();
  const result = await analysis.check(state.documents, state.names, DEADLINE, undefined, state.definitionNames);
  if (result.status !== "ok")
    throw new Error(`${result.status} ${result.message ?? ""}`);
  const [document] = result.documents;
  const types: Answers["types"] = {};
  for (const [line, character] of placesOf(luau)) {
    const found = await analysis.queryType(
      URI,
      document!.version,
      { line: line + HEADER_LINES, character },
      undefined,
      DEADLINE,
    );
    types[`${line}:${character}`] = found?.type ?? undefined;
  }
  return {
    diagnostics: document!.diagnostics.map((diagnostic) =>
      diagnosticLine(
        diagnostic.start.line - HEADER_LINES,
        diagnostic.start.character,
        diagnostic.end.line - HEADER_LINES,
        diagnostic.end.character,
        wordedCode(diagnostic),
        wordedText(diagnostic),
      ),
    ),
    types,
  };
}

function native(
  luau: string,
  mode: LuauMode,
  places: readonly string[],
): Answers {
  const result = checkWithOfficialLuau(luau, {
    mode,
    fixture: "BuiltinsFixture",
  });
  try {
    return {
      diagnostics: [...result.diagnostics].sort(byPosition).map((d) =>
        diagnosticLine(
          d.line,
          d.column,
          d.endLine,
          d.endColumn,
          d.code,
          d.message,
        ),
      ),
      types: Object.fromEntries(
        places.map((place) => [
          place,
          result
            .findOptional({
              typeAt: place.split(":").map(Number) as [number, number],
            })
            ?.print(),
        ]),
      ),
    };
  } finally {
    result.dispose!();
  }
}

const PROGRAMS: Record<string, string> = {
  "mismatches in annotated functions": `function greet(name: string): string
  local label: number = name
  return label
end
function twice(count: number): number
  return greet(count)
end
`,
  "refinements of unions": `type Shape = { kind: "circle", radius: number } | { kind: "square", side: number }
function area(shape: Shape, scale: number?): number
  if shape.kind == "circle" then
    return shape.radius * scale
  end
  local side = shape.side
  local missing = shape.radius
  return if scale then side * scale else side
end
`,
  "generic functions": `function first<T>(items: { T }, fallback: T): T
  local item = items[1]
  return item or fallback
end
function use(): string
  local number = first({ 1, 2 }, 3)
  return number
end
`,
  "built-in type functions": `type Point = { x: number, y: string }
function read(point: Point, key: keyof<Point>): index<Point, "x">
  local value: rawget<Point, "y"> = point.x
  return value
end
`,
  "arguments a checked built-in refuses": `function shout(): string
  local count: number = 5
  local text = string.lower(count)
  return string.rep(text, "many")
end
`,
  "a type function the program defines": `type function optional(value)
  return types.unionof(value, types.singleton(nil))
end
function pick(value: optional<string>): string
  return value
end
`,
};

describe("the production path agrees with Luau's own fixture on the same Luau", () => {
  for (const [name, luau] of Object.entries(PROGRAMS))
    test.each(["strict", "nonstrict"] as const)(`${name}, %s`, async (mode) => {
      const production = await integrated(luau, mode);
      const places = Object.keys(production.types);
      expect(places.length).toBeGreaterThan(2);
      expect(Object.values(production.types)).not.toContain(undefined);
      expect(production).toEqual(native(luau, mode, places));
      if (mode === "strict" || name === "arguments a checked built-in refuses")
        expect(production.diagnostics.length).toBeGreaterThan(0);
    });

  test("the comparison notices a program, a mode or a type that differs", async () => {
    const luau = PROGRAMS["refinements of unions"]!;
    const production = await integrated(luau, "strict");
    const places = Object.keys(production.types);
    for (const [source, mode] of [
      [luau.replace("scale: number?", "scale: string?"), "strict"],
      [luau, "nonstrict"],
    ] as const)
      expect(production.diagnostics).not.toEqual(
        native(source, mode, places).diagnostics,
      );
    expect(production.types).not.toEqual(
      native(luau.replaceAll("radius", "length"), "strict", places).types,
    );
  });
});
