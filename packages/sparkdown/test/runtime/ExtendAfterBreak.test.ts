import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import {
  continueShowedSomething,
  shownRuns,
  makeRuntimeStoryFromSource, type RecordingContext,
} from "./runtimeRecordingHarness";
import { testCompiler, testStory } from "../engineUnderTest";
import { programContent, rootOf } from "../programListing";
import { writtenRuns, type DisplayRun } from "../../src/display/displayRuns";


const URI = "inmemory:///main.sd";

const NOT_JOINED =
  "This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.";

interface Table {
  target?: string;
  character?: string;
  text?: string;
  pause?: boolean;
  extend?: boolean;
  continues?: boolean;
  glue?: boolean;
}

const inStart = (body: string, declarations = "") => {
  const lines = body
    .trimEnd()
    .split("\n")
    .map((line) => (line ? `  ${line}` : line));
  return `${declarations}scene start\n${lines.join("\n")}\nend\n`;
};

function run(
  context: RecordingContext, body: string,
  declarations = "",
): { steps: Table[][]; warnings: string[] } {
  const ctx = makeRuntimeStoryFromSource(inStart(body, declarations), context);
  expect(ctx.errorMessages).toEqual([]);
  const warnings: string[] = [];
  ctx.story.onError = (message) => {
    warnings.push(message.replace(/^RUNTIME WARNING: .*?: /, ""));
  };
  const steps: Table[][] = [];
  let guard = 0;
  while (ctx.story.canContinue && guard++ < 50) {
    ctx.story.Continue();
    if (!continueShowedSomething(ctx.story)) continue;
    steps.push(
      ctx.story.currentDisplayInstructions.map((table) => {
        const read = (key: string) =>
          (table.value?.get(key) as { value?: unknown } | undefined)?.value;
        const out: Table = {};
        const target = read("target");
        if (typeof target === "string") out.target = target;
        const cue = read("cue") as { name?: DisplayRun[]; parenthetical?: DisplayRun[] } | null | undefined;
        if (cue && typeof cue === "object") {
          out.character = [writtenRuns(cue.name ?? []), writtenRuns(cue.parenthetical ?? [])].filter(Boolean).join(" ");
        }
        const text = read("text");
        if (Array.isArray(text)) out.text = shownRuns(text as DisplayRun[]);
        for (const key of [
          "pause",
          "extend",
          "continues",
          "glue",
        ] as const) {
          if (read(key) === true) out[key] = true;
        }
        return out;
      }),
    );
  }
  return { steps, warnings };
}

const text = (step: Table[]) =>
  step.map((table) => table.text ?? "").join("");

describe("a `..` on each side of a break carries on in the box after the click", () => {
  test.for<[string, string, string, string, string?]>([
    ["in one line", `A .. > .. B\nAfter.\n`, "A ", "B"],
    ["touching the words", `A.. >..B\nAfter.\n`, "A", "B"],
    ["across two lines", `A .. >\n.. B\nAfter.\n`, "A ", "B"],
    ["in one line of a block", `:\n  A .. > .. B\nAfter.\n`, "A ", "B"],
    ["across two lines of a block", `:\n  A .. >\n  .. B\nAfter.\n`, "A ", "B"],
    [
      "in a dialogue line",
      `THEO: I think .. > .. I love you.\nAfter.\n`,
      "I think ",
      "I love you.",
    ],
    [
      "in a dialogue block",
      `THEO:\n  I think .. >\n  .. I love you.\nAfter.\n`,
      "I think ",
      "I love you.",
    ],
    [
      "a continuation inside an `if` branch",
      `A .. >\nif true then\n  .. B\nend\nAfter.\n`,
      "A ",
      "B",
    ],
    [
      "a continuation at the top of another scene",
      `A .. >\n-> s\n`,
      "A ",
      "B",
      `scene s\n  .. B\n  After.\nend\n\n`,
    ],
    [
      "an interpolation line",
      `{n} .. >\n.. B\nAfter.\n`,
      "3 ",
      "B",
      `store n = 3\n`,
    ],
  ])("%s", ([_label, source, first, second, declarations], context) => {
    const { steps, warnings } = run(context, source, declarations);
    expect(warnings).toEqual([]);
    expect(steps).toHaveLength(3);
    const [before, after, last] = steps as [Table[], Table[], Table[]];
    expect(text(before)).toBe(first);
    expect(before.at(-1)).toMatchObject({ pause: true, extend: true });
    expect(text(after)).toBe(second);
    expect(after[0]).toMatchObject({ continues: true });
    expect(after.some((table) => table.extend)).toBe(false);
    expect(text(last)).toBe("After.");
    expect(last[0]?.continues).toBeUndefined();
  });

  test("a chain of three takes three steps, each offering the next the box", (context) => {
    const { steps } = run(context, `One .. > .. two .. > .. three.\nAfter.\n`);
    expect(steps.map(text)).toEqual(["One ", "two ", "three.", "After."]);
    expect(steps.map((step) => Boolean(step.at(-1)?.extend))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(steps.map((step) => Boolean(step[0]?.continues))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  test("a continuation keeps its own cue", (context) => {
    const { steps } = run(context, `???: Hello... .. >\nALICE: .. It's me.\n`);
    expect(steps[1]).toEqual([
      {
        target: "dialogue",
        character: "ALICE",
        text: "It's me.",
        continues: true,
      },
    ]);
  });

  test("a cue's parenthetical rides the table's cue", (context) => {
    const { steps } = run(context, `HERO: A .. >\nHERO (loudly): .. B\n`);
    expect(steps[1]![0]).toMatchObject({ character: "HERO (loudly)" });
    const block = run(context, `HERO (softly):\n  A\n`);
    expect(block.steps[0]![0]).toMatchObject({ character: "HERO (softly)" });
  });

  test("logic, blank lines and comments between the two parts run at the click", (context) => {
    const ctx = makeRuntimeStoryFromSource(
      inStart(`A .. >\n\n// note\n& mood = "happy"\n.. B\n`, `store mood = "calm"\n`), context,
    );
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.Continue()).toBe("A\n");
    expect(ctx.story.variablesState.$("mood")).toBe("calm");
    expect(ctx.story.Continue()).toBe("B\n");
    expect(ctx.story.variablesState.$("mood")).toBe("happy");
  });

  test("a picture shown with the continuation goes on its line", (context) => {
    const { steps, warnings } = run(context, `A .. >\n.. [[b]] B\n`);
    expect(warnings).toEqual([]);
    expect(steps.map(text)).toEqual(["A ", "[[b]] B"]);
    expect(steps[1]![0]).toMatchObject({ continues: true });
  });
});

describe("a mark on one side of a break joins nothing", () => {
  test("a `..` before the break alone: the next part is a new box, unwarned", (context) => {
    for (const source of [`A .. > B\n`, `A .. >\nB\n`]) {
      const { steps, warnings } = run(context, source);
      expect(warnings).toEqual([]);
      expect(steps.map(text)).toEqual(["A ", "B"]);
      expect(steps[0]!.at(-1)).toMatchObject({ pause: true, extend: true });
      expect(steps[1]![0]?.continues).toBeUndefined();
    }
  });

  test("a `..` after the break alone: the next part is a new box, warned", (context) => {
    for (const source of [`A > .. B\n`, `A >..B\n`, `A >\n.. B\n`]) {
      const { steps, warnings } = run(context, source);
      expect(warnings, source).toEqual([NOT_JOINED]);
      expect(steps.map(text)).toEqual(["A", "B"]);
      expect(steps[0]!.some((table) => table.extend)).toBe(false);
      expect(steps[1]![0]?.continues).toBeUndefined();
    }
  });

  test("a `..` that ends the line after a break marks nothing", (context) => {
    const { steps, warnings } = run(context, `A > ..\n.. B\n`);
    expect(warnings).toEqual([NOT_JOINED]);
    expect(steps.map(text)).toEqual(["A", "B"]);
    expect(steps.flat().some((table) => table.extend || table.glue)).toBe(false);
  });

  test("a line shown between the two parts takes the offer away", (context) => {
    for (const between of [`Other.`, `[[b]]`]) {
      const { steps, warnings } = run(context, `A .. >\n${between}\n.. B\n`);
      expect(warnings, between).toEqual([NOT_JOINED]);
      expect(steps.map(text)).toEqual(["A ", between, "B"]);
      expect(steps[2]![0]?.continues).toBeUndefined();
    }
  });

  test("a branch taken that shows nothing leaves the next line's mark to decide", (context) => {
    const untaken = run(context, `A .. >\nif false then\n  B\nend\n.. C\n`);
    expect(untaken.warnings).toEqual([]);
    expect(untaken.steps.map(text)).toEqual(["A ", "C"]);
    expect(untaken.steps[1]![0]).toMatchObject({ continues: true });
    const plain = run(context, `A .. >\nif false then\n  .. B\nend\nC\n`);
    expect(plain.warnings).toEqual([]);
    expect(plain.steps.map(text)).toEqual(["A ", "C"]);
    expect(plain.steps[1]![0]?.continues).toBeUndefined();
  });

  test("a plain `>` still ends its beat without offering the box", (context) => {
    const { steps } = run(context, `A >\nB\n`);
    expect(steps.map(text)).toEqual(["A", "B"]);
    expect(steps.flat().some((table) => table.extend)).toBe(false);
  });
});

describe("an edit inside the block before a line", () => {
  test("compiles as a cold compile of the same text does", () => {
    const pad = Array.from({ length: 20 }, (_, i) => `  Filler ${i}.`).join("\n");
    const base = `scene start\n${pad}\n  A .. >\n  if false then\n    B\n  end\n  .. C\n${pad}\nend\n`;
    const find = "    B\n";
    const replace = "    .. B .. >\n";
    const offset = base.indexOf(find);
    const after = base.slice(0, offset) + replace + base.slice(offset + find.length);
    const position = (text: string, at: number) => {
      const lines = text.slice(0, at).split("\n");
      return { line: lines.length - 1, character: lines.at(-1)!.length };
    };
    const configure = (compiler: SparkdownCompiler, text: string) =>
      compiler.configure({
        files: [
          {
            uri: URI,
            type: "script",
            name: "main",
            ext: "sd",
            text,
            version: 1,
            languageId: "sparkdown",
          },
        ],
      });
    const incremental = new SparkdownCompiler();
    configure(incremental, base);
    incremental.compile({ textDocument: { uri: URI } });
    incremental.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: position(base, offset),
            end: position(base, offset + find.length),
          },
          text: replace,
        },
      ],
    });
    const cold = new SparkdownCompiler();
    configure(cold, after);
    const compiled = (compiler: SparkdownCompiler) =>
      programContent(compiler.compile({ textDocument: { uri: URI } }).program.chunks);
    expect(compiled(incremental)).toEqual(compiled(cold));
  });
});

describe("the preview's lines", () => {
  test("each part's lines belong to its own step", () => {
    const source = inStart(`CHARACTER:\n  [[a]]\n  First .. >\n  .. [[b]]\n  second.\n`);
    const compiler = testCompiler();
    compiler.configure({
      files: [
        {
          uri: URI,
          type: "script",
          name: "main",
          ext: "sd",
          text: source,
          version: 1,
          languageId: "sparkdown",
        },
      ],
    });
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    const story = testStory(program.chunks);
    const root = rootOf(program.chunks);
    const lines: number[][] = [];
    let ran = new Set<number>();
    story.onExecute = (address: unknown) => {
      if (typeof address !== "number") return;
      const location = root.locationOf(address);
      if (location) {
        for (let line = location.startLine; line <= location.endLine; line++) {
          ran.add(line);
        }
      }
    };
    while (story.canContinue) {
      story.Continue();
      if (!continueShowedSomething(story)) continue;
      lines.push([...ran].sort((a, b) => a - b));
      ran = new Set();
    }
    expect(lines).toHaveLength(2);
    const [first, second] = lines as [number[], number[]];
    expect(first).toEqual([2, 3]);
    expect(second).toEqual(expect.arrayContaining([4, 5]));
  });
});
