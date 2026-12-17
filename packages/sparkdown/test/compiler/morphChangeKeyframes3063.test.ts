import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { morphRefsForStruct } from "../../src/morph/channel";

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

const morph = (name: string, keyframes: string, duration = "0.04") => `define morph.${name} {
  method = "match"
  keyframes {
${keyframes}  }
  timing {
    trigger = "change"
    duration = ${duration}
  }
}
`;

const RIM_IN = morph("rim_in", "    (from) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n");
const RIM_OUT = morph("rim_out", "    (from) { rim { state = \"action\" } }\n    (to) { rim { state = \"dialogue\" } }\n", "0.08");
const WEDGE_UP = morph("wedge_up", "    (to) { header { state = \"on\" } }\n", "0.2");
const LEAVE = morph("leave", "    (from) { rim { state = \"dialogue\" } }\n");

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
    const { program, diagnostics } = compile(morph("rim_in", "    (to) { rim { state = \"rim.action\" } }\n"));
    expect(diagnostics).toEqual([]);
    expect(program.morphs?.change).toEqual({ rim_in: { to: { rim: "action" } } });
  });

  test("refuses a pose at a percentage, at an `offset` or with no position", () => {
    const percentage = compile(morph("rim_in", "    (from) { rim { state = \"dialogue\" } }\n    (50%) { rim { state = \"action\" } }\n    (to) { rim { state = \"action\" } }\n"));
    expect(percentage.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["(50%)", "A change morph's keyframes hold only `(from)` and `(to)`."],
    ]);
    const zero = compile(morph("rim_in", "    (0%) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n"));
    expect(zero.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["(0%)", "A change morph's keyframes hold only `(from)` and `(to)`."],
    ]);
    const entries = compile(morph("rim_in", "    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    {\n      rim { state = \"action\" }\n    }\n"));
    expect(entries.diagnostics.filter((d) => d.severity === 1).map((d) => d.message)).toEqual([
      "A change morph's keyframes hold only `(from)` and `(to)`.",
      "A change morph's keyframes hold only `(from)` and `(to)`.",
    ]);
    expect(entries.diagnostics.filter((d) => d.severity === 1)[0]!.text).toBe("offset");
  });

  test("refuses an assignment beside the positions and an `offset` inside one, which the positions would otherwise drop", () => {
    const assigned = compile(morph("rim_in", "    from = rim.dialogue\n    (to) { rim { state = \"action\" } }\n"));
    expect(assigned.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["from = rim.dialogue", "`from` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`."],
    ]);
    const offset = compile(morph("rim_in", "    (from) {\n      offset = 0.5\n      rim { state = \"dialogue\" }\n    }\n    (to) { rim { state = \"action\" } }\n"));
    expect(offset.diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["offset = 0.5", "A keyframe written as `(from)` takes its offset from that position. Remove `offset`."],
    ]);
  });

  test("refuses an assignment that shares its name with a position, written before or after it", () => {
    const from = "    (from) { rim { state = \"dialogue\" } }\n";
    const scalar = "    from = rim.dialogue\n";
    const to = "    (to) { rim { state = \"action\" } }\n";
    const errors = (keyframes: string) => compile(morph("rim_in", keyframes)).diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]);
    const refused = ["from = rim.dialogue", "`from` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`."];
    expect(errors(scalar + from + to)).toEqual([refused]);
    expect(errors(from + scalar + to)).toEqual([refused]);
  });

  test("a morph with another trigger keeps reading positions as before: an `offset` inside one and an assignment beside them raise nothing", () => {
    const appear = (keyframes: string) =>
      compile(`define morph.rim_in {\n  method = "match"\n  keyframes {\n${keyframes}  }\n  timing {\n    duration = 0.04\n  }\n}\n`).diagnostics.filter((d) => d.severity === 1);
    expect(appear("    (from) {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    (to) { rim { state = \"action\" } }\n")).toEqual([]);
    expect(appear("    from = rim.dialogue\n    (from) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n")).toEqual([]);
  });

  test("keyframes inherited from a compiled morph are read at their offsets", () => {
    for (const trigger of ["appear", "change"]) {
      const compiler = new SparkdownCompiler();
      const source = `define morph.child as base {\n  timing {\n    trigger = "change"\n  }\n}\n\n${SCENE}`;
      compiler.configure({
        useBuiltinsPrelude: false,
        definitions: {
          builtins: {
            morph: {
              base: {
                $type: "morph",
                $name: "base",
                method: "match",
                keyframes: [
                  { offset: 0, rim: { state: "dialogue" } },
                  { offset: 1, rim: { state: "action" } },
                ],
                timing: { trigger, duration: 0.04 },
              },
            },
          },
        },
        files: [
          { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
          { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
        ],
      } as any);
      const program = compiler.compile({ textDocument: { uri: URI } }).program;
      expect((program.diagnostics?.[URI] ?? []).filter((d) => d.severity === 1)).toEqual([]);
      expect(program.morphs?.change?.["child"]).toEqual({ from: { rim: "dialogue" }, to: { rim: "action" } });
    }
  });

  test("a group named like an Object property, such as `constructor`, is read as a group", () => {
    const svg = BOX.replaceAll("header.", "constructor.");
    const source = `${morph("adjust", "    (from) { rim { state = \"dialogue\" } }\n    (to) { constructor { state = \"on\" } }\n", "0.2")}\n${SCENE}`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
        { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: svg },
      ],
    } as any);
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    const look = (rim: string, state: string) => ({ $type: "filtered_image", $name: "box", image: { $type: "image", $name: "box" }, attributes: [`rim.${rim}`, `constructor.${state}`] });
    const refs = morphRefsForStruct(program.context, program.morphs, look("action", "on"), undefined, { struct: look("dialogue", "off") });
    expect(refs.map((ref) => [...ref.groups].sort())).toEqual([["constructor", "rim"]]);
  });

  test("refuses keyframes inherited from a parent that writes them at percentages or offsets, and accepts `from` and `to`", () => {
    const parent = (keyframes: string) => `define morph.base {
  method = "match"
  keyframes {
${keyframes}  }
  timing {
    duration = 0.04
  }
}

define morph.rim_in as base {
  timing {
    trigger = "change"
  }
}
`;
    const errors = (text: string) => compile(text).diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]);
    const refused = ["base", "`keyframes`, inherited: A change morph's keyframes hold only `(from)` and `(to)`."];
    expect(errors(parent("    (0%) { rim { state = \"dialogue\" } }\n    (100%) { rim { state = \"action\" } }\n"))).toEqual([refused, refused]);
    expect(errors(parent("    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    {\n      offset = 1\n      rim { state = \"action\" }\n    }\n"))).toEqual([refused, refused]);
    expect(errors(parent("    (from) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n"))).toEqual([]);
  });

  test("a container with no `state =` is told to give the group a state, and nothing about layer properties", () => {
    const { diagnostics } = compile(morph("rim_in", "    (from) { rim { \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n"));
    expect(diagnostics.map((d) => [d.text, d.message])).toEqual([
      ['rim { "dialogue" }', "`rim { … }` gives `rim` no state. Write `rim { state = \"dialogue\" }`."],
    ]);
  });

  test("a group named `offset` is reported as a group a keyframe cannot pose, not as an offset to remove", () => {
    const { diagnostics } = compile(morph("rim_in", "    (from) { offset { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n"));
    expect(diagnostics.map((d) => [d.text, d.message])).toEqual([
      ['offset { state = "dialogue" }', "A keyframe cannot pose a group named `offset`: in a keyframe `offset` is its position, so this pose is lost. Rename the group in the artwork."],
    ]);
  });

  test("an unpositioned pose beside a position is marked where it is written, with no advice to use percentages or offsets", () => {
    const { diagnostics } = compile(morph("rim_in", "    { rim { state = \"action\" } }\n    (to) { rim { state = \"dialogue\" } }\n"));
    expect(diagnostics.map((d) => [d.text, d.message])).toEqual([['{ rim { state = "action" } }', "A change morph's keyframes hold only `(from)` and `(to)`."]]);
  });

  test("a state written with its group in place of a container is told how to write it", () => {
    const { diagnostics } = compile(morph("rim_in", "    (from) { rim.dialogue }\n    (to) { rim { state = \"action\" } }\n"));
    expect(diagnostics.map((d) => [d.text, d.message])).toEqual([["rim.dialogue", "`rim.dialogue` is not a pose. Write `rim { state = \"dialogue\" }`."]]);
  });

  test("a morph that inherits `trigger = change` gets the change morph's mixed-forms errors, not the generic advice", () => {
    const { diagnostics } = compile(
      `define morph.base {\n  method = "match"\n  timing {\n    trigger = "change"\n  }\n}\n\ndefine morph.shift as base {\n  keyframes {\n    { rim { state = "action" } }\n    (to) { rim { state = "dialogue" } }\n  }\n}\n`,
    );
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([['{ rim { state = "action" } }', "A change morph's keyframes hold only `(from)` and `(to)`."]]);
  });

  test("each position lost to a mixed block is refused too, not only the unpositioned entry", () => {
    const { diagnostics } = compile(morph("rim_in", "    { rim { state = \"dialogue\" } }\n    (50%) { rim { state = \"action\" } }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]).sort()).toEqual([
      ["(50%)", "A change morph's keyframes hold only `(from)` and `(to)`."],
      ['{ rim { state = "dialogue" } }', "A change morph's keyframes hold only `(from)` and `(to)`."],
    ]);
  });

  test("the mixed-forms message stays wherever the change morph's own top-level block is not the one mixed", () => {
    const mixed = "  keyframes {\n    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    (to) { rim { state = \"action\" } }\n  }\n";
    const clean = "  keyframes {\n    (from) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n  }\n";
    const generic = (text: string, skipValidation = false) => {
      const source = `${text}\n${SCENE}`;
      const compiler = new SparkdownCompiler();
      compiler.configure({
        skipValidation,
        files: [
          { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
          { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
        ],
      } as any);
      const program = compiler.compile({ textDocument: { uri: URI } }).program;
      return (program.diagnostics?.[URI] ?? [])
        .map((d) => [source.split("\n")[d.range.start.line]!.slice(d.range.start.character, d.range.end.character), typeof d.message === "string" ? d.message : d.message.value])
        .filter(([, message]) => message!.startsWith("Keyframe positions and list entries cannot be mixed"))
        .map(([text]) => text);
    };
    expect(generic(`define morph.base {\n  method = "match"\n${mixed}${clean}}\n`)).toEqual(['(to) { rim { state = "action" } }']);
    expect(generic(`define morph.base {\n  method = "match"\n${mixed}}\n`, true)).toEqual(['(to) { rim { state = "action" } }']);
    expect(generic(`define morph.base {\n  method = "match"\n${clean}  layers {\n  ${mixed.replaceAll("\n", "\n  ")}}\n}\n`)).toEqual(['(to) { rim { state = "action" } }']);
    expect(generic(`define morph.base {\n  method = "match"\n${mixed}  timing {\n    trigger = "change"\n  }\n}\n`)).toEqual([]);
  });

  test("in one compile, only the change morph's own mixed block loses the mixed-forms message", () => {
    const mixed = "  keyframes {\n    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    (to) { rim { state = \"action\" } }\n  }\n";
    const source = `define morph.plain {\n  method = "match"\n${mixed}}\n\ndefine morph.shift {\n  method = "match"\n${mixed}  timing {\n    trigger = "change"\n  }\n}\n\n${SCENE}`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
        { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
      ],
    } as any);
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    const lines = source.split("\n");
    const plainTo = lines.findIndex((line, index) => index < lines.indexOf("define morph.shift {") && line.trim().startsWith("(to) {"));
    const mixedLines = (program.diagnostics?.[URI] ?? [])
      .filter((d) => (typeof d.message === "string" ? d.message : d.message.value).startsWith("Keyframe positions and list entries cannot be mixed"))
      .map((d) => d.range.start.line);
    expect(mixedLines).toEqual([plainTo]);
  });

  test("a loose assignment in a mixed change block is reported as well as the unpositioned entry", () => {
    const { diagnostics } = compile(morph("shift", "    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    offset = 0.25\n    (to) { rim { state = \"action\" } }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]).sort()).toEqual([
      ["offset = 0.25", "`offset` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`."],
      ["offset", "A change morph's keyframes hold only `(from)` and `(to)`."],
    ]);
  });

  test("a change morph's `rest` takes no part in which pictures its changes can move", () => {
    const { program, diagnostics } = compile(
      morph("rim_change", "    (from) { rim { state = \"dialogue\" } }\n    (to) { rim { state = \"action\" } }\n").replace("  timing {", "  rest { rim { state = \"decorative\" } }\n  timing {"),
    );
    expect(diagnostics.filter((d) => d.message.includes("cannot move"))).toEqual([]);
    const look = (state: string) => ({ $type: "filtered_image", $name: "box", image: { $type: "image", $name: "box" }, attributes: [`rim.${state}`] });
    const refs = morphRefsForStruct(program.context, program.morphs, look("action"), undefined, { struct: look("dialogue") });
    expect(refs.map((ref) => ref.groups)).toEqual([["rim"]]);
  });

  test("an ordinary header beside positions hides no refused position", () => {
    const errors = (keyframes: string) =>
      compile(morph("shift", keyframes)).diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message]).sort();
    const refused = "A change morph's keyframes hold only `(from)` and `(to)`.";
    expect(errors("    {\n      offset = 0\n      rim { state = \"dialogue\" }\n    }\n    when { rim { state = \"dialogue\" } }\n    (50%) { rim { state = \"action\" } }\n")).toEqual([
      ["(50%)", refused],
      ["offset", refused],
      ["when", refused],
    ]);
    expect(errors("    when { rim { state = dialogue } }\n    to { rim { state = action } }\n")).toEqual([["when", refused]]);
  });

  test("a morph with another trigger keeps the mixed-forms message", () => {
    const appear = compile(`define morph.rim_in {\n  method = "match"\n  keyframes {\n    { rim { state = "action" } }\n    (to) { rim { state = "dialogue" } }\n  }\n}\n`);
    expect(appear.diagnostics.map((d) => d.message)).toContain(
      "Keyframe positions and list entries cannot be mixed in one `keyframes { … }` block. Write every keyframe as a position (`(from) { … }`, `(40%) { … }`, `(to) { … }`) or every keyframe as a `{ … }` entry with an `offset`.",
    );
  });

  test("refuses a layer movement in a change morph's keyframes", () => {
    const { diagnostics } = compile(morph("rim_in", "    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      rim { state = \"action\" }\n      edge { translate = \"0 8px\" }\n      wedge { opacity = 0 }\n    }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["translate", "A change morph's keyframes name states, not movement."],
      ["opacity", "A change morph's keyframes name states, not movement."],
    ]);
  });

  test("refuses the same state for a group at both ends", () => {
    const { diagnostics } = compile(morph("rim_in", "    (from) { rim { state = \"action\" } }\n    (to) { rim { state = \"rim.action\" } }\n"));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ['"rim.action"', "`rim` is `\"action\"` in both `(from)` and `(to)`, so this names no change."],
    ]);
  });

  test("a picture with only some of the groups a change morph names is not reported, since each group plays on its own", () => {
    const source = `${morph("both", "    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      rim { state = \"action\" }\n      header { state = \"on\" }\n    }\n")}\n${SCENE}`;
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
    const { diagnostics } = compile(morph("both", "    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      rim { state = \"action\" }\n      header { state = \"on\" }\n    }\n"));
    expect(diagnostics).toEqual([]);
  });
});
