import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";
import { compileTyped } from "../typecheck/compiledTypes";

vi.setConfig({ testTimeout: 240_000 });

const URI = "file:///project/main.sd";
const STORY = "scene start\n  Hi.\nend\n";
const KIND = "define gadget {\n  power = 0\n}\n";
const MISTYPED = "Expected this to be 'number', but got 'string'";
const TYPE_ERROR = /^(?:property-type|Cannot assign|Expected this to be) /;
const FORMS = ['"x"', "1", "true"];

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler;
};

const typeErrors = async (compiler: SparkdownCompiler, text: string) => {
  const lines = text.split("\n");
  const { program } = await compileTyped(compiler, URI);
  return (program.diagnostics?.[URI] ?? []).flatMap(({ code, message, data, range }) => {
    const value = reportText({ code, message, data });
    const { start, end } = range;
    return TYPE_ERROR.test(value)
      ? [{ message: value, line: start.line, text: lines[start.line]!.slice(start.character, end.character) }]
      : [];
  });
};

const reported = (text: string) => typeErrors(configured(text + STORY), text + STORY);

describe("a value's type error stands on the value that has the wrong type", () => {
  test("only the last of a key's two values is mistyped", async () => {
    expect(await reported(`${KIND}define gadget.mine {\n  power = 1\n  power = "x"\n}\n`)).toEqual([
      { message: MISTYPED, line: 5, text: '"x"' },
    ]);
  });

  test("only the first of a key's two values is mistyped", async () => {
    expect(await reported(`${KIND}define gadget.mine {\n  power = "x"\n  power = 1\n}\n`)).toEqual([
      { message: MISTYPED, line: 4, text: '"x"' },
    ]);
  });

  test("each of a key's mistyped values is named by its own type", async () => {
    expect(await reported(`${KIND}define gadget.mine {\n  power = ${FORMS.join("\n  power = ")}\n}\n`)).toEqual([
      { message: MISTYPED, line: 4, text: '"x"' },
      { message: "Expected this to be 'number', but got 'boolean'", line: 6, text: "true" },
    ]);
  });

  test("a value with no known type is not given the type of the value written before it", async () => {
    const text = `${KIND}define gadget.mine {\n  power = "x"\n  power = math.abs(1)\n}\n`;
    expect((await reported(text)).filter(({ line }) => line === 5)).toEqual([]);
  });

  test("two definitions of one name are each checked by their own value", async () => {
    const text = `${KIND}define gadget.mine {\n  power = 1\n}\ndefine gadget.mine {\n  power = "x"\n}\n`;
    expect(await reported(text)).toEqual([{ message: MISTYPED, line: 7, text: '"x"' }]);
  });

  test.each([
    ["first", "override", ['"x"', "2"], 7],
    ["last", "override", ["2", '"x"'], 8],
    ["first", "replace", ['"x"', "2"], 7],
    ["last", "replace", ["2", '"x"'], 8],
  ] as const)("the %s of a key's two values written in `%s` is mistyped", async (_, keyword, [first, last], line) => {
    const text = `${KIND}define gadget.mine {\n  power = 1\n}\n${keyword} gadget.mine {\n  power = ${first}\n  power = ${last}\n}\n`;
    expect(await reported(text)).toEqual([{ message: MISTYPED, line, text: '"x"' }]);
  });

  test("a variable's starting value gives the type of the value it is written as", async () => {
    const text = `store label = "x"\n${KIND}define gadget.mine {\n  power = 1\n  power = label\n}\n`;
    expect(await reported(text)).toEqual([{ message: MISTYPED, line: 6, text: "label" }]);
  });

  test("a kind that writes a default twice reports no type error on either", async () => {
    expect(await reported(`define gadget {\n  power = 0\n  power = "a"\n}\n`)).toEqual([]);
  });

  test("an edit to one of the two values moves the error with it", async () => {
    const before = `${KIND}define gadget.mine {\n  power = 1\n  power = "x"\n}\n${STORY}`;
    const compiler = configured(before);
    expect(await typeErrors(compiler, before)).toEqual([{ message: MISTYPED, line: 5, text: '"x"' }]);
    const edits = [
      { range: { start: { line: 5, character: 10 }, end: { line: 5, character: 13 } }, text: "2" },
      { range: { start: { line: 4, character: 10 }, end: { line: 4, character: 11 } }, text: '"y"' },
    ];
    compiler.updateDocument({ textDocument: { uri: URI, version: 2 }, contentChanges: edits } as never);
    const after = before.replace('"x"', "2").replace("power = 1", 'power = "y"');
    expect(await typeErrors(compiler, after)).toEqual([{ message: MISTYPED, line: 4, text: '"y"' }]);
  });
});

describe("a kind with a body of its own checks each value of a repeated key", () => {
  const REFUSED = coded("property-type", { type: "string", type_expected: "number" });
  const KNOWN = "override theme {\n  declare pace = 0\n}\n";

  test("only the mistyped value is reported", async () => {
    const text = `${KNOWN}define theme.mine {\n  pace = 1\n  pace = "x"\n}\n`;
    expect(await reported(text)).toEqual([{ message: REFUSED, line: 5, text: '"x"' }]);
  });

  test.each([
    ["before", ['"x"', "label"]],
    ["after", ["label", '"x"']],
  ])("a mistyped value written %s a variable is reported, and so is the variable's own", async (_, [first, last]) => {
    const text = `store label = "y"\n${KNOWN}define theme.mine {\n  pace = ${first}\n  pace = ${last}\n}\n`;
    expect(await reported(text)).toEqual([
      { message: REFUSED, line: 5, text: first },
      { message: REFUSED, line: 6, text: last },
    ]);
  });
});
