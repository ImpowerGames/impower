import { describe, expect, test } from "vitest";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { testCompiler } from "../engineUnderTest";

const MAIN = "inmemory:///main.sd";

function compileProject(files: Record<string, string>) {
  const compiler = testCompiler();
  compiler.configure({
    files: Object.entries(files).map(([path, text]) => {
      const file = path.split("/").pop()!;
      return {
        uri: `inmemory:///${path}`,
        type: "script",
        name: file.split(".")[0]!,
        ext: file.slice(file.lastIndexOf(".") + 1),
        text,
        version: 1,
        languageId: file.endsWith(".sd") ? "sparkdown" : "luau",
      };
    }) as never,
  });
  const { program } = compiler.compile({ textDocument: { uri: MAIN } });
  const shown = (list: { message: string | { value: string }; severity?: number; data?: any }[] = []) =>
    list
      .filter((d) => d.severity! <= 2)
      .map((d) => ({ message: typeof d.message === "string" ? d.message : d.message.value, data: d.data }));
  const messages = shown(Object.values(program.diagnostics ?? {}).flat()).map(({ message }) => message);
  return { program, messages, inMain: shown(program.diagnostics?.[MAIN]) };
}

const mainRunning = (operand: string, call = "") =>
  `external harness_record(v)\nscene start\n  run ${operand}\n${call}  done\nend\n`;

function played(files: Record<string, string>, context: RecordingContext) {
  expect(compileProject(files).messages).toEqual([]);
  const { story } = recordedStory(new Map(Object.entries(files)), "story", context);
  const values: unknown[] = [];
  story.BindExternalFunction("harness_record", (v: unknown) => {
    values.push(v);
    return v;
  });
  story.ContinueMaximally();
  return values;
}

const DOUBLE = "function double(n)\n  return n * 2\nend\n";

describe.each(["sdm", "luau"])("a function of helpers.%s", (extension) => {
  test.for(["helpers", '"helpers"', `helpers.${extension}`, `"helpers.${extension}"`, `'./helpers.${extension}'`])(
    "runs through run %s",
    (operand, context) => {
      const files = {
        "main.sd": mainRunning(operand, "  & harness_record(double(21))\n"),
        [`helpers.${extension}`]: DOUBLE,
      };
      expect(played(files, context)).toEqual([42]);
    },
  );
});

describe("a .sdm module", () => {
  test.for(["helpers", '"lib/helpers"', '"lib/helpers.sdm"'])("runs from a folder: run %s", (operand, context) => {
    expect(played({ "main.sd": mainRunning(operand), "lib/helpers.sdm": "harness_record(1)\n" }, context)).toEqual([1]);
  });

  test("is read as code from its first line", () => {
    const { program, messages } = compileProject({
      "main.sd": mainRunning("helpers"),
      "helpers.sdm": "local n = 1\nHello there.\n",
    });
    expect(messages.length).toBeGreaterThan(0);
    expect(program.diagnostics?.["inmemory:///helpers.sdm"]).toBeDefined();
  });
});

describe("helpers.sdm and helpers.luau in one folder", () => {
  const BOTH = { "lib/helpers.luau": "harness_record('luau')\n", "lib/helpers.sdm": "harness_record('sdm')\n" };

  test.for(["helpers", '"lib/helpers"', "helpers.sdm", '"lib/helpers.sdm"'])("run the .sdm file: run %s", (operand, context) => {
    expect(played({ "main.sd": mainRunning(operand), ...BOTH }, context)).toEqual(["sdm"]);
  });

  test.for(["helpers.luau", '"lib/helpers.luau"'])("run the .luau file where the script names it: run %s", (operand, context) => {
    expect(played({ "main.sd": mainRunning(operand), ...BOTH }, context)).toEqual(["luau"]);
  });
});

describe("a module name the project cannot settle", () => {
  test("lists a .sdm and a .luau file of two folders", () => {
    const { inMain } = compileProject({
      "main.sd": mainRunning("helpers"),
      "a/helpers.luau": "harness_record(1)\n",
      "b/helpers.sdm": "harness_record(2)\n",
    });
    expect(inMain.map((d) => [d.message, d.data])).toEqual([
      [
        "More than one Luau file in the project is named 'helpers': 'a/helpers.luau' and 'b/helpers.sdm'. Quote the path of the one to run.",
        {
          runFixes: [
            { title: 'Use "a/helpers"', newText: '"a/helpers"' },
            { title: 'Use "b/helpers"', newText: '"b/helpers"' },
          ],
        },
      ],
    ]);
  });

  test("keeps the extension the script names in the paths it offers", () => {
    const { inMain } = compileProject({
      "main.sd": mainRunning("helpers.luau"),
      "a/helpers.luau": "harness_record(1)\n",
      "a/helpers.sdm": "harness_record(2)\n",
      "b/helpers.luau": "harness_record(3)\n",
    });
    expect(inMain.map((d) => d.data)).toEqual([
      {
        runFixes: [
          { title: 'Use "a/helpers.luau"', newText: '"a/helpers.luau"' },
          { title: 'Use "b/helpers.luau"', newText: '"b/helpers.luau"' },
        ],
      },
    ]);
  });

  test.for([
    ['"Helpers"', "Could not find 'Helpers.luau' for 'run' statement. Did you mean 'helpers.sdm'?", '"helpers"'],
    ['"helpers.SDM"', "Could not find 'helpers.SDM' for 'run' statement. Did you mean 'helpers.sdm'?", '"helpers.sdm"'],
    ['"helpers.luau"', "Could not find 'helpers.luau' for 'run' statement. Did you mean 'helpers.sdm'?", '"helpers.sdm"'],
    ["Helpers", "Could not find a Luau file named 'Helpers' in the project. Did you mean 'helpers'?", "helpers"],
    ["helpers.SDM", "Could not find a Luau file named 'helpers.SDM' in the project. Did you mean 'helpers'?", "helpers"],
    ["helpers.luau", "Could not find a Luau file named 'helpers.luau' in the project. Did you mean 'helpers'?", "helpers"],
  ])("offers the file that is there: run %s", ([operand, message, fixed], context) => {
    const { inMain } = compileProject({ "main.sd": mainRunning(operand!), "helpers.sdm": "harness_record(1)\n" });
    expect(inMain.map((d) => [d.message, d.data.runFixes[0].newText])).toEqual([[message, fixed]]);
    expect(played({ "main.sd": mainRunning(fixed!), "helpers.sdm": "harness_record(1)\n" }, context)).toEqual([1]);
  });
});
