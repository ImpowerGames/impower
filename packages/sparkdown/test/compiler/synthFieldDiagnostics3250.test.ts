import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";

const URI = "file:///project/main.sd";
const STORY = "scene start\n  A coin.\nend\n\n";

function compile(source: string, schema?: Record<string, unknown>, seedBuiltinsIntoStory = true) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, ...(schema ? { schemas: { synth: { $schema: schema } } } : {}) },
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + source, version: 1, languageId: "sparkdown" },
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const problems = (program: SparkProgram) =>
  (program.diagnostics?.[URI] ?? []).map(({ code, data, message, severity, range }) => ({
    message: reportText({ code, message, data }),
    severity,
    line: range.start.line,
  }));

describe("synth define field values are reported as script problems", () => {
  test("a misspelled envelope point key is an error on the define, worded as the inspector words it", () => {
    const program = compile(`define synth.coin {
  envelope = { points = { { time = 0.046, lelevel = 0.91 } } }
}
`);
    expect(problems(program)).toContainEqual({
      message: "envelope.points[1].level expects a finite number.",
      severity: 1,
      line: 4,
    });
  });

  test("without builtins seeded into the story, as the language server compiles, the same field is reported", () => {
    const schema = { shape: ["sine", "triangle", "square"], arpeggio: { direction: ["up", "down"] } };
    expect(problems(compile(`define synth.coin {
  envelope = { points = { { time = 0.046, lelevel = 0.91 } } }
}

define synth.bigcoin as coin {
  volume = 0.5
}
`, schema, false))).toEqual([
      {
        message:
          coded("unknown-property-in-table-with-match", { property: "lelevel", owner: "synth `coin`", match: "level", block: "envelope { points { { declare lelevel = … } } }" }),
        severity: 2,
        line: 5,
      },
      { message: "envelope.points[1].level expects a finite number.", severity: 1, line: 4 },
    ]);
    expect(problems(compile(`override synth {
  volume = 0.4
}

define synth.coin {
  envelope = { attack = 0.01 }
}
`, schema, false))).toEqual([]);
  });

  test("the correctly spelled point record reports nothing", () => {
    const program = compile(`define synth.coin {
  envelope = { points = { { time = 0.046, level = 0.91 } } }
}
`);
    expect(problems(program)).toEqual([]);
  });

  test("a wrong-typed number and a table where a number belongs are each reported", () => {
    expect(problems(compile(`define synth.coin {
  envelope = { attack = "slow" }
}
`)).map(({ message }) => message)).toContain("envelope.attack expects a finite number.");
    expect(problems(compile(`define synth.coin {
  envelope = 3
}
`)).map(({ message }) => message)).toContain("envelope expects a table.");
  });

  test("an unsupported oscillator shape and a bad arpeggio direction use the schema's choices", () => {
    const schema = { shape: ["sine", "triangle", "square"], arpeggio: { direction: ["up", "down"] } };
    expect(problems(compile(`define synth.coin {
  shape = "wobble"
}
`, schema)).map(({ message }) => message)).toContain("shape has an unsupported oscillator shape 'wobble'.");
    expect(problems(compile(`define synth.coin {
  arpeggio = { direction = "sideways" }
}
`, schema)).map(({ message }) => message)).toContain("Arpeggio direction must be up, down.");
  });

  test("arpeggio step records accept any subset of their fields and report a wrong one at the define", () => {
    const schema = { shape: ["sine", "triangle", "square"], arpeggio: { direction: ["up", "down"] } };
    const messages = (steps: string) => problems(compile(`define synth.chime {
  arpeggio = { on = true, steps = ${steps} }
}
`, schema)).map(({ message }) => message);
    expect(messages('{ { tone = 0 }, { tone = 4, level = 0.65, shape = "triangle" }, { level = 0 }, { phase = 0.5 }, {} }')).toEqual([]);
    expect(messages("{}")).toEqual([]);
    expect(messages("4")).toContain("Arpeggio steps expects a list.");
    expect(messages("{ 0, 4 }")).toContain("arpeggio.steps[1] expects a table.");
    expect(messages('{ { tone = "high" } }')).toContain("arpeggio.steps[1].tone expects a finite number.");
    expect(messages('{ {}, { shape = "wobble" } }')).toContain("arpeggio.steps[2].shape has an unsupported oscillator shape 'wobble'.");
    expect(messages("{ { tones = 4 } }")).toContain("arpeggio.steps[1].tones is not a field of this record; use tone, level, phase, shape.");
  });

  test.each(["tones = { 0, 4, 7 }", "levels = { 1, 0.5 }", "phases = { 0 }", 'shapes = { "sine" }'])(
    "an arpeggio written with %s, which is not an arpeggio field, is reported at the define",
    (field) => {
      const schema = { shape: ["sine", "triangle", "square"], arpeggio: { direction: ["up", "down"] } };
      const name = field.slice(0, field.indexOf(" "));
      expect(problems(compile(`define synth.chime {
  arpeggio = { on = true, ${field} }
}
`, schema))).toContainEqual({
        message: `arpeggio.${name} is not a field of this table; use on, rate, rate_ramp, max_octaves, max_notes, glide, direction, steps.`,
        severity: 1,
        line: 4,
      });
    },
  );

  test("a synth inheriting an invalid field is not reported again at the child", () => {
    const program = compile(`define synth.coin {
  envelope = { attack = "slow" }
}

define synth.bigcoin as coin {
  volume = 0.5
}
`);
    expect(problems(program).filter(({ message }) => message === "envelope.attack expects a finite number."))
      .toEqual([{ message: "envelope.attack expects a finite number.", severity: 1, line: 4 }]);
  });

  test("an invalid default synth is reported on itself, and a synth inheriting it only when it adds an error of its own", () => {
    const program = compile(`override synth {
  pitch = { frequency = "high" }
}

define synth.coin {
  volume = 0.5
}

define synth.bell {
  envelope = { attack = "slow" }
}
`);
    expect(problems(program).filter(({ message }) => message.endsWith("expects a finite number."))).toEqual([
      { message: "pitch.frequency expects a finite number.", severity: 1, line: 4 },
      { message: "envelope.attack expects a finite number.", severity: 1, line: 12 },
    ]);
  });

  test("edits to the story and to the synth keep the report current", () => {
    const compiler = new SparkdownCompiler();
    const bad = `define synth.coin {
  envelope = { attack = "slow" }
}
`;
    compiler.configure({
      useBuiltinsPrelude: true,
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: STORY + bad, version: 1, languageId: "sparkdown" }],
    });
    let version = 1;
    const edit = (text: string) => {
      version += 1;
      compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges: [{ text }] });
      return problems(compiler.compile({ textDocument: { uri: URI } }).program).map(({ message }) => message);
    };
    expect(problems(compiler.compile({ textDocument: { uri: URI } }).program).map(({ message }) => message))
      .toEqual(["envelope.attack expects a finite number."]);
    expect(edit(STORY.replace("A coin.", "A shiny coin.") + bad)).toEqual(["envelope.attack expects a finite number."]);
    expect(edit(STORY.replace("A coin.", "A shiny coin.") + bad.replace('"slow"', "0.02"))).toEqual([]);
    expect(edit(STORY + bad.replace('"slow"', "0.02"))).toEqual([]);
    expect(edit(STORY + bad.replace('attack = "slow"', "decay = {}"))).toEqual(["envelope.decay expects a finite number."]);
  });

  test("a synth in another script is reported in that script, and its child in this one is not", () => {
    const SYNTHS = "file:///project/synths.sd";
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + "define synth.bigcoin as coin {\n  volume = 0.5\n}\n", version: 1, languageId: "sparkdown" },
        { uri: SYNTHS, type: "script", name: "synths", ext: "sd", text: "define synth.coin {\n  envelope = { attack = \"slow\" }\n}\n", version: 1, languageId: "sparkdown" },
      ],
    });
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    const synthProblems = (uri: string) => (program.diagnostics?.[uri] ?? [])
      .map(({ code, data, message, range }) => ({ message: reportText({ code, message, data }), line: range.start.line }))
      .filter(({ message }) => message.endsWith("expects a finite number."));
    expect(synthProblems(SYNTHS)).toEqual([{ message: "envelope.attack expects a finite number.", line: 0 }]);
    expect(synthProblems(URI)).toEqual([]);
  });
});
