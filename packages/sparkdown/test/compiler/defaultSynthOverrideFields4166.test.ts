import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";

const URI = "file:///project/main.sd";
const SOUNDS = "file:///project/sounds.sd";
const STORY = "scene start\n  A coin.\nend\n\n";

const script = (uri: string, text: string) => ({
  uri,
  type: "script",
  name: uri.slice(uri.lastIndexOf("/") + 1, -3),
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

function compilerOf(main: string, sounds?: string, seedBuiltinsIntoStory = false) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [script(URI, STORY + main), ...(sounds === undefined ? [] : [script(SOUNDS, sounds)])],
  });
  return compiler;
}

const fieldProblems = (program: SparkProgram, uri = URI) =>
  (program.diagnostics?.[uri] ?? []).flatMap(({ message, range }) => {
    const text = typeof message === "string" ? message : message.value;
    return /expects an? |is not a field of/.test(text) ? [`${range.start.line}: ${text}`] : [];
  });

const compile = (main: string, seedBuiltinsIntoStory = false) =>
  fieldProblems(compilerOf(main, undefined, seedBuiltinsIntoStory).compile({ textDocument: { uri: URI } }).program);

describe("override synth is checked as define synth is", () => {
  test("a wrong value is reported once, on the block that sets it", () => {
    expect(compile("define synth {\n  shape = 3\n}\n")).toEqual(["4: shape expects a string."]);
    expect(compile("override synth {\n  shape = 3\n}\n")).toEqual(["4: shape expects a string."]);
  });

  test("a wrong override of a correct define is reported on the override only", () => {
    expect(compile('define synth {\n  shape = "sine"\n}\noverride synth {\n  shape = 3\n}\n')).toEqual([
      "7: shape expects a string.",
    ]);
  });

  test("a wrong override above a correct define is reported on the override only", () => {
    expect(compile('override synth {\n  shape = 3\n}\ndefine synth {\n  shape = "sine"\n}\n')).toEqual([
      "4: shape expects a string.",
    ]);
  });

  test("a wrong value that a later override corrects is not reported, as for a named synth", () => {
    const corrected = (name: string, keyword: string) =>
      `${keyword} synth${name} {\n  shape = 3\n}\noverride synth${name} {\n  shape = "sine"\n}\n`;
    expect(compile(corrected(".a", "define"))).toEqual([]);
    expect(compile(corrected("", "define"))).toEqual([]);
    expect(compile(corrected("", "override"))).toEqual([]);
  });

  test("each block is reported for the wrong value it sets", () => {
    expect(
      compile(
        'define synth {\n  volume = "loud"\n}\noverride synth {\n  shape = 3\n}\noverride synth {\n  envelope {\n    attack = "slow"\n  }\n}\n',
      ),
    ).toEqual([
      "4: volume expects a finite number.",
      "7: shape expects a string.",
      "10: envelope.attack expects a finite number.",
    ]);
  });

  test("the last block to set a wrong value is the one reported", () => {
    expect(compile("define synth {\n  shape = 3\n}\noverride synth {\n  shape = 4\n}\noverride synth {\n  shape = 5\n}\n")).toEqual([
      "10: shape expects a string.",
    ]);
  });

  test("an override of one nested field leaves the define's wrong sibling on the define", () => {
    expect(
      compile('define synth {\n  envelope = { attack = "slow", decay = 1 }\n}\noverride synth {\n  envelope = { decay = 0.2 }\n}\n'),
    ).toEqual(["4: envelope.attack expects a finite number."]);
    expect(
      compile('define synth {\n  envelope = { attack = "slow" }\n}\noverride synth {\n  envelope = {}\n}\n'),
    ).toEqual(["4: envelope.attack expects a finite number."]);
  });

  test("tables, lists and scalars that replace one another are reported where they are written", () => {
    expect(compile("override synth {\n  shape = { a = 1 }\n}\n")).toEqual(["4: shape expects a string."]);
    expect(compile("define synth {\n  volume = 0.4\n}\noverride synth {\n  shape = { a = 1 }\n}\n")).toEqual([
      "7: shape expects a string.",
    ]);
    expect(compile("override synth {\n  envelope = 3\n}\n")).toEqual(["4: envelope expects a table."]);
    expect(compile("override synth {\n  envelope = 3\n}\noverride synth {\n  envelope = { attack = 0.1 }\n}\n")).toEqual([]);
    expect(
      compile('define synth {\n  volume = 0.4\n}\noverride synth {\n  arpeggio = { steps = { { tone = "high" } } }\n}\n'),
    ).toEqual(["7: arpeggio.steps[1].tone expects a finite number."]);
    expect(compile("define synth {\n  volume = 0.4\n}\noverride synth {\n  arpeggio = { constructor = 1 }\n}\n")).toEqual([
      expect.stringMatching(/^7: arpeggio\.constructor is not a field of this table/),
    ]);
  });

  test.each([false, true])("calculated values are checked by what they evaluate to (builtins seeded: %s)", (seeded) => {
    const calculated = (volume: string) => `store loud = 0.5\noverride synth {\n  volume = ${volume}\n}\n`;
    expect(compile(calculated("loud + 0.1"), seeded)).toEqual([]);
    expect(compile(calculated('"lo" .. "ud"'), seeded)).toEqual(["5: volume expects a finite number."]);
    expect(compile("override synth {\n  shape = 3\n}\n", seeded)).toEqual(["4: shape expects a string."]);
  });

  test("a synth that inherits the wrong default is not reported again", () => {
    expect(
      compile('override synth {\n  shape = 3\n}\ndefine synth.coin {\n  volume = 0.5\n}\ndefine synth.bell {\n  shape = "sine"\n}\n'),
    ).toEqual(["4: shape expects a string."]);
  });

  test("an override in another script is reported in that script", () => {
    const program = compilerOf('define synth {\n  shape = "sine"\n}\n', "override synth {\n  shape = 3\n}\n").compile({
      textDocument: { uri: URI },
    }).program;
    expect(fieldProblems(program, SOUNDS)).toEqual(["0: shape expects a string."]);
    expect(fieldProblems(program)).toEqual([]);
  });

  test("edits that add, move and remove the wrong value report what a cold compile reports", () => {
    const compiler = compilerOf('override synth {\n  shape = "sine"\n}\n');
    expect(fieldProblems(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual([]);
    const edits: [text: string, expected: string[]][] = [
      ["override synth {\n  shape = 3\n}\n", ["4: shape expects a string."]],
      ["\n\noverride synth {\n  shape = 3\n}\n", ["6: shape expects a string."]],
      ['define synth {\n  shape = "sine"\n}\noverride synth {\n  shape = 3\n}\n', ["7: shape expects a string."]],
      ["define synth {\n  shape = 3\n}\n", ["4: shape expects a string."]],
      ['override synth {\n  shape = "sine"\n}\n', []],
      ["", []],
    ];
    edits.forEach(([text, expected], index) => {
      compiler.updateDocument({ textDocument: { uri: URI, version: index + 2 }, contentChanges: [{ text: STORY + text }] });
      expect(fieldProblems(compiler.compile({ textDocument: { uri: URI } }).program)).toEqual(expected);
      expect(compile(text)).toEqual(expected);
    });
  });

  test("the inspector names the override as the source of an inherited error", () => {
    const compiler = compilerOf("override synth {\n  shape = 3\n}\n\ndefine synth.coin {\n  volume = 0.5\n}\n");
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const inspect = (line: number) =>
      compiler.inspectSynth({ uri: URI, line }, [program], () => undefined).target?.diagnostic;
    expect(inspect(4)).toBe("shape expects a string.");
    expect(inspect(8)).toMatch(/^The default synth has an error in .* on line 5\. shape expects a string\.$/);
  });
});
