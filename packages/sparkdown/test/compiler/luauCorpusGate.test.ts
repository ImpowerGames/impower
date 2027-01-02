import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import type { SyntaxNode, Tree } from "@lezer/common";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { withShallowerSnippets } from "../luau-conformance/typecheck/shallowerSnippets";
import { expectWithinPin, reportStalePin } from "./knownDifferences";
import { parseSource } from "./grammarSnapshot";
import { fixtureUnits, sdFixtures, type FixtureUnit } from "./luauFixtureUnits";
import { officialSyntaxErrors, parseOfficialSyntax } from "./officialSyntax";
import {
  CORPUS_INVENTORY,
  corpusInputs,
  KNOWN_CORPUS_FAILURES,
  placeSnippet,
  UNREPRESENTED_FORMS,
  UNREPRESENTED_UNITS,
  type CorpusCheck,
  type CorpusInput,
  type CorpusSource,
  type KnownCorpusFailure,
} from "./luauCorpus";
import { captureLintPort, capturePortSnippets } from "./luauPortCapture";
import { statementExtentProblems } from "./luauStatementExtents";
import { characterToRetype, LuauUnitCompile, NOT_SYNTAX_IN_STORY } from "./luauUnitCompile";

const ports = vi.hoisted(() => new Map<string, PortedCase[]>());
vi.mock("../luau-conformance/typecheck/portedCases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../luau-conformance/typecheck/portedCases")>()),
  portUpstreamFile: (file: string, cases: PortedCase[]) => {
    ports.set(file, withShallowerSnippets(file, cases));
  },
}));
const PORTS = join(dirname(fileURLToPath(import.meta.url)), "..", "luau-conformance", "typecheck");
for (const file of readdirSync(PORTS).filter((f) => /\.test\.ts$/.test(f)).sort()) {
  await import(`../luau-conformance/typecheck/${file}`);
}

const capture = await capturePortSnippets();
const INPUTS = corpusInputs(ports, capture.snippets);
const LUAU_FILES = INPUTS.filter((input) => input.source === "conformance").map((input) => ({
  name: input.name.replace("conformance/", "file/"),
  text: input.text.slice(input.snippetStart, input.snippetStart + input.luau.lastIndexOf("\nend") - input.luauSnippetStart),
}));
const FIXTURES = sdFixtures()
  .map((fixture) => ({ ...fixture, units: fixtureUnits(parseSource(fixture.text), fixture.text).map((unit) => ({ ...unit, name: unitName(fixture.name, fixture.text, unit) })) }))
  .filter((fixture) => fixture.units.length > 0);
const UNITS = FIXTURES.flatMap((fixture) => fixture.units);
const unrepresentedUnits = new Set(UNREPRESENTED_UNITS.map((unit) => unit.input));
const isUnrepresented = (unit: { name: string; luau: string }) => unrepresentedUnits.has(unit.name) || UNREPRESENTED_FORMS.some(({ form }) => form.test(unit.luau));

const fixtureName = (fixture: { name: string }) => `sd/${fixture.name}`;

function unitName(fixture: string, text: string, unit: FixtureUnit): string {
  return `sd/${fixture}:${text.slice(0, unit.from).split("\n").length}`;
}
const LEFT_OPEN = /, got <eof>/;
const CLOSED_EARLY = /^Expected <eof>, got 'end'/;

type OfficialError = ReturnType<typeof officialSyntaxErrors>[number];

const END_KEYWORD = /\bend\b/g;

function luauExtent(input: CorpusInput, errors: OfficialError[]): { end: number; says: string } {
  if (errors.some((error) => CLOSED_EARLY.test(error.message))) {
    for (const match of input.luau.matchAll(END_KEYWORD)) {
      if (match.index < input.luauSnippetStart) continue;
      const close = match.index + "end".length;
      if (officialSyntaxErrors(input.luau.slice(0, close)).some((error) => LEFT_OPEN.test(error.message))) continue;
      const end = input.snippetStart + (close - input.luauSnippetStart);
      return { end, says: `at the \`end\` that closes it before the surplus one, ${where(input, end)}` };
    }
    throw new Error(`${input.name}: Luau reports a surplus \`end\`, but no earlier \`end\` closes the function`);
  }
  if (errors.some((error) => LEFT_OPEN.test(error.message))) {
    return { end: input.text.length, says: "at the end of the input, left open" };
  }
  return { end: input.functionEnd, says: `at its own \`end\`, ${where(input, input.functionEnd)}` };
}
const known = new Map(KNOWN_CORPUS_FAILURES.map((entry) => [`${entry.input} ${entry.check}`, entry]));
const compiler = new SparkdownCompiler();
compiler.configure({ files: [] } as never);
const parser = compiler.documents.parser;

function where(input: CorpusInput, offset: number): string {
  const start = input.text.lastIndexOf("\n", offset - 1) + 1;
  const end = input.text.indexOf("\n", offset);
  const line = input.text.slice(0, start).split("\n").length - 1;
  return `${line}:${offset - start} ${JSON.stringify(input.text.slice(start, end < 0 ? undefined : end))}`;
}

function snippetFunction(input: CorpusInput, tree: Tree): SyntaxNode | string {
  let node: SyntaxNode | null = tree.topNode.firstChild;
  while (node && node.to <= input.functionStart) node = node.nextSibling;
  if (!node || node.from !== input.functionStart || node.name !== "LuauFunctionDefinition") {
    return `no function begins at ${where(input, input.functionStart)}: found ${node?.name ?? "nothing"}`;
  }
  return node;
}

function incompleteNodes(input: CorpusInput, fn: SyntaxNode): string[] {
  const found: string[] = [];
  const visit = (node: SyntaxNode): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.type.isError) found.push(`${child.name} ${where(input, child.from)}`);
      visit(child);
    }
  };
  visit(fn);
  return [...new Set(found)];
}

const ticketOf = (entry: KnownCorpusFailure): string => (entry.issue ? `#${entry.issue}` : (entry.divergence ?? entry.limit)!);

function expectGate(input: { name: string }, check: CorpusCheck, failed: boolean, report: string): void {
  const entry = known.get(`${input.name} ${check}`);
  if (entry) {
    const failure = `a failure of the ${check} check`;
    expectWithinPin(
      { ticket: ticketOf(entry), subject: input.name, list: "KNOWN_CORPUS_FAILURES" },
      [failure],
      failed ? [failure] : [],
    );
  } else {
    expect(
      failed,
      `${input.name} fails the ${check} check. Fix it, or list it in KNOWN_CORPUS_FAILURES with the open slice or Bug under #4034 or #1575 that covers it (a documented divergence or grammar limit is listed with its section).\n${report}`,
    ).toBe(false);
  }
}

describe("Luau corpus gate", () => {
  test("reads the inventory of every source, and lists each known failure once, for an input that exists", () => {
    const counts = Object.fromEntries(
      (Object.keys(CORPUS_INVENTORY) as CorpusSource[]).map((source) => [source, INPUTS.filter((input) => input.source === source).length]),
    );
    expect(counts, "the corpus changed size; update CORPUS_INVENTORY with the change that caused it").toEqual(CORPUS_INVENTORY);
    const inputs = [...INPUTS, ...LUAU_FILES, ...UNITS];
    const names = new Set(inputs.map((input) => input.name));
    expect(names.size, "every input has its own name").toBe(inputs.length);
    for (const fixture of FIXTURES) names.add(fixtureName(fixture));
    const gone = (entry: { input: string }) => !names.has(entry.input);
    expect(KNOWN_CORPUS_FAILURES.filter((entry) => gone(entry) && !entry.input.startsWith("sd/")).map((entry) => entry.input)).toEqual([]);
    for (const entry of KNOWN_CORPUS_FAILURES.filter(gone)) reportStalePin({ ticket: ticketOf(entry), subject: entry.input, list: "KNOWN_CORPUS_FAILURES" }, ["a unit in the fixtures"]);
    for (const entry of UNREPRESENTED_UNITS.filter(gone)) reportStalePin({ ticket: "#1576", subject: entry.input, list: "UNREPRESENTED_UNITS" }, ["a unit in the fixtures"]);
    expect(known.size).toBe(KNOWN_CORPUS_FAILURES.length);
    expect(
      KNOWN_CORPUS_FAILURES.filter((entry) => [entry.issue, entry.divergence, entry.limit].filter(Boolean).length !== 1).map((entry) => entry.input),
      "each entry names one issue, one divergence or one grammar limit",
    ).toEqual([]);
    expect(unrepresentedUnits.size).toBe(UNREPRESENTED_UNITS.length);
    expect(
      capture.unreached,
      "a port's harness call never ran, so its snippet is not in the corpus; make luauPortCapture.ts reach it",
    ).toEqual([]);
    expect(
      capture.aborted,
      "a port's test body threw while its snippets were read, so a later snippet may be missing; make luauPortCapture.ts run it through",
    ).toEqual([]);
  });

  test("reads the Luau of the .sd fixtures, most of it accepted by Luau", () => {
    expect(FIXTURES.length).toBeGreaterThan(300);
    expect(UNITS.filter((unit) => parseOfficialSyntax(unit.luau).errors === 0).length).toBeGreaterThan(600);
    expect(LUAU_FILES.length).toBe(CORPUS_INVENTORY.conformance);
  });

  test("projects a fixture's Sparkdown away in place, so Luau reads each unit at its own offsets", () => {
    const text = [
      "store coins = 3",
      "define pet {",
      "  feed(food)",
      "    self.food = food",
      "  end",
      "}",
      "scene start",
      "  & coins += cycle 1 | 2 end",
      "  if coins > 1 then",
      "    You have {coins}.",
      "    & print(@/a+/g, x@y)",
      "  end",
      "end",
    ].join("\n");
    const units = fixtureUnits(parseSource(text), text);
    expect(units.map((unit) => unit.luau.replace(/[ \n]+/g, " ").trim())).toEqual([
      "local coins = 3",
      "function feed(food) self.food = food end",
      "coins += _____________()",
      "if coins > 1 then print(____(), x_y) end",
    ]);
    for (const unit of units) {
      expect(unit.luau.length).toBe(unit.to - unit.from + unit.luauPrefix);
      expect(parseOfficialSyntax(unit.luau).errors).toBe(0);
    }
  });

  test("reads a method in a definition as a function, and a call there as no unit", () => {
    const unitsOf = (body: string) => {
      const text = `scene start\n  define gadget.mine {\n${body}\n  }\nend\n`;
      return fixtureUnits(parseSource(text), text).map((unit) => unit.luau);
    };
    expect(unitsOf("    go(\n      a\n    )\n    end")).toEqual(["function go(\n      a\n    )\n    end"]);
    expect(unitsOf("    print(1)")).toEqual([]);
    expect(unitsOf("    print(\n      1\n    ); ring = 2")).toEqual([]);
  });

  test.each([
    ["external = 1", "external = 1", 0, false],
    ["external()", "external()", 0, false],
    ["external message(x)", "external message(x)", 1, true],
    ["external --[[ c ]] message(x)", "external --[[ c ]] message(x)", 1, true],
  ])("reads %s as written, and as Sparkdown's own form only where Luau rejects it", (text, luau, errors, ownForm) => {
    const [unit, ...rest] = fixtureUnits(parseSource(text), text);
    expect(rest).toEqual([]);
    expect(unit!.luau).toBe(luau);
    expect(parseOfficialSyntax(unit!.luau).errors).toBe(errors);
    expect(UNREPRESENTED_FORMS.some(({ form }) => form.test(unit!.luau))).toBe(ownForm);
    expect([...text].some((_, at) => unit!.isSparkdown(at))).toBe(false);
  });

  test.each([
    ["a statement the tree does not begin", "a = 1\n-- = 2", "a = 1\nb  = 2", /the tree begins no Reassignment where Luau begins its AstStatAssign, 2:0/],
    ["a statement Luau does not have", "a = 1\nb  = 2", "a = 1\n-- = 2", /the tree has a Reassignment that Luau does not, 2:0/],
    ["a statement that runs into the next", "local a = b (c)()", "local a = b;(c)()", /the tree ends the VariableDefinition 1:0 "local a = b \(c\)\(\)" where Luau ends it as 1:0 "local a = b"/],
    ["a declaration that ends before its value does", "local a = 1 ;+b()", "local a = 1  +b()", /the tree ends the VariableDefinition 1:0 "local a = 1" before the end Luau gives it, 1:0/],
    ["a declaration that ends before its last operand", "local a = 1 < b >;c()", "local a = 1 < b > c()", /the tree ends the VariableDefinition 1:0 "local a = 1 < b >" before the end Luau gives it, 1:0/],
    ["a return that ends before its list's next value", "return a ; b", "return a , b", /the tree ends the ReturnStatement 1:0 "return a" before the end Luau gives it, 1:0/],
    ["a declaration that ends before its call's next argument", "local a = f 'x' ;{}", "local a = f 'x'  {}", /the tree ends the VariableDefinition 1:0 "local a = f 'x'" before the end Luau gives it, 1:0/],
    ["an assignment on two lines that ends before its list does", "a, b\n= 1 ;2", "a, b\n= 1 ,2", /the tree ends the Reassignment 1:0 "a, b\\n= 1" before the end Luau gives it, 1:0/],
    ["a path that runs from one statement into the next", "aa.b.c(d)", "a()b.c(d)", /the tree's \w+ runs past the end of Luau's AstStatExpr 1:0 "aa\."/],
    ["a value the tree gives to a declaration that Luau ends before it", "local g\n: any = 5", "local g\nh.any = 5", /the tree ends the VariableDefinition 1:0 "local g\\n: any = 5" where Luau ends it as 1:0 "local g"/],
    ["a target the tree begins on a later line than Luau", "t\nu\n= 2", "t\n \n= 2", /the tree begins no Reassignment where Luau begins its AstStatAssign, 1:0/],
    ["a target cut from its operator by an operation's line", "g\n+ 1\n= 3", "g\n   \n= 3", /the tree begins no Reassignment where Luau begins its AstStatAssign, 1:0/],
    ["a declaration cut from its value by a line that is no annotation", "local g\n any = 5", "local g\n:any = 5", /the tree has a Reassignment that Luau does not, 2:1 "any = 5"/],
    ["a block that closes at another `end`", "do a() end b() ", "do a()  b() end", /the tree ends the DoBlock 1:0 "do a\(\) end" where Luau ends it as/],
  ])("the statement check reports %s", (_, written, luau, problem) => {
    expect(luau).toHaveLength(written.length);
    const { root, errors } = parseOfficialSyntax(luau);
    expect(errors).toBe(0);
    const problems = statementExtentProblems(parseSource(written, true), written, { luau, root, from: 0, to: written.length, documentOffset: (at) => at });
    expect(problems.join("\n")).toMatch(problem);
  });

  test.each([
    ["t\n.x\n+= 2", 1],
    ["t\n[\"x\"]\n.y -= 1", 1],
    ["local g\n: any = 5", 1],
    ["local a\n: number, b\n: number = 1, 2", 1],
    ["t.x, g\n= 2, 3", 1],
    ["f()\nt.x\n+= 2", 2],
    ["g = g\n+ 1\nt\n.x\n+= 2", 2],
    ["local g\ng\n= 5", 2],
    ["local g\ng.x\n+= 5", 2],
  ])("reads %j as Luau's %i statements", (text, count) => {
    const { root, errors } = parseOfficialSyntax(text);
    expect(errors).toBe(0);
    expect((root as unknown as { body: unknown[] }).body).toHaveLength(count);
    expect(statementExtentProblems(parseSource(text, true), text, { luau: text, root, from: 0, to: text.length, documentOffset: (at) => at })).toEqual([]);
  });

  test("reads a linter case's snippets from every group that continues it", () => {
    expect(
      INPUTS.filter((input) => input.name.startsWith("lint/LintExistingWarnings.test.ts/") && input.luau.includes("print(table.nogetn())")).length,
    ).toBe(1);
  });

  test("reports a port body that stops before its later snippets", async () => {
    const port = [
      `import { expect, test } from "vitest";`,
      `import { lintInFunction } from "./diagnosticTestHarness";`,
      `// Luau: RowsFixture`,
      `test("rows", () => {`,
      `  for (const body of ["return 1", "return 2"]) {`,
      `    const [first] = lintInFunction(body);`,
      `    expect(first!.line).toBe(0);`,
      `  }`,
      `});`,
    ].join("\n");
    const result = await captureLintPort("LintRowsFixture.test.ts", port);
    expect(result.snippets.map((snippet) => snippet.text)).toEqual(["return 1"]);
    expect(result.unreached).toEqual([]);
    expect(result.aborted).toHaveLength(1);
    expect(result.aborted[0]).toMatch(/^LintRowsFixture\.test\.ts: rows: /);
  });

  test("expects a function that Luau closes early to end at the `end` Luau closes it at", () => {
    const input = placeSnippet("surplus", "lint", "local a = 1\nclass A\n  x = 1\nend\nprint(a)");
    const errors = officialSyntaxErrors(input.luau);
    expect(errors.some((error) => CLOSED_EARLY.test(error.message))).toBe(true);
    const classEnd = input.text.indexOf("\nend\nprint(a)") + "\nend".length;
    expect(luauExtent(input, errors).end).toBe(classEnd);
    const fn = snippetFunction(input, parser.parse(input.text));
    expect(typeof fn === "string" ? fn : fn.to).toBe(classEnd);
  });

  for (const input of INPUTS) {
    test(input.name, () => {
      const tree = parser.parse(input.text);
      const errors = officialSyntaxErrors(input.luau);
      const luau = errors.map((error) => `fixture line ${error.location.begin.line}:${error.location.begin.column} ${error.message}`);

      const fn = snippetFunction(input, tree);
      expect(fn, typeof fn === "string" ? fn : "").not.toBeTypeOf("string");
      if (typeof fn === "string") return;

      const incomplete = incompleteNodes(input, fn);
      expectGate(input, "incomplete", incomplete.length > 0, `text the grammar does not read, at\n  ${incomplete.join("\n  ")}`);

      const extent = luauExtent(input, errors);
      expectGate(
        input,
        "extent",
        fn.to !== extent.end,
        `the function ends at ${where(input, fn.to)}; Luau ends it ${extent.says}${luau.length ? `\nLuau's parse errors:\n  ${luau.join("\n  ")}` : ""}`,
      );

      const compile = new LuauUnitCompile(input.text);
      if (input.source !== "conformance") {
        const sparkdown = compile.cold.map((error) => error.text);
        const report = [
          `Sparkdown's syntax errors: ${sparkdown.length ? `\n  ${sparkdown.join("\n  ")}` : "none"}`,
          `Luau's parse errors: ${luau.length ? `\n  ${luau.join("\n  ")}` : "none"}`,
        ].join("\n");
        expectGate(input, "syntax", sparkdown.length > 0 !== luau.length > 0, report);
      }
      if (errors.length > 0) return;

      const luauFunctionEnd = input.luau.lastIndexOf("end");
      const statements = statementExtentProblems(tree, input.text, {
        luau: input.luau,
        root: parseOfficialSyntax(input.luau).root,
        from: input.functionStart,
        to: input.functionEnd,
        documentOffset: (at) => {
          if (at < input.luauSnippetStart - 1) return input.functionStart + at;
          if (at >= luauFunctionEnd) return input.functionEnd - "end".length + (at - luauFunctionEnd);
          return input.snippetStart + (at - input.luauSnippetStart);
        },
      });
      expectGate(input, "statements", statements.length > 0, statements.join("\n"));
      const drift = compile.retyped([characterToRetype(input.text, input.functionStart, input.functionEnd)]);
      expectGate(input, "incremental", drift !== undefined, drift ?? "");
    }, 120_000);
  }

  for (const input of LUAU_FILES) {
    test(input.name, () => {
      const { root, diagnostics } = parseOfficialSyntax(input.text);
      const compile = new LuauUnitCompile(input.text, undefined, true);
      const sparkdown = compile.cold.map((error) => error.text);
      expectGate(input, "syntax", sparkdown.length > 0 !== diagnostics.length > 0, `Sparkdown's syntax errors: ${sparkdown.join("\n  ") || "none"}\nLuau's: ${diagnostics.map((error) => error.message).join("\n  ") || "none"}`);
      if (diagnostics.length > 0) return;
      const statements = statementExtentProblems(compile.tree, input.text, { luau: input.text, root, from: 0, to: input.text.length, documentOffset: (at) => at });
      expectGate(input, "statements", statements.length > 0, statements.join("\n"));
      const drift = compile.retyped([characterToRetype(input.text, 0, input.text.length)]);
      expectGate(input, "incremental", drift !== undefined, drift ?? "");
    }, 120_000);
  }

  for (const fixture of FIXTURES) {
    test(fixtureName(fixture), () => {
      const compile = new LuauUnitCompile(fixture.text, NOT_SYNTAX_IN_STORY);
      const readsInStory = (unit: FixtureUnit, offset: number) => unit.isSparkdown(/\s/.test(fixture.text[offset] ?? " ") ? offset - 1 : offset);
      for (const unit of fixture.units) {
        const { root, diagnostics } = parseOfficialSyntax(unit.luau);
        const sparkdown = compile.cold.filter((error) => error.offset >= unit.from && error.offset <= unit.to && !readsInStory(unit, error.offset)).map((error) => error.text);
        const report = [
          `Luau reads the unit as\n${unit.luau}`,
          `Sparkdown's syntax errors: ${sparkdown.length ? `\n  ${sparkdown.join("\n  ")}` : "none"}`,
          `Luau's parse errors: ${diagnostics.length ? `\n  ${diagnostics.map((error) => error.message).join("\n  ")}` : "none"}`,
          ...(diagnostics.length ? ["If the unit is valid Sparkdown that Luau has no form for, list its form in UNREPRESENTED_FORMS or the unit in UNREPRESENTED_UNITS, with the reason."] : []),
        ].join("\n");
        if (diagnostics.length === 0 && unrepresentedUnits.has(unit.name)) {
          reportStalePin({ ticket: "#1576", subject: unit.name, list: "UNREPRESENTED_UNITS" }, ["a form Luau cannot read"]);
        }
        if (diagnostics.length > 0 && isUnrepresented(unit)) {
          expect(sparkdown, report).toEqual([]);
          continue;
        }
        expectGate(unit, "syntax", sparkdown.length > 0 !== diagnostics.length > 0, report);
        if (diagnostics.length > 0) continue;
        const statements = statementExtentProblems(compile.tree, fixture.text, {
          luau: unit.luau,
          root,
          from: unit.from,
          to: unit.to,
          documentOffset: (at) => Math.max(unit.from, unit.from + at - unit.luauPrefix),
          isBlanked: unit.isBlanked,
        });
        expectGate(unit, "statements", statements.length > 0, statements.join("\n"));
      }
      const drift = compile.retyped(fixture.units.map((unit) => characterToRetype(fixture.text, unit.from, unit.to)));
      expectGate({ name: fixtureName(fixture) }, "incremental", drift !== undefined, drift ?? "");
    }, 120_000);
  }
});
