import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { PROJECT_DECIDED_CODES } from "../../src/compiler/diagnostics/loweringDiagnostics";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import {
  GROUP_VALIDATORS,
  PASS_SUPPRESSES,
  STATEMENT_VALIDATORS,
} from "../../src/compiler/validators/registry";
import { describeRoot } from "../program/describeRoot";
import { divergedFields, fieldSig } from "./programSignature";

const MAIN = "inmemory:///main.sd";
const DEFS = "inmemory:///defs.sd";

function quiet<T>(fn: () => T): T {
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = realWarn;
    console.error = realError;
  }
}

function posAt(text: string, offset: number) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

function changeOf(text: string, find: string, replace: string) {
  const offset = text.indexOf(find);
  expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
  return {
    contentChanges: [
      {
        range: { start: posAt(text, offset), end: posAt(text, offset + find.length) },
        text: replace,
      },
    ],
    after: text.slice(0, offset) + replace + text.slice(offset + find.length),
  };
}

function filesOf(texts: Record<string, string>) {
  return Object.entries(texts).map(([uri, text]) => ({
    uri,
    type: "script" as const,
    name: uri.slice(uri.lastIndexOf("/") + 1, uri.lastIndexOf(".")),
    ext: "sd",
    text,
    version: 1,
    languageId: "sparkdown",
  }));
}

function diagnosticsOf(program: SparkProgram) {
  return Object.fromEntries(
    Object.entries(program.diagnostics ?? {})
      .filter(([, list]) => list.length > 0)
      .map(([uri, list]): [string, unknown[]] => [
        uri,
        list
          .map((d) => ({
            range: d.range,
            severity: d.severity,
            code: d.code,
            message: typeof d.message === "string" ? d.message : d.message.value,
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

function coldCompile(texts: Record<string, string>): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: filesOf(texts) } as never);
  return quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
}

const INITIAL_DEFS = [
  "define character.hero {",
  '  name = "Hero"',
  '  color = "#3366cc"',
  "}",
  "",
  "define style.banner {",
  '  color = "#ffffff"',
  "}",
  "",
  "define layer.lamp {",
  "  lit = true",
  "}",
  "",
].join("\n");

const INITIAL_MAIN = [
  "store score = 0",
  "",
  "function bonus(x: number): number",
  "  return x * 2 + 1",
  "end",
  "",
  "scene opening",
  "  hero: Welcome to the hall.",
  "  & score = bonus(score)",
  "  Score is {score}.",
  "  -> ending",
  "end",
  "",
  "scene ending",
  "  hero: Farewell.",
  "  done",
  "end",
  "",
].join("\n");

describe("SparkdownCompiler stage isolation and transactional preview (#3395)", () => {
  it("holds no _previewing or _previewUndo field on SparkdownCompiler", () => {
    const compiler = new SparkdownCompiler();
    expect(Object.prototype.hasOwnProperty.call(compiler, "_previewing")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(compiler, "_previewUndo")).toBe(false);
    expect("_previewing" in compiler).toBe(false);
    expect("_previewUndo" in compiler).toBe(false);
  });

  it("interleaves previewCompile edits (definition, function, define and failing edits) with canonical compiles matching cold compiles", () => {
    const texts: Record<string, string> = { [MAIN]: INITIAL_MAIN, [DEFS]: INITIAL_DEFS };
    const versions: Record<string, number> = { [MAIN]: 1, [DEFS]: 1 };
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: filesOf(texts) } as never);

    const compileAndCheck = (label: string) => {
      const warm = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
      const cold = coldCompile(texts);
      expect(warm.chunks ? describeRoot(warm.chunks) : undefined, `${label}: chunks`).toEqual(
        cold.chunks ? describeRoot(cold.chunks) : undefined,
      );
      expect(diagnosticsOf(warm), `${label}: diagnostics`).toEqual(diagnosticsOf(cold));
      return warm;
    };

    const edit = (uri: string, find: string, replace: string) => {
      const { contentChanges, after } = changeOf(texts[uri]!, find, replace);
      versions[uri] = (versions[uri] ?? 1) + 1;
      compiler.updateDocument({
        textDocument: { uri, version: versions[uri]! },
        contentChanges,
      });
      texts[uri] = after;
    };

    const preview = (uri: string, find: string, replace: string) => {
      const { contentChanges } = changeOf(texts[uri]!, find, replace);
      const beforeRunner = compiler.validationRunner.snapshot();
      const beforeRoot = compiler.chunkStore?.current;
      const result = quiet(() =>
        compiler.previewCompile({
          root: { uri: MAIN },
          textDocument: { uri, version: versions[uri]! },
          contentChanges,
          startFrom: { file: MAIN, line: 0 },
        } as never),
      );
      expect(result.outdated).toBeUndefined();
      expect(compiler.chunkStore?.current).toBe(beforeRoot);
      const afterRunner = compiler.validationRunner.snapshot();
      expect([...afterRunner.keys()]).toEqual([...beforeRunner.keys()]);
      for (const [key, leaves] of beforeRunner) {
        const afterLeaves = afterRunner.get(key);
        expect(afterLeaves?.length, `runner snapshot key ${key}`).toBe(leaves.length);
        for (let i = 0; i < leaves.length; i++) {
          expect(Object.is(afterLeaves?.[i], leaves[i]), `runner leaf ${key}[${i}]`).toBe(true);
        }
      }
      return result;
    };

    compileAndCheck("initial");

    preview(DEFS, 'name = "Hero"', 'name = "Provisional"');
    preview(DEFS, 'color = "#ffffff"', 'color = "#00ff00"');
    preview(MAIN, "return x * 2 + 1", "return x * 5 + 9");
    preview(
      MAIN,
      "function bonus(x: number): number",
      'define layer.glow as lamp {\n  hue = "red"\n}\n\nfunction bonus(x: number): number',
    );
    preview(MAIN, "-> ending", "-> missing_scene");
    preview(MAIN, "& score = bonus(score)", "& score = ");

    compileAndCheck("after previews with no real edit");

    edit(DEFS, 'name = "Hero"', 'name = "Vanguard"');
    preview(MAIN, "return x * 2 + 1", 'return "wrong_type"');
    compileAndCheck("after definition edit + type-error preview");

    edit(MAIN, "return x * 2 + 1", "return x * 3 + 2");
    preview(
      DEFS,
      "define layer.lamp {\n  lit = true\n}",
      "define layer.lamp {\n  lit = false\n}\ndefine layer.extra as lamp {\n  hue = \"blue\"\n}",
    );
    compileAndCheck("after function edit + define-inheritance preview");

    edit(
      MAIN,
      "function bonus(x: number): number",
      'define layer.glow as lamp {\n  hue = "amber"\n}\n\nfunction bonus(x: number): number',
    );
    preview(MAIN, 'define layer.glow as lamp {\n  hue = "amber"\n}\n\n', "");
    compileAndCheck("after define edit + define-removal preview");

    edit(MAIN, "hero: Welcome to the hall.", "hero: Welcome back to the hall.");
    preview(DEFS, 'define character.hero {\n  name = "Vanguard"', 'define character.hero {\n  name = "Ghost"');
    compileAndCheck("after dialogue edit + character preview");
  });

  it("does not overwrite canonical compile cache when previewCompile runs", () => {
    const texts = { [MAIN]: INITIAL_MAIN, [DEFS]: INITIAL_DEFS };
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: filesOf(texts) } as never);
    const first = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;

    const { contentChanges } = changeOf(INITIAL_MAIN, "Welcome to the hall.", "Previewed hall.");
    quiet(() =>
      compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges,
      } as never),
    );

    const second = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
    expect(second === first).toBe(true);
  });

  it("does not mutate canonical program.sparkle spans during a line-shifting previewCompile", () => {
    const script = [
      "store score = 1",
      "",
      "scene opening",
      "  Hello.",
      "end",
      "",
      "layout hud {",
      "  content #kind=dialogue #variant=v1 {",
      '    text "{score}"',
      "  }",
      "}",
      "",
    ].join("\n");
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: filesOf({ [MAIN]: script }) } as never);
    const first = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
    const findBindingSpan = (node: any): any => {
      if (!node || typeof node !== "object") return undefined;
      if (typeof node.exprId === "string" && node.exprId && node.span) {
        return { ...node.span };
      }
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findBindingSpan(item);
          if (found) return found;
        }
        return undefined;
      }
      for (const value of Object.values(node)) {
        const found = findBindingSpan(value);
        if (found) return found;
      }
      return undefined;
    };
    const spanBefore = findBindingSpan(first.sparkle?.layouts?.["hud"]);
    expect(spanBefore).toBeDefined();

    const { contentChanges } = changeOf(
      script,
      "  Hello.",
      "  Hello.\n  Inserted preview line 1.\n  Inserted preview line 2.",
    );
    const preview = quiet(() =>
      compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges,
      } as never),
    );
    const spanPreview = findBindingSpan(preview.program?.sparkle?.layouts?.["hud"]);
    expect(spanPreview.line).toBe(spanBefore.line + 2);

    let emitted: SparkProgram | undefined;
    compiler.addEventListener("compiler/didCompile", (event) => {
      emitted = event.program;
    });
    compiler.selectDocument({ textDocument: { uri: MAIN } } as never);
    const second = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;

    expect(second === first).toBe(true);
    expect(emitted === first).toBe(true);
    expect(findBindingSpan(first.sparkle?.layouts?.["hud"])).toEqual(spanBefore);
    expect(findBindingSpan(second.sparkle?.layouts?.["hud"])).toEqual(spanBefore);
  });

  it("rolls back chunk debugMetadata and stamp offsets after a line-shifting previewCompile", () => {
    const script = [
      "scene one",
      "  First line.",
      "  -> two",
      "end",
      "",
      "scene two",
      "  Second line.",
      "  Another line in two.",
      "  -> three",
      "end",
      "",
      "scene three",
      "  Third line.",
      "  Final line in three.",
      "end",
      "",
    ].join("\n");

    const countRestampsAfterSameLineEdit = (withLineShiftPreview: boolean) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({ files: filesOf({ [MAIN]: script }) } as never);
      quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));

      if (withLineShiftPreview) {
        const shift = changeOf(
          script,
          "  First line.",
          "  First line.\n  Preview line 1.\n  Preview line 2.",
        );
        quiet(() =>
          compiler.previewCompile({
            root: { uri: MAIN },
            textDocument: { uri: MAIN, version: 1 },
            contentChanges: shift.contentChanges,
          } as never),
        );
      }

      const story = (compiler as unknown as { _story: { offsetDebugMetadata: (...args: unknown[]) => void } })._story;
      const original = story.offsetDebugMetadata.bind(story);
      let restampCalls = 0;
      story.offsetDebugMetadata = (...args: unknown[]) => {
        restampCalls += 1;
        original(...args);
      };

      const edit = changeOf(script, "First line.", "First word.");
      compiler.updateDocument({
        textDocument: { uri: MAIN, version: 2 },
        contentChanges: edit.contentChanges,
      } as never);
      const program = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
      const cold = coldCompile({ [MAIN]: edit.after });
      expect(divergedFields(fieldSig(program), fieldSig(cold))).toEqual([]);
      return restampCalls;
    };

    const withoutPreview = countRestampsAfterSameLineEdit(false);
    const afterLineShiftPreview = countRestampsAfterSameLineEdit(true);
    expect(afterLineShiftPreview).toBe(withoutPreview);
  });

  it("keeps PROJECT_DECIDED_CODES equal to the union of validator and pass suppressions", () => {
    const derived = new Set<string>([
      ...STATEMENT_VALIDATORS.flatMap((v) => v.suppresses ?? []),
      ...GROUP_VALIDATORS.flatMap((v) => v.suppresses ?? []),
      ...Object.values(PASS_SUPPRESSES).flat(),
    ]);
    expect([...PROJECT_DECIDED_CODES].sort()).toEqual([...derived].sort());
  });
});
