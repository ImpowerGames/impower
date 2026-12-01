import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="rim.dialogue default"><path data-name="edge" d="M0,0 L100,0 L100,50 L0,50Z"/></g>
<g data-name="rim.action"><path data-name="edge" d="M0,0 L100,10 L100,40 L0,50Z"/></g>
<g data-name="header.off default"><path data-name="wedge" d="M0,0 L10,0 L5,0Z"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,-10Z"/></g>
</svg>`;

const SCENE = `scene start
  [[box:rim.dialogue]]
  Talk.
  [[box:rim.action]]
  Act.
end
`;

function compile(text: string) {
  const source = `${text}\n${SCENE}`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = source.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => {
      const { start, end } = d.range;
      return {
        message: typeof d.message === "string" ? d.message : d.message.value,
        severity: d.severity,
        text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      };
    }),
  };
}

const morph = (name: string, keyframes: string, duration = "0.04") => `morph ${name} {
  method = match
  keyframes {
${keyframes}  }
  timing {
    trigger = change
    duration = ${duration}
  }
}
`;

const RIM_IN = morph("rim_in", "    from { rim { state = dialogue } }\n    to { rim { state = action } }\n");
const RIM_OUT = morph("rim_out", "    from { rim { state = action } }\n    to { rim { state = dialogue } }\n", "0.08");
const WEDGE_UP = morph("wedge_up", "    to { header { state = on } }\n", "0.2");
const LEAVE = morph("leave", "    from { rim { state = dialogue } }\n");

describe("a change morph's keyframes name the change it plays on (#3063)", () => {
  test("keyframes with `from` and `to`, with only `from` and with only `to` compile with no diagnostic", () => {
    const { diagnostics } = compile(`${RIM_IN}\n${RIM_OUT}\n${WEDGE_UP}\n${LEAVE}`);
    expect(diagnostics).toEqual([]);
  });

  test("the change channel holds each change morph's named groups and states", () => {
    const { program } = compile(`${RIM_IN}\n${WEDGE_UP}\n${LEAVE}\n${morph("any", "").replace("  keyframes {\n  }\n", "")}`);
    expect(program.morphs?.change).toEqual({
      rim_in: { from: { rim: "dialogue" }, to: { rim: "action" } },
      wedge_up: { to: { header: "on" } },
      leave: { from: { rim: "dialogue" } },
      any: {},
    });
  });

  test("a state written with its group is read as the state", () => {
    const { program, diagnostics } = compile(morph("rim_in", "    to { rim { state = rim.action } }\n"));
    expect(diagnostics).toEqual([]);
    expect(program.morphs?.change).toEqual({ rim_in: { to: { rim: "action" } } });
  });

  test("refuses a pose at a percentage, at an `offset` or with no position", () => {
    const percentage = compile(morph("rim_in", "    from { rim { state = dialogue } }\n    50% { rim { state = action } }\n    to { rim { state = action } }\n"));
    expect(percentage.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["50%", "A change morph's keyframes hold only `from` and `to`."],
    ]);
    const zero = compile(morph("rim_in", "    0% { rim { state = dialogue } }\n    to { rim { state = action } }\n"));
    expect(zero.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["0%", "A change morph's keyframes hold only `from` and `to`."],
    ]);
    const entries = compile(morph("rim_in", "    {\n      offset = 0\n      rim { state = dialogue }\n    }\n    {\n      rim { state = action }\n    }\n"));
    expect(entries.diagnostics.filter((d) => d.severity === 1).map((d) => d.message)).toEqual([
      "A change morph's keyframes hold only `from` and `to`.",
      "A change morph's keyframes hold only `from` and `to`.",
    ]);
    expect(entries.diagnostics.filter((d) => d.severity === 1)[0]!.text).toBe("offset");
  });

  test("refuses an assignment beside the positions and an `offset` inside one, which the positions would otherwise drop", () => {
    const assigned = compile(morph("rim_in", "    from = rim.dialogue\n    to { rim { state = action } }\n"));
    expect(assigned.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["from = rim.dialogue", "`from` is not a keyframe. Write each keyframe as a position holding its pose, such as `from { eyes { state = closed } }`."],
    ]);
    const offset = compile(morph("rim_in", "    from {\n      offset = 0.5\n      rim { state = dialogue }\n    }\n    to { rim { state = action } }\n"));
    expect(offset.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["offset = 0.5", "A keyframe written as `from` takes its offset from that position. Remove `offset`."],
    ]);
  });

  test("refuses keyframes inherited from a parent that writes them at percentages or offsets, and accepts `from` and `to`", () => {
    const parent = (keyframes: string) => `morph base {
  method = match
  keyframes {
${keyframes}  }
  timing {
    duration = 0.04
  }
}

morph rim_in as base {
  timing {
    trigger = change
  }
}
`;
    const errors = (text: string) => compile(text).diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]);
    const refused = ["base", "`keyframes`, inherited: A change morph's keyframes hold only `from` and `to`."];
    expect(errors(parent("    0% { rim { state = dialogue } }\n    100% { rim { state = action } }\n"))).toEqual([refused, refused]);
    expect(errors(parent("    {\n      offset = 0\n      rim { state = dialogue }\n    }\n    {\n      offset = 1\n      rim { state = action }\n    }\n"))).toEqual([refused, refused]);
    expect(errors(parent("    from { rim { state = dialogue } }\n    to { rim { state = action } }\n"))).toEqual([]);
  });

  test("refuses a layer movement in a change morph's keyframes", () => {
    const { diagnostics } = compile(morph("rim_in", "    from { rim { state = dialogue } }\n    to {\n      rim { state = action }\n      edge { translate = 0 8px }\n      wedge { opacity = 0 }\n    }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["translate", "A change morph's keyframes name states, not movement."],
      ["opacity", "A change morph's keyframes name states, not movement."],
    ]);
  });

  test("refuses the same state for a group at both ends", () => {
    const { diagnostics } = compile(morph("rim_in", "    from { rim { state = action } }\n    to { rim { state = rim.action } }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["rim.action", "`rim` is `action` in both `from` and `to`, so this names no change."],
    ]);
  });

  test("a picture with only some of the groups a change morph names is not reported, since each group plays on its own", () => {
    const source = `${morph("both", "    from { rim { state = dialogue } }\n    to {\n      rim { state = action }\n      header { state = on }\n    }\n")}\n${SCENE}`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
        { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
        { uri: "file:///frame.svg", type: "image", name: "frame", ext: "svg", data: BOX.split("\n").filter((line) => !line.includes("header.")).join("\n") },
      ],
    } as any);
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    expect((program.diagnostics?.[URI] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value))).toEqual([]);
  });

  test("a group named at only one end needs no state in the first keyframe", () => {
    const { diagnostics } = compile(morph("both", "    from { rim { state = dialogue } }\n    to {\n      rim { state = action }\n      header { state = on }\n    }\n"));
    expect(diagnostics).toEqual([]);
  });
});
