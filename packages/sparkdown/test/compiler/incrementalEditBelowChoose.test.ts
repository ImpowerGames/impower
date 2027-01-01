import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { programContent, programListing } from "../programListing";
import { reportText } from "../reportText";

const URI = "inmemory:///main.sd";

const BLOCKS: Record<string, string[]> = {
  "no block": [],
  "an if block": [
    "  if key then",
    "    The door is unlocked.",
    "  else",
    "    The door is locked.",
    "  end",
  ],
  "a choose block": [
    "  choose",
    "  + [Press on]",
    "    You press on.",
    "  + [Hold back]",
    "    You hold back.",
    "  then",
    "    The way opens.",
    "  end",
  ],
  "a choose block inside an if block": [
    "  if key then",
    "    choose",
    "      * [Unlock it]",
    "        The lock gives.",
    "      * [Leave it]",
    "        You step back.",
    "    end",
    "    The key is warm.",
    "  end",
  ],
  "a choose block in another block's preamble": [
    "  choose",
    "    if key then",
    "      choose",
    "        * [Inner choice]",
    "      end",
    "    end",
    "    * [Outer choice]",
    "      You choose the outer way.",
    "  end",
  ],
};

const LOOPS: Record<string, { lines: string[]; inside: [string, string] }> = {
  "a while loop": {
    lines: ["  while trust < 2 do", "    trust = trust + 1", "  end"],
    inside: ["trust = trust + 1", "trust = trust + 2"],
  },
  "a numeric for loop": {
    lines: ["  for i = 1, 3 do", "    trust = trust + i", "  end"],
    inside: ["trust = trust + i", "trust = trust + i * 2"],
  },
  "a repeat loop": {
    lines: ["  repeat", "    trust = trust + 1", "  until trust >= 3"],
    inside: ["trust = trust + 1", "trust = trust + 2"],
  },
  "a do block": {
    lines: ["  do", "    trust = trust + 5", "  end"],
    inside: ["trust = trust + 5", "trust = trust + 6"],
  },
  "a loop nested in a loop": {
    lines: [
      "  while trust < 2 do",
      "    trust = trust + 1",
      "    for i = 1, 3 do",
      "      key = not key",
      "    end",
      "  end",
    ],
    inside: ["key = not key", "key = true"],
  },
  "a loop whose body holds a display line": {
    lines: [
      "  while trust < 3 do",
      "    trust = trust + 1",
      "    Step {trust}.",
      "  end",
    ],
    inside: ["Step {trust}.", "Step {trust}, again."],
  },
  "a loop standing in a choose block": {
    lines: [
      "  choose",
      "    + [Boat]",
      "      You sail.",
      "    while key do",
      "      + [Horse]",
      "        You ride.",
      "    end",
      "  end",
    ],
    inside: ["You sail.", "You sail.\n      You land."],
  },
  "a loop above another loop in a choose block": {
    lines: [
      "  choose",
      "    while key do",
      "      + [Horse]",
      "        You ride.",
      "    end",
      "    while not key do",
      "      + [Boat]",
      "        You sail.",
      "    end",
      "  end",
    ],
    inside: ["You ride.", "You ride.\n        You land."],
  },
  "a do block above another do block in a choose block": {
    lines: [
      "  choose",
      "    do",
      "      + [Horse]",
      "        You ride.",
      "    end",
      "    do",
      "      + [Boat]",
      "        You sail.",
      "    end",
      "  end",
    ],
    inside: ["You ride.", "You ride.\n        You land."],
  },
};

for (const [name, loop] of Object.entries(LOOPS)) BLOCKS[name] = loop.lines;

function screenplay(block: string[]): string {
  const L: string[] = [];
  L.push("store trust = 0");
  L.push("store key = false");
  L.push("");
  L.push("scene start");
  L.push("  -> act_one");
  L.push("end");
  L.push("");
  L.push("scene act_one");
  for (let i = 0; i < 4; i++) L.push(`  Beat ${i} before.`);
  L.push(...block);
  for (let i = 0; i < 4; i++) L.push(`  Beat ${i} after.`);
  L.push("end");
  return L.join("\n");
}

const pick = (p: any) => ({
  chunks: programContent(p.chunks),
  functionLocations: p.functionLocations,
  sceneLocations: p.sceneLocations,
  diagnostics: p.diagnostics,
});

function stable(value: unknown): string {
  const walk = (v: any): any => {
    if (v && typeof v === "object") {
      if (Array.isArray(v)) return v.map(walk);
      const out: Record<string, any> = {};
      for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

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

function compilerFor(text: string, version = 1) {
  const c = new SparkdownCompiler();
  c.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" },
    ],
  } as never);
  return c;
}

const compileOf = (c: SparkdownCompiler) =>
  quiet(() => c.compile({ textDocument: { uri: URI } })).program;

const errorsOf = (p: any): string[] =>
  Object.values(p.diagnostics ?? {}).flatMap((list) =>
    (list as any[])
      .filter((d) => d.severity === 1)
      .map((d) => reportText(d)),
  );

const posAt =(text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

function change(text: string, find: string, replace: string) {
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

describe("an incremental compile of an edit in a scene", () => {
  for (const [blockName, block] of Object.entries(BLOCKS)) {
    for (const side of ["before", "after"]) {
      it(`is the cold compile of the edited text (${side} ${blockName})`, () => {
        const base = screenplay(block);
        const c = compilerFor(base);
        compileOf(c);
        const { contentChanges, after } = change(
          base,
          `Beat 1 ${side}.`,
          `Beat 1 ${side}, changed.`,
        );

        c.updateDocument({
          textDocument: { uri: URI, version: 2 },
          contentChanges,
        } as never);
        const incremental = compileOf(c);

        expect(c.documents.get(URI)!.getText()).toBe(after);
        expect(programListing(incremental.chunks)).toContain(
          `Str ${JSON.stringify(`Beat 1 ${side}, changed.`)} runs`,
        );
        expect(stable(pick(incremental))).toBe(
          stable(pick(compileOf(compilerFor(after)))),
        );
      });
    }
  }

  for (const [loopName, loop] of Object.entries(LOOPS)) {
    it(`is the cold compile of the edited text (inside ${loopName})`, () => {
      const base = screenplay(loop.lines);
      const c = compilerFor(base);
      expect(errorsOf(compileOf(c))).toEqual([]);
      const { contentChanges, after } = change(base, ...loop.inside);

      c.updateDocument({
        textDocument: { uri: URI, version: 2 },
        contentChanges,
      } as never);

      expect(stable(pick(compileOf(c)))).toBe(
        stable(pick(compileOf(compilerFor(after)))),
      );
    });

    it(`is the cold compile when lines added to a scene above move ${loopName}`, () => {
      let text = screenplay(loop.lines).replace(
        "scene act_one",
        "scene prologue\n  Opening beat.\nend\n\nscene act_one",
      );
      const c = compilerFor(text);
      compileOf(c);
      const edits = [
        ["Opening beat.", "Opening beat.\n  Second opening beat.\n  Third opening beat."],
        ["Second opening beat.", "Second opening beat, changed."],
        loop.inside,
      ] as const;
      let version = 1;
      for (const [find, replace] of edits) {
        const { contentChanges, after } = change(text, find, replace);
        text = after;
        version += 1;

        c.updateDocument({
          textDocument: { uri: URI, version },
          contentChanges,
        } as never);

        expect(stable(pick(compileOf(c))), `after "${replace}"`).toBe(
          stable(pick(compileOf(compilerFor(text)))),
        );
      }
    });

    it(`is the cold compile after lines added above ${loopName}, then an edit inside it`, () => {
      let text = screenplay(loop.lines);
      const c = compilerFor(text);
      compileOf(c);
      const edits = [
        ["Beat 1 before.", "Beat 1 before.\n  An added beat.\n  Another added beat."],
        loop.inside,
        ["Beat 1 after.", "Beat 1 after, changed."],
      ] as const;
      let version = 1;
      for (const [find, replace] of edits) {
        const { contentChanges, after } = change(text, find, replace);
        text = after;
        version += 1;

        c.updateDocument({
          textDocument: { uri: URI, version },
          contentChanges,
        } as never);

        expect(stable(pick(compileOf(c))), `after "${replace}"`).toBe(
          stable(pick(compileOf(compilerFor(text)))),
        );
      }
    });
  }

  it("is the cold compile when lines added above move a scene with a choose block", () => {
    const base = screenplay(BLOCKS["a choose block"]!).replace(
      "scene act_one",
      "scene prologue\n  Opening beat.\nend\n\nscene act_one",
    );
    const c = compilerFor(base);
    compileOf(c);
    const { contentChanges, after } = change(
      base,
      "Opening beat.",
      "Opening beat.\n  Second opening beat.\n  Third opening beat.",
    );

    c.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges,
    } as never);

    expect(stable(pick(compileOf(c)))).toBe(
      stable(pick(compileOf(compilerFor(after)))),
    );
  });

  it("is the cold compile when a moved scene with a choose block is reused and then regenerated", () => {
    const choose = BLOCKS["a choose block"]!;
    const base = [
      "scene start",
      "  -> earlier",
      "end",
      "",
      "scene earlier",
      ...choose,
      "& local g = 1",
      "end",
      "",
      "scene main",
      "  Before text.",
      ...choose,
      "& local f = function(x) return x + 1 end",
      "  After text.",
      "  Final text.",
      "end",
      "",
      "scene later",
      "  Later text.",
      "end",
    ].join("\n");
    const c = compilerFor(base);
    compileOf(c);
    const { contentChanges, after } = change(
      base,
      "local g = 1",
      "local g = function(x) return x + 2 end\n  Added text.",
    );

    c.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges,
    } as never);

    expect(stable(pick(compileOf(c)))).toBe(
      stable(pick(compileOf(compilerFor(after)))),
    );

    const next = change(after, "Final text.", "Final text, changed.");
    c.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: next.contentChanges,
    } as never);

    expect(stable(pick(compileOf(c))), "the next edit below the choose").toBe(
      stable(pick(compileOf(compilerFor(next.after)))),
    );
  });

  it("is the cold compile after each of several edits in and around nested choose blocks", () => {
    let text = screenplay([
      ...BLOCKS["a choose block inside an if block"]!,
      "  Beat between.",
      ...BLOCKS["a choose block in another block's preamble"]!,
    ]);
    const c = compilerFor(text);
    compileOf(c);
    const edits = [
      ["The lock gives.", "The lock gives, slowly."],
      ["The key is warm.", "The key is warm.\n    It hums."],
      ["Beat between.", "Beat between, changed."],
      ["[Inner choice]", "[Inner choice, renamed]"],
      ["You choose the outer way.", "You take the outer way."],
      ["Beat 1 after.", "Beat 1 after, changed."],
    ] as const;
    let version = 1;
    for (const [find, replace] of edits) {
      const { contentChanges, after } = change(text, find, replace);
      text = after;
      version += 1;

      c.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges,
      } as never);

      expect(stable(pick(compileOf(c))), `after "${replace}"`).toBe(
        stable(pick(compileOf(compilerFor(text)))),
      );
    }
  });

  it("is the cold compile after each of several edits below a choose block", () => {
    let text = screenplay([
      ...BLOCKS["a choose block"]!,
      "  Beat between.",
      ...BLOCKS["an if block"]!,
    ]);
    const c = compilerFor(text);
    compileOf(c);
    const edits = [
      ["Beat 1 after.", "Beat 1 after, changed."],
      ["Beat between.", "Beat between, changed."],
      ["Beat 1 after, changed.", "Beat 1 after, changed twice.\n  And a new beat."],
      ["The door is locked.", "The door stays locked."],
    ] as const;
    let version = 1;
    for (const [find, replace] of edits) {
      const { contentChanges, after } = change(text, find, replace);
      text = after;
      version += 1;

      c.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges,
      } as never);

      expect(stable(pick(compileOf(c))), `after "${replace}"`).toBe(
        stable(pick(compileOf(compilerFor(text)))),
      );
    }
  });
});
