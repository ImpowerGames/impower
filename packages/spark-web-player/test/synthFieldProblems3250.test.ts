import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, it } from "vitest";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { coded, reportText } from "../../sparkdown/test/reportText";

const uri = "file:///main.sd";
const story = "scene start\n  A coin.\nend\n\n";

const check = (define: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    definitions: { schemas: DEFAULT_SCHEMA_DEFINITIONS },
    files: [{ uri, type: "script", name: "main", ext: "sd", text: story + define, version: 1, languageId: "sparkdown" }],
  });
  const { program } = compiler.compile({ textDocument: { uri } });
  const problems = (program.diagnostics?.[uri] ?? []).map(({ code, data, message }) => reportText({ code, message, data }));
  const inspector = compiler.inspectSynth({ uri, line: 4, sourceVersion: 1 }, [program], createSynthDefinitionResolver(undefined, vmBackendUnderTest)).target?.diagnostic;
  return { problems, inspector };
};

describe("the script's problems and the synth inspector agree on an invalid synth field", () => {
  it.each<[string, string, string[]]>([
    [
      "envelope = { points = { { time = 0.046, lelevel = 0.91 } } }",
      "envelope.points[1].level expects a finite number.",
      [coded("unknown-property-in-table-with-match", { property: "lelevel", owner: "synth `coin`", match: "level", block: "envelope { points { { declare lelevel = … } } }" })],
    ],
    ['shape = "sinse"', "shape has an unsupported oscillator shape 'sinse'.", []],
    ['arpeggio = { on = true, direction = "dwon", steps = { { tone = 0 }, { tone = 12 } } }', "Arpeggio direction must be", []],
  ])("%s", (field, expected, unknownKeys) => {
    const { problems, inspector } = check(`define synth.coin {\n  ${field}\n}\n`);
    expect(inspector).toContain(expected);
    expect(problems).toEqual([...unknownKeys, inspector]);
  });

  it("a valid synth shows neither", () => {
    expect(check("define synth.coin {\n  envelope = { points = { { time = 0.046, level = 0.91 } } }\n}\n"))
      .toEqual({ problems: [], inspector: undefined });
  });
});
