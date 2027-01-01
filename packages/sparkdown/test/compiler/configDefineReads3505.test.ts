import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { readConfigDefineBody } from "../../src/compiler/lower/define/configDefineBody";

vi.mock("../../src/compiler/lower/define/configDefineBody", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/lower/define/configDefineBody")>();
  return { ...actual, readConfigDefineBody: vi.fn(actual.readConfigDefineBody) };
});

const MAIN = "file:///proj/main.sd";

const SCRIPT = [
  "define style.span {",
  '  image = "hero"',
  '  background_color = "red"',
  "  (@hover) {",
  '    image = "hero_smile"',
  "  }",
  "}",
  "",
  "define style.box {",
  '  background_color = "blue"',
  "}",
  "",
  "define character.mia {",
  '  name = "Mia"',
  "}",
  "",
  "define animation.throb {",
  "  keyframes {",
  "    (from) {",
  "      opacity = 0",
  "    }",
  "    (to) {",
  "      opacity = 1",
  "    }",
  "  }",
  "}",
  "",
  "define morph.blink {",
  '  blend = "cut"',
  "  keyframes {",
  "    (from) {",
  "      eyes {",
  '        state = "open"',
  "      }",
  "    }",
  "    (to) {",
  "      eyes {",
  '        state = "closed"',
  "      }",
  "    }",
  "  }",
  "}",
  "",
  "scene start",
  "  MIA: Hello.",
  "end",
  "",
].join("\n");

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

describe("one compile reads each config define's body once (#3505)", () => {
  test("the lowering, the annotators, the style image check and the morph passes share one reading of each body, a style without a picture included", () => {
    const reads = vi.mocked(readConfigDefineBody);
    reads.mockClear();
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: false,
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: SCRIPT, version: 1, languageId: "sparkdown" }],
    } as never);
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    const perDefine = new Map<number, number>();
    for (const [define] of reads.mock.calls) perDefine.set(define.from, (perDefine.get(define.from) ?? 0) + 1);
    const starts = [...SCRIPT.matchAll(/^define /gm)].map((match) => match.index!);
    expect({
      style: perDefine.get(SCRIPT.indexOf("define style.span")),
      plain: perDefine.get(SCRIPT.indexOf("define style.box")),
      morph: perDefine.get(SCRIPT.indexOf("define morph.blink")),
    }).toEqual({ style: 1, plain: 1, morph: 1 });
    expect(starts.map((start) => perDefine.get(start) ?? 0).filter((count) => count > 1)).toEqual([]);
  });

  test("an edit that moves the style defines after it reads only the edited define's body again", () => {
    const styles = Array.from({ length: 10 }, (_, i) =>
      [`define style.card_${i} {`, `  image = "hero_${i}"`, '  background_color = "red"', "}", ""].join("\n"),
    ).join("\n");
    const layouts = Array.from({ length: 10 }, (_, i) => `layout card_${i} {\n  image\n}\n`).join("\n");
    const text = `${styles}\nscene start\n  Hello.\nend\n\n${layouts}`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: false,
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    const reads = vi.mocked(readConfigDefineBody);
    reads.mockClear();
    const at = text.indexOf('"red"') + 3;
    const line = text.slice(0, at).split("\n").length - 1;
    const character = at - text.lastIndexOf("\n", at - 1) - 1;
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line, character }, end: { line, character } }, text: "dd" }],
    } as never);
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    expect(new Set(reads.mock.calls.map(([define]) => define.from)).size).toBe(1);
  });
});
