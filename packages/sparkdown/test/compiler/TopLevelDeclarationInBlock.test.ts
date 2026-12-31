import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";
const TOP_LEVEL_STATEMENT = coded("top-level-statement");

type Report = { message: string; severity: number; at: string };

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler;
};

const read = (compiler: SparkdownCompiler) => {
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const reports: Report[] = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      message: reportText(d),
      severity: d.severity ?? 0,
      at: `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}`,
    }));
  return { reports, context: (program.context ?? {}) as Record<string, Record<string, unknown> | undefined> };
};

const compile = (text: string) => read(configured(text));

const misplaced = (reports: readonly Report[]) => reports.filter(({ message }) => message.startsWith("declaration-inside-"));

const misplacedIn = (declaration: string, position: string): string => {
  const [, keyword, form] = /^an? (\w+)(?: (block|loop))?$/.exec(position)!;
  if (form === "loop") return coded("declaration-inside-loop", { declaration, loop: keyword! });
  if (form !== "block") return coded("declaration-inside-body", { declaration, body: keyword! });
  return coded(position.startsWith("an ") ? "declaration-inside-if-block" : "declaration-inside-block", { declaration, block: keyword! });
};

const DECLARATIONS = [
  { type: "layout", keyword: "layout", name: "sheet", lines: ["layout sheet {", '  text "Hi"', "}"] },
  { type: "component", keyword: "component", name: "card", lines: ["replace component card {", "  box {", "  }", "}"] },
  { type: "style", keyword: "style", name: "fancy", lines: ["define style.fancy {", '  color = "red"', "}"] },
  { type: "animation", keyword: "animation", name: "wobble", lines: ["define animation.wobble {", "  declare duration = 1", "}"] },
  { type: "theme", keyword: "theme", name: "dusk", lines: ["define theme.dusk {", "  g = 1", "}"] },
  { type: "framing", keyword: "framing", name: "wide", lines: ["define framing.wide {", "  zoom = 1", "}"] },
  { type: "morph", keyword: "morph", name: "blend", lines: ["define morph.blend {", "  duration = 1", "}"] },
  { type: "texteffect", keyword: "texteffect", name: "shake", lines: ["define texteffect.shake {", "  duration = 1", "}"] },
  { type: "style", keyword: "override", name: "fresh", lines: ["override style.fresh {", '  color = "red"', "}"] },
  { type: "component", keyword: "replace", name: "fresh", lines: ["replace component fresh {", "  box {", "  }", "}"] },
] as const;

type Declaration = (typeof DECLARATIONS)[number];
type Context = ReturnType<typeof read>["context"];

const AMENDED: Partial<Record<Declaration["keyword"], readonly string[]>> = {
  override: ["define style.fresh {", '  color = "blue"', "}", ""],
  replace: ["component fresh {", "}", ""],
};

const entryOf = (context: Context, { type, name }: Declaration) => JSON.stringify(context[type]?.[name]);
const entriesWithout = new Map<Declaration, string | undefined>();
const isRegistered = (context: Context, declaration: Declaration) => {
  if (!entriesWithout.has(declaration)) {
    entriesWithout.set(declaration, entryOf(compile(withAmended(declaration, [])).context, declaration));
  }
  return entryOf(context, declaration) !== entriesWithout.get(declaration);
};

type Shape = { position: string; before: string[]; after: string[] };

const BLOCKS: Record<string, Shape> = {
  "an if": { position: "an if block", before: ["if g == 0 then"], after: ["end"] },
  "an elseif": { position: "an if block", before: ["if g == 1 then", "elseif g == 0 then"], after: ["end"] },
  "an else": { position: "an if block", before: ["if g == 1 then", "else"], after: ["end"] },
  "a for": { position: "a for loop", before: ["for i = 1, 2 do"], after: ["end"] },
  "a while": { position: "a while loop", before: ["while g == 1 do"], after: ["end"] },
  "a repeat": { position: "a repeat loop", before: ["repeat"], after: ["until g == 0"] },
  "a do": { position: "a do block", before: ["do"], after: ["end"] },
  "a match arm": { position: "a match block", before: ["match g", "  | 0 => A."], after: ["  | other => B.", "end"] },
  "a queue arm": { position: "a queue block", before: ["queue", "  | A."], after: ["  | B.", "end"] },
  "a cycle arm": { position: "a cycle block", before: ["cycle", "  | A."], after: ["  | B.", "end"] },
  "a choose preamble": { position: "a choose block", before: ["choose"], after: ["  + One", "    Hi.", "end"] },
  "a choose option": { position: "a choose block", before: ["choose", "  + One"], after: ["end"] },
  "a choose then clause": { position: "a choose block", before: ["choose", "  + One", "then"], after: ["end"] },
  "an if in a for": { position: "an if block", before: ["for i = 1, 2 do", "if g == 0 then"], after: ["end", "end"] },
  "a for in an if": { position: "a for loop", before: ["if g == 0 then", "for i = 1, 2 do"], after: ["end", "end"] },
};

const DEFINES: Record<string, Shape> = {
  "a define": { position: "a define", before: ["define thing {"], after: ["}"] },
  "a define between properties": { position: "a define", before: ["define thing {", "  a = 1"], after: ["  b = 2", "}"] },
  "a typed define": { position: "a define", before: ["define character.thing {"], after: ["}"] },
  "a table in a define": { position: "a define", before: ["define thing {", "  a = {"], after: ["  }", "}"] },
  "a table in a style": { position: "a define", before: ["define style.outer {", "  a = {"], after: ["  }", "}"] },
  "a nested block of a define": { position: "a define", before: ["define thing {", "  a {"], after: ["  }", "}"] },
  "a define in an if": { position: "a define", before: ["if g == 0 then", "define thing {"], after: ["}", "end"] },
  "a define in a function": { position: "a function", before: ["function f()", "define thing {"], after: ["}", "  return 0", "end"] },
};

const INDENT = 4;
const indented = (lines: readonly string[]) => lines.map((line) => " ".repeat(INDENT) + line);
const atTopLevel = (body: readonly string[]) => ["store g = 0", ...body, "scene start", "  Go.", "end", ""].join("\n");
const withAmended = ({ keyword }: Declaration, body: readonly string[]) =>
  atTopLevel(body) + (AMENDED[keyword] ?? []).join("\n");
const inScene = (body: readonly string[]) => ["store g = 0", "scene start", ...body, "  Go.", "end", ""].join("\n");
const around = (shape: Shape, lines: readonly string[]) => [...shape.before, ...indented(lines), ...shape.after];

const expectedAt = ({ keyword, lines }: (typeof DECLARATIONS)[number], position: string, line: number): Report => {
  const from = INDENT + lines[0].indexOf(keyword);
  return {
    message: misplacedIn(keyword, position),
    severity: 1,
    at: `${line}:${from}-${line}:${from + keyword.length}`,
  };
};

describe("a top-level declaration inside a story block or a define (I-1530)", () => {
  for (const [where, shape] of Object.entries({ ...BLOCKS, ...DEFINES })) {
    test(`in ${where}, each keyword is one error naming the position and registers nothing`, () => {
      for (const declaration of DECLARATIONS) {
        const { reports, context } = compile(withAmended(declaration, around(shape, declaration.lines)));
        expect(misplaced(reports)).toEqual([expectedAt(declaration, shape.position, 1 + shape.before.length)]);
        expect(isRegistered(context, declaration)).toBe(false);
      }
    });
  }

  test("the same declarations register and get no such error at the top level", () => {
    for (const declaration of DECLARATIONS) {
      const { reports, context } = compile(withAmended(declaration, declaration.lines));
      expect(misplaced(reports)).toEqual([]);
      expect(isRegistered(context, declaration), declaration.keyword).toBe(true);
    }
  });

  test("an if block adds only its own top-level statement error", () => {
    const { reports } = compile(atTopLevel(around(BLOCKS["an if"]!, DECLARATIONS[0].lines)));
    expect(reports.map(({ message }) => message).sort()).toEqual([
      coded("declaration-inside-if-block", { block: "if", declaration: "layout" }),
      TOP_LEVEL_STATEMENT,
    ]);
  });

  test("a block in a scene keeps its one placement error", () => {
    for (const shape of Object.values(BLOCKS)) {
      const { reports } = compile(inScene(around(shape, DECLARATIONS[0].lines)));
      expect(misplaced(reports)).toEqual([]);
      expect(reports.filter(({ message }) => message === coded("definition-inside-flow", { keyword: "layout" }))).toHaveLength(1);
    }
  });

  test("a style's own body keeps its field error", () => {
    for (const { lines } of DECLARATIONS) {
      const { reports } = compile(atTopLevel(["define style.outer {", ...indented(lines), "}"]));
      expect(misplaced(reports)).toEqual([]);
      expect(reports.filter(({ message }) => message === coded("unread-define-line"))).toHaveLength(1);
    }
  });

  test("a plain define, store or const in a block gets no such error", () => {
    for (const line of ["define plain {\n}", "store s = 1", "const c = 1"]) {
      expect(misplaced(compile(atTopLevel(around(BLOCKS["an if"]!, line.split("\n")))).reports)).toEqual([]);
    }
  });

  test("two declarations in one block are two errors", () => {
    const lines = [...DECLARATIONS[0].lines, ...DECLARATIONS[3].lines];
    expect(misplaced(compile(atTopLevel(around(BLOCKS["an if"]!, lines))).reports)).toHaveLength(2);
  });
});

describe("the error follows edits (I-1530)", () => {
  const follow = (start: string, edits: readonly [find: string, replace: string][]) => {
    let text = start;
    let version = 1;
    const compiler = configured(text);
    read(compiler);
    const positions: (string | undefined)[] = [];
    for (const [find, replace] of edits) {
      const from = text.indexOf(find);
      expect(from, find).toBeGreaterThanOrEqual(0);
      const positionAt = (offset: number) => {
        const lines = text.slice(0, offset).split("\n");
        return { line: lines.length - 1, character: lines[lines.length - 1]!.length };
      };
      version += 1;
      compiler.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges: [{ range: { start: positionAt(from), end: positionAt(from + find.length) }, text: replace }],
      });
      text = text.slice(0, from) + replace + text.slice(from + find.length);
      const edited = read(compiler);
      const fresh = compile(text);
      const sorted = (reports: Report[]) => reports.map((r) => `${r.at} ${r.message}`).sort();
      expect(sorted(edited.reports), JSON.stringify(text)).toEqual(sorted(fresh.reports));
      const registered = isRegistered(edited.context, DECLARATIONS[0]);
      expect(registered).toBe(isRegistered(fresh.context, DECLARATIONS[0]));
      const found = misplaced(edited.reports);
      expect(found.length).toBeLessThanOrEqual(1);
      const position = found[0]?.message;
      expect(registered && position !== undefined).toBe(false);
      positions.push(registered ? "registered" : position);
    }
    return positions;
  };

  const LAYOUT = 'layout sheet {\n  text "Hi"\n}\n';
  const told = (...positions: (string | undefined)[]) =>
    positions.map((position) => (position === undefined || position === "registered" ? position : misplacedIn("layout", position)));

  test("a layout moves into a block and out of it", () => {
    const start = `store g = 0\nif g == 0 then\nend\n${LAYOUT}scene start\n  Go.\nend\n`;
    expect(
      follow(start, [
        [`end\n${LAYOUT}`, `${LAYOUT}end\n`],
        [`${LAYOUT}end\n`, `end\n${LAYOUT}`],
        ["if g == 0 then\nend\n", "if g == 0 then\n"],
        ["}\n", "}\nend\n"],
        ["if g == 0 then\n", ""],
      ]),
    ).toEqual(told("an if block", "registered", "an if block", "an if block", "registered"));
  });

  test("the block around an unedited layout changes kind", () => {
    const start = `store g = 0\nqueue\n  | A.\n${LAYOUT}  | B.\nend\nscene start\n  Go.\nend\n`;
    expect(follow(start, [["queue", "cycle"], ["cycle", "shuffle"], ["B.", "C."]])).toEqual(told("a cycle block", "a shuffle block", "a shuffle block"));
    const loop = `store g = 0\nif g == 0 then\n${LAYOUT}end\nscene start\n  Go.\nend\n`;
    expect(follow(loop, [["if g == 0 then", "while g == 0 do"], ["while g == 0 do", "function f()"], ["function f()", "do"]])).toEqual(told("a while loop", "a function", "a do block"));
  });

  test("a scene opened or closed above an unedited block swaps the error for the placement error and back", () => {
    const start = `store g = 0\nscene a\n  Hi.\nend\nif g == 0 then\n${LAYOUT}end\nscene start\n  Go.\nend\n`;
    expect(follow(start, [["  Hi.\nend\n", "  Hi.\n"], ["  Hi.\n", "  Hi.\nend\n"], ["Hi.", "Hello."]])).toEqual(told(undefined, "an if block", "an if block"));
  });
});
