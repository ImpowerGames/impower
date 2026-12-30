import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { REFUSED_VALUE } from "./valueRefusals";
import { reportText } from "../reportText";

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

const problems = (program: SparkProgram, uri = URI) =>
  (program.diagnostics?.[uri] ?? []).map(
    (diagnostic) => `${diagnostic.range.start.line}: ${reportText(diagnostic)}`,
  );

const fieldProblems = (program: SparkProgram, uri = URI) =>
  problems(program, uri).filter((problem) => /expects an? |is not a field of/.test(problem));

const compile = (main: string, seedBuiltinsIntoStory = false) =>
  fieldProblems(compilerOf(main, undefined, seedBuiltinsIntoStory).compile({ textDocument: { uri: URI } }).program);

describe("a synth's override and replace blocks are checked as its define is", () => {
  const defined = 'define synth.a {\n  shape = "sine"\n  volume = 0.5\n}\n';
  const slow = "envelope.attack expects a finite number.";

  test.each([false, true])("a calculated table is checked on the block that uses it (builtins seeded: %s)", (seeded) => {
    const correct = 'define synth {\n  shape = "sine"\n}\n';
    const env = 'store env = { attack = "slow" }\nstore k = "attack"\n';
    for (const value of ["env", '{ [k] = "slow" }', '{ ["att" .. "ack"] = "slow" }']) {
      const block = (header: string) => `${header} {\n  envelope = ${value}\n}\n`;
      expect(compile(env + block("override synth"), seeded)).toEqual([`6: ${slow}`]);
      expect(compile(env + correct + block("override synth"), seeded)).toEqual([`9: ${slow}`]);
      expect(compile(env + defined + block("override synth.a"), seeded)).toEqual([`10: ${slow}`]);
      expect(compile(env + defined + block("replace synth.a"), seeded)).toEqual([`10: ${slow}`]);
    }
  });

  test("a calculated table leaves the fields it does not set with the block that set them", () => {
    const stores = 'store wrong = { attack = "slow" }\nstore right = { decay = 0.2 }\nstore later = { decay = 0.3 }\n';
    for (const name of ["synth", "synth.a"]) {
      const block = (keyword: string, table: string) => `${keyword} ${name} {\n  envelope = ${table}\n}\n`;
      expect(compile(stores + block("define", "wrong") + block("override", "right"))).toEqual([`7: ${slow}`]);
      expect(compile(stores + block("define", "right") + block("override", "wrong") + block("override", "later"))).toEqual([
        `10: ${slow}`,
      ]);
    }
  });

  test.each([false, true])("a wrong nested value of a named synth is reported on the block that sets it (builtins seeded: %s)", (seeded) => {
    const block = (keyword: string, value: string) => `${keyword} synth.a {\n  envelope = { attack = ${value} }\n}\n`;
    const volume = (keyword: string) => `${keyword} synth.a {\n  volume = 0.2\n}\n`;
    const wrong = '"slow"';
    expect(compile(defined + block("override", wrong), seeded)).toEqual([`8: ${slow}`]);
    expect(compile(defined + block("replace", wrong), seeded)).toEqual([`8: ${slow}`]);
    expect(compile(block("override", wrong) + defined, seeded)).toEqual([`4: ${slow}`]);
    expect(compile(block("define", wrong) + block("override", "0.1"), seeded)).toEqual([]);
    expect(compile(defined + block("override", wrong) + block("override", "0.1"), seeded)).toEqual([]);
    expect(compile(defined + block("override", wrong) + block("replace", "0.1"), seeded)).toEqual([]);
    expect(compile(block("define", wrong) + volume("replace"), seeded)).toEqual([]);
    expect(compile(defined + block("replace", wrong) + volume("override"), seeded)).toEqual([`8: ${slow}`]);
    expect(compile(defined + volume("replace") + block("override", wrong), seeded)).toEqual([`11: ${slow}`]);
    expect(compile(block("define", wrong) + block("override", '"slower"'), seeded)).toEqual([`7: ${slow}`]);
    expect(compile(block("define", wrong) + volume("override"), seeded)).toEqual([`4: ${slow}`]);
    expect(compile(block("define", wrong) + "override synth.a {\n  envelope = {}\n}\n", seeded)).toEqual([`4: ${slow}`]);
  });

  test("a wrong scalar of a named synth is an error on the override or replace, not on the define", () => {
    for (const keyword of ["override", "replace"]) {
      const { program } = compilerOf(`${defined}${keyword} synth.a {\n  shape = 3\n}\n`).compile({ textDocument: { uri: URI } });
      const lines = (program.diagnostics?.[URI] ?? []).filter(({ severity }) => severity === 1).map(({ range }) => range.start.line);
      expect(lines).toEqual([9]);
    }
  });

  test("a block that is applied again after a call is checked with the value it sets last", () => {
    const text = `function spoil(t)
  _G["attack"] = "slow"
  return t.volume
end
store attack = 0.1
${defined}store done = spoil(synth.a)
override synth.a {
  envelope = { attack = attack }
}
`;
    expect(compile(text)).toEqual([`14: ${slow}`]);
  });

  test("a named synth's override in another script is reported in that script", () => {
    const { program } = compilerOf(defined, 'override synth.a {\n  envelope = { attack = "slow" }\n}\n').compile({
      textDocument: { uri: URI },
    });
    expect(fieldProblems(program, SOUNDS)).toEqual([`0: ${slow}`]);
    expect(fieldProblems(program)).toEqual([]);
  });

  test("a wrong value inherited from a parent stays on the parent's block", () => {
    const parent = 'define synth.p {\n  envelope = { attack = "slow" }\n}\n';
    const child = "define synth.a as p {\n  volume = 0.5\n}\n";
    expect(compile(parent + child + "override synth.a {\n  volume = 0.2\n}\n")).toEqual([`4: ${slow}`]);
    expect(compile(parent + child + "replace synth.a {\n  volume = 0.2\n}\n")).toEqual([`4: ${slow}`]);
    expect(
      compile(`define synth.p {\n  volume = 0.1\n}\n${child}override synth.p {\n  envelope = { attack = "slow" }\n}\n`),
    ).toEqual([`10: ${slow}`]);
  });

  test.each([false, true])("an override of a built-in synth is checked, and one of an unknown synth is not (builtins seeded: %s)", (seeded) => {
    const override = (name: string) => `override synth.${name} {\n  envelope = { attack = "slow" }\n}\n`;
    expect(compile(override("typewriter"), seeded)).toEqual([`4: ${slow}`]);
    expect(compile(override("nope"), seeded)).toEqual([]);
  });

  test("two blocks with the same text are reported once, on the later one", () => {
    const block = 'override synth.a {\n  envelope = { attack = "slow" }\n}\n';
    expect(compile(defined + block + block)).toEqual([`11: ${slow}`]);
  });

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
    const calculated = (loud: string) => `store loud = ${loud}\noverride synth {\n  volume = loud\n}\n`;
    expect(compile(calculated("0.4 + 0.1"), seeded)).toEqual([]);
    expect(compile(calculated('"lo" .. "ud"'), seeded)).toEqual(["5: volume expects a finite number."]);
    expect(compile("override synth {\n  shape = 3\n}\n", seeded)).toEqual(["4: shape expects a string."]);
  });

  test.each([false, true])("an expression as a value is refused once, with no message about the field (builtins seeded: %s)", (seeded) => {
    for (const volume of ["loud + 0.1", '"lo" .. "ud"']) {
      const text = `store loud = 0.5\noverride synth {\n  volume = ${volume}\n}\n`;
      const { program } = compilerOf(text, undefined, seeded).compile({ textDocument: { uri: URI } });
      expect(problems(program)).toEqual([`6: ${REFUSED_VALUE}`]);
    }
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
      ['define synth.a {\n  volume = 0.5\n}\noverride synth.a {\n  envelope = { attack = "slow" }\n}\n', [`7: ${slow}`]],
      ['\ndefine synth.a {\n  volume = 0.5\n}\nreplace synth.a {\n  envelope = { attack = "slow" }\n}\n', [`8: ${slow}`]],
      ["define synth.a {\n  volume = 0.5\n}\noverride synth.a {\n  envelope = { attack = 0.1 }\n}\n", []],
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

  test("the inspector names a named synth's override as the source of an inherited error", () => {
    const compiler = compilerOf(
      `${defined}override synth.a {\n  envelope = { attack = "slow" }\n}\n\ndefine synth.coin as a {\n  volume = 0.5\n}\n`,
    );
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const inspect = (line: number) =>
      compiler.inspectSynth({ uri: URI, line }, [program], () => undefined).target?.diagnostic;
    expect(inspect(8)).toBe(slow);
    expect(inspect(12)).toMatch(/^Inherited synth a has an error in .* on line 9\. envelope\.attack expects a finite number\.$/);
  });

  test("the inspector names the block that set a synth's wrong value when another of its blocks is inspected", () => {
    const block = (header: string, attack: string) => `${header} {\n  envelope = { attack = ${attack} }\n}\n`;
    const inspect = (text: string, line: number, attack: unknown) => {
      const compiler = compilerOf(text);
      const { program } = compiler.compile({ textDocument: { uri: URI } });
      const resolved = { ...DEFAULT_OPTIONAL_DEFINITIONS.synth.$default, envelope: { attack } };
      return compiler.inspectSynth({ uri: URI, line }, [program], () => resolved).target?.diagnostic;
    };
    const wrongOverride = defined + block("override synth.a", '"slow"');
    expect(inspect(wrongOverride, 4, "slow")).toMatch(/^Synth a has an error in .* on line 9\. envelope\.attack expects a finite number\.$/);
    expect(inspect(wrongOverride, 8, "slow")).toBe(slow);
    const wrongDefine = block("define synth.a", '"slow"') + "override synth.a {\n  volume = 0.2\n}\n";
    expect(inspect(wrongDefine, 4, "slow")).toBe(slow);
    expect(inspect(wrongDefine, 7, "slow")).toMatch(/^Synth a has an error in .* on line 5\. envelope\.attack expects a finite number\.$/);
    const wrongParent = `${block("define synth.p", '"slow"')}define synth.a as p {\n  volume = 0.5\n}\noverride synth.a {\n  volume = 0.2\n}\n`;
    expect(inspect(wrongParent, 10, "slow")).toMatch(/^Inherited synth p has an error in .* on line 5\./);
  });
});
