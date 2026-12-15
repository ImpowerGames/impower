import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { readConfigDefineBody } from "../../src/compiler/lower/lowerers/lowerConfigDefine";

vi.mock("../../src/compiler/lower/lowerers/lowerConfigDefine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/compiler/lower/lowerers/lowerConfigDefine")>();
  return { ...actual, readConfigDefineBody: vi.fn(actual.readConfigDefineBody) };
});

const MAIN = "file:///proj/main.sd";

const SCRIPT = [
  "define style.card {",
  '  image = "hero"',
  '  background_color = "red"',
  "  (@hover) {",
  '    image = "hero_smile"',
  "  }",
  "}",
  "",
  "define character.mia {",
  '  name = "Mia"',
  "}",
  "",
  "define animation.pulse {",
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
  test("the annotators, the style image check and the morph passes share one reading of each body", () => {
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
      style: perDefine.get(SCRIPT.indexOf("define style.card")),
      morph: perDefine.get(SCRIPT.indexOf("define morph.blink")),
    }).toEqual({ style: 1, morph: 1 });
    expect(starts.map((start) => perDefine.get(start) ?? 0).filter((count) => count > 1)).toEqual([]);
  });
});
