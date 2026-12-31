import { describe, expect, test } from "vitest";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { testCompiler } from "../engineUnderTest";
import { runConformanceSource } from "./conformanceTestHarness";
import { coded, reportText } from "../reportText";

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
  const shown = (list: readonly SparkDiagnostic[] = []) =>
    list
      .filter((d) => d.severity! <= 2)
      .map((d) => ({ message: reportText(d), data: d.data }));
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

describe("a function of helpers.sdm", () => {
  test.for(["helpers", '"helpers"', "helpers.sdm", '"helpers.sdm"', "'./helpers.sdm'"])(
    "runs through run %s",
    (operand, context) => {
      const files = {
        "main.sd": mainRunning(operand, "  & harness_record(double(21))\n"),
        "helpers.sdm": DOUBLE,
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

  test.each([
    ["helpers.luau", coded("unknown-run-name-with-matches", { name: "helpers.luau", matches: "'helpers'" }), "helpers"],
    ['"lib/helpers.luau"', coded("unknown-run-path-with-matches", { path: "lib/helpers.luau", matches: "'lib/helpers.sdm'" }), '"lib/helpers.sdm"'],
  ])("offer the .sdm file where the script names the .luau one: run %s", (operand, message, fixed) => {
    const { inMain } = compileProject({ "main.sd": mainRunning(operand), ...BOTH });
    expect(inMain.map((d) => [d.message, d.data.runFixes[0].newText])).toEqual([[message, fixed]]);
  });
});

describe("a project whose helpers file is a .luau file", () => {
  const BROKEN = "store ((( = %%%\nHello there.\n";
  const unread = (file = "helpers.luau", file_renamed = "helpers.sdm") => ({
    code: "unread-luau-file",
    severity: 1,
    data: { values: { file, file_renamed } },
  });

  test.each(["helpers", '"helpers"', '"helpers.luau"', "helpers.luau", '"helpers.sdm"', "helpers.sdm", "'./helpers'"])(
    "reports the file to rename on the operand, and nothing from inside it: run %s",
    (operand) => {
      const { program } = compileProject({ "main.sd": mainRunning(operand), "helpers.luau": BROKEN });
      const errors = Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) => list.map((d) => ({ uri, ...d })));
      expect(errors).toMatchObject([
        { uri: MAIN, ...unread(), range: { start: { line: 2, character: 6 }, end: { line: 2, character: 6 + operand.length } } },
      ]);
      expect(Object.keys(program.scripts)).not.toContain("inmemory:///helpers.luau");
    },
  );

  test.each([
    ["helpers", "lib/helpers.luau", "helpers.sdm"],
    ['"lib/helpers"', "lib/helpers.luau", "helpers.sdm"],
    ["helpers", "lib/helpers.v2.luau", "helpers.v2.sdm"],
  ])("names the file by its path in the project: run %s", (operand, path, renamed) => {
    const { program } = compileProject({ "main.sd": mainRunning(operand), [path]: BROKEN });
    expect(program.diagnostics?.[MAIN]).toMatchObject([unread(path, renamed)]);
  });

  test("says nothing of a .luau file no line runs, or of two that share a name", () => {
    const { program } = compileProject({
      "main.sd": "scene start\n  Hello.\nend\n",
      "a/helpers.luau": BROKEN,
      "b/helpers.luau": BROKEN,
    });
    expect(Object.values(program.diagnostics ?? {}).flat()).toEqual([]);
  });

  test("reports the name as missing where the .luau file belongs to another project", () => {
    const { inMain } = compileProject({
      "main.sd": mainRunning("helpers"),
      "other/main.sd": "scene start\n  done\nend\n",
      "other/helpers.luau": BROKEN,
    });
    expect(inMain.map(({ message }) => message)).toEqual([coded("unknown-run-name", { name: "helpers" })]);
  });

  test("follows the file as it is added and renamed", () => {
    const compiler = testCompiler();
    const fileOf = (path: string, type: string, text?: string) =>
      ({ uri: `inmemory:///${path}`, type, name: path.split(".")[0]!, ext: path.split(".")[1]!, text, version: 1, languageId: "sparkdown" }) as never;
    const codes = () =>
      (compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? []).filter((d) => d.severity === 1).map((d) => d.code);
    compiler.configure({ files: [fileOf("main.sd", "script", mainRunning("helpers"))] });
    expect(codes()).toEqual(["unknown-run-name"]);
    compiler.addFile({ file: fileOf("helpers.luau", "") });
    expect(codes()).toEqual(["unread-luau-file"]);
    compiler.removeFile({ file: { uri: "inmemory:///helpers.luau" } });
    compiler.addFile({ file: fileOf("helpers.sdm", "script", "harness_record(1)\n") });
    expect(codes()).toEqual([]);
  });
});

describe("a module name the project cannot settle", () => {
  test("is settled by the one .sdm file, whatever .luau file another folder holds", () => {
    const { messages } = compileProject({
      "main.sd": mainRunning("helpers"),
      "a/helpers.luau": "harness_record(1)\n",
      "b/helpers.sdm": "harness_record(2)\n",
    });
    expect(messages).toEqual([]);
  });

  test("keeps the extension the script names in the paths it offers", () => {
    const { inMain } = compileProject({
      "main.sd": mainRunning("helpers.sdm"),
      "a/helpers.sdm": "harness_record(1)\n",
      "b/helpers.sdm": "harness_record(2)\n",
    });
    expect(inMain.map((d) => d.data)).toMatchObject([
      {
        runFixes: [
          { title: 'Use "a/helpers.sdm"', newText: '"a/helpers.sdm"' },
          { title: 'Use "b/helpers.sdm"', newText: '"b/helpers.sdm"' },
        ],
      },
    ]);
  });

  test.for([
    ['"Helpers"', coded("unknown-run-path-with-matches", { path: "Helpers.sdm", matches: "'helpers.sdm'" }), '"helpers"'],
    ['"helpers.SDM"', coded("unknown-run-path-with-matches", { path: "helpers.SDM", matches: "'helpers.sdm'" }), '"helpers.sdm"'],
    ['"helpers.luau"', coded("unknown-run-path-with-matches", { path: "helpers.luau", matches: "'helpers.sdm'" }), '"helpers.sdm"'],
    ["Helpers", coded("unknown-run-name-with-matches", { name: "Helpers", matches: "'helpers'" }), "helpers"],
    ["helpers.SDM", coded("unknown-run-name-with-matches", { name: "helpers.SDM", matches: "'helpers'" }), "helpers"],
    ["helpers.luau", coded("unknown-run-name-with-matches", { name: "helpers.luau", matches: "'helpers'" }), "helpers"],
  ])("offers the file that is there: run %s", ([operand, message, fixed], context) => {
    const { inMain } = compileProject({ "main.sd": mainRunning(operand!), "helpers.sdm": "harness_record(1)\n" });
    expect(inMain.map((d) => [d.message, d.data.runFixes[0].newText])).toEqual([[message, fixed]]);
    expect(played({ "main.sd": mainRunning(fixed!), "helpers.sdm": "harness_record(1)\n" }, context)).toEqual([1]);
  });
});

test("the error of a `require` call names the extension `run` reads", (context) => {
  const { errorMessages } = runConformanceSource('require("helpers")', context, "story");
  expect(errorMessages.join()).toContain('use `run "path"` for .sdm loading');
});
