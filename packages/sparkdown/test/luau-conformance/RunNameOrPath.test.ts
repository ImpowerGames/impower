import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { recordedStory, type RecordingContext } from "../corpus/recordedStory";
import { guideExamples } from "../compiler/guideExamples";
import { coded, reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";

function compileProject(files: Record<string, string>, uriPathsAsWritten?: boolean) {
  const compiler = testCompiler();
  compiler.configure({
    uriPathsAsWritten,
    files: Object.entries(files).map(([path, text]) => {
      const uri = `inmemory:///${path}`;
      const file = uri.split("/").pop()!;
      return {
        uri,
        type: "script",
        name: file.split(".")[0]!,
        ext: file.slice(file.lastIndexOf(".") + 1),
        text,
        version: 1,
        languageId: file.endsWith(".sdm") ? "luau" : "sparkdown",
      };
    }) as never,
  });
  const result = compiler.compile({ textDocument: { uri: MAIN } });
  const diagnostics = (uri: string) =>
    (result.program.diagnostics?.[uri] ?? []).filter((d) => d.severity! <= 2).map((d) => ({
      message: reportText(d),
      severity: d.severity,
      range: d.range,
    }));
  const errors = Object.values(result.program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map((d) => reportText(d));
  return { result, diagnostics, errors };
}

function recorded(chunks: unknown) {
  const story = testStory(chunks as never);
  story.stepLimit = 20000;
  const values: unknown[] = [];
  story.BindExternalFunction("harness_record", (v: unknown) => {
    values.push(v);
    return v;
  });
  story.ContinueMaximally();
  return values;
}

function recordedRun(files: Record<string, string>, context: RecordingContext) {
  const { story } = recordedStory(new Map(Object.entries(files)), "story", context);
  const values: unknown[] = [];
  story.BindExternalFunction("harness_record", (v: unknown) => {
    values.push(v);
    return v;
  });
  story.ContinueMaximally();
  return values;
}

const mainRunning = (operand: string) =>
  `external harness_record(v)\nscene start\n  run ${operand}\n  done\nend\n`;

const operandRange = (operand: string) => ({
  start: { line: 2, character: 6 },
  end: { line: 2, character: 6 + operand.length },
});

describe("run by name", () => {
  test.for(["helpers", "helpers.sdm"])(
    "runs the one helpers.sdm in the project wherever it lives: run %s",
    (operand, context) => {
      const files = {
        "main.sd": mainRunning(operand),
        "scripts/lib/helpers.sdm": "harness_record(42)\n",
      };
      const { errors } = compileProject(files);
      expect(errors).toEqual([]);
      expect(recordedRun(files, context)).toEqual([42]);
    },
  );

  test("finds a file by its name before the first dot", (context) => {
    const files = {
      "main.sd": mainRunning("helpers"),
      "lib/helpers.v2.sdm": "harness_record(2)\n",
    };
    const { errors } = compileProject(files);
    expect(errors).toEqual([]);
    expect(recordedRun(files, context)).toEqual([2]);
  });

  test("reports every candidate of a shared name, and warns on each file", (context) => {
    const files = {
      "main.sd": mainRunning("helpers"),
      "scripts/helpers.sdm": "harness_record(1)\n",
      "lib/helpers.sdm": "harness_record(2)\n",
    };
    const { result, diagnostics, errors } = compileProject(files);
    expect(diagnostics(MAIN)).toEqual([
      {
        message:
          coded("ambiguous-run-name", { name: "helpers", paths: "'lib/helpers.sdm'", path_last: "scripts/helpers.sdm" }),
        severity: 1,
        range: operandRange("helpers"),
      },
    ]);
    expect(errors).toHaveLength(1);
    for (const [file, other] of [
      ["lib/helpers.sdm", "scripts/helpers.sdm"],
      ["scripts/helpers.sdm", "lib/helpers.sdm"],
    ]) {
      const warnings = (result.program.diagnostics?.[`inmemory:///${file}`] ?? []).filter(
        (d) => d.severity === 2,
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.relatedInformation?.[0]?.location.uri).toBe(
        `inmemory:///${other}`,
      );
    }
    expect(recordedRun(files, context)).toEqual([]);
  });

  test("leaves out files outside the project", () => {
    const { result, errors } = compileProject({
      "main.sd": mainRunning("helpers"),
      "lib/helpers.sdm": "harness_record(1)\n",
      "other/main.sd": "scene start\n  done\nend\n",
      "other/helpers.sdm": "harness_record(2)\n",
      ".hidden/helpers.sdm": "harness_record(3)\n",
      "node_modules/helpers.sdm": "harness_record(4)\n",
    });
    expect(errors).toEqual([]);
    expect(recorded(result.program.chunks)).toEqual([1]);
  });

  test("reports a name no file has", () => {
    const { diagnostics } = compileProject({
      "main.sd": mainRunning("missing"),
      "lib/helpers.sdm": "harness_record(1)\n",
    });
    expect(diagnostics(MAIN)).toEqual([
      {
        message: coded("unknown-run-name", { name: "missing" }),
        severity: 1,
        range: operandRange("missing"),
      },
    ]);
  });

  test.for([
    ["Helpers", "'helpers'"],
    ["helpers.SDM", "'helpers'"],
  ])("says the spelling of a name that differs only by case: run %s", ([operand, meant], context) => {
    const files = {
      "main.sd": mainRunning(operand!),
      "lib/helpers.sdm": "harness_record(1)\n",
    };
    const { diagnostics } = compileProject(files);
    expect(diagnostics(MAIN)).toEqual([
      {
        message: coded("unknown-run-name-with-matches", { name: operand!, matches: meant! }),
        severity: 1,
        range: operandRange(operand!),
      },
    ]);
    expect(recordedRun(files, context)).toEqual([]);
  });

  test("lists every name that differs only by case", () => {
    const { diagnostics } = compileProject({
      "main.sd": mainRunning("Helpers"),
      "a/helpers.sdm": "harness_record(1)\n",
      "b/HELPERS.sdm": "harness_record(2)\n",
    });
    expect(diagnostics(MAIN).map((d) => d.message)).toEqual([
      coded("unknown-run-name-with-matches", { name: "Helpers", matches: "'helpers' or 'HELPERS'" }),
    ]);
  });

  test("offers each candidate's path relative to the script the run is in", () => {
    const CHAPTER = "inmemory:///chapters/chapter.sd";
    const { result, errors } = compileProject({
      "main.sd": "scene start\n  -> chapter\nend\n",
      "chapters/chapter.sd": "scene chapter\n  run util\n  done\nend\n",
      "lib/O'Brien/util.sdm": "harness_record(1)\n",
      "scripts/util.sdm": "harness_record(2)\n",
    });
    expect(errors).toEqual([
      coded("ambiguous-run-name", { name: "util", paths: "'lib/O'Brien/util.sdm'", path_last: "scripts/util.sdm" }),
    ]);
    const [diagnostic] = (result.program.diagnostics?.[CHAPTER] ?? []).filter(
      (d) => d.severity === 1,
    );
    expect(diagnostic!.range).toEqual({
      start: { line: 1, character: 6 },
      end: { line: 1, character: 10 },
    });
    expect(diagnostic!.data).toMatchObject({
      runFixes: [
        { title: `Use "../lib/O'Brien/util"`, newText: `"../lib/O'Brien/util"` },
        { title: 'Use "../scripts/util"', newText: '"../scripts/util"' },
      ],
    });
    for (const fix of diagnostic!.data.runFixes) {
      const fixed = compileProject({
        "main.sd": "scene start\n  -> chapter\nend\n",
        "chapters/chapter.sd": `scene chapter\n  run ${fix.newText}\n  done\nend\n`,
        "lib/O'Brien/util.sdm": "harness_record(1)\n",
        "scripts/util.sdm": "harness_record(2)\n",
      });
      expect(fixed.errors).toEqual([]);
    }
  });

  test.each([
    ["the web editor", "lib space/helpers.sdm", true, "lib space"],
    ["VS Code", "lib%20space/helpers.sdm", false, "lib space"],
    ["the web editor", "lib#one/helpers.sdm", true, "lib#one"],
    ["VS Code", "lib%23one/helpers.sdm", false, "lib#one"],
    ["the web editor", "lib%20space/helpers.sdm", true, "lib%20space"],
    ["VS Code", "lib%2520space/helpers.sdm", false, "lib%20space"],
  ])("offers and runs a candidate whose folder is unusual in %s: %s", (_, path, asWritten, folder) => {
    const files = {
      [path]: "harness_record(1)\n",
      "scripts/helpers.sdm": "harness_record(2)\n",
    };
    const ambiguous = compileProject(
      { "main.sd": mainRunning("helpers"), ...files },
      asWritten,
    );
    expect(ambiguous.errors).toEqual([
      coded("ambiguous-run-name", { name: "helpers", paths: `'${folder}/helpers.sdm'`, path_last: "scripts/helpers.sdm" }),
    ]);
    const [error] = (ambiguous.result.program.diagnostics?.[MAIN] ?? []).filter(
      (d) => d.severity === 1,
    );
    expect(error!.data.runFixes[0]).toEqual({
      title: `Use "${folder}/helpers"`,
      newText: `"${folder}/helpers"`,
    });
    const { result, errors } = compileProject(
      { "main.sd": mainRunning(`"${folder}/helpers"`), ...files },
      asWritten,
    );
    expect(errors).toEqual([]);
    expect(recorded(result.program.chunks)).toEqual([1]);
  });

  test.for([`"./lib/helpers`, `'helpers`])(
    "reports a quote the line never closes: run %s",
    (operand, context) => {
      const files = {
        "main.sd": mainRunning(operand),
        "lib/helpers.sdm": "harness_record(1)\n",
      };
      const { diagnostics } = compileProject(files);
      expect(diagnostics(MAIN)).toEqual([
        {
          message: coded("unclosed-run-quote", { path: operand, quote: operand[0]! }),
          severity: 1,
          range: operandRange(operand),
        },
      ]);
      expect(recordedRun(files, context)).toEqual([]);
    },
  );

  test("reports an unquoted path and asks for its quotes", (context) => {
    const files = {
      "main.sd": mainRunning("scripts/start"),
      "scripts/start.sdm": "harness_record(1)\n",
    };
    const { diagnostics } = compileProject(files);
    expect(diagnostics(MAIN)).toEqual([
      {
        message: coded("unquoted-run-path", { path: "scripts/start" }),
        severity: 1,
        range: operandRange("scripts/start"),
      },
    ]);
    expect(recordedRun(files, context)).toEqual([]);
  });
});

describe("run by quoted path", () => {
  test.for(['"./lib/helpers"', '"lib/helpers"', "'lib/helpers.sdm'"])(
    "resolves relative to the script: run %s",
    (operand, context) => {
      const files = {
        "main.sd": mainRunning(operand),
        "lib/helpers.sdm": "harness_record(1)\n",
        "scripts/helpers.sdm": "harness_record(2)\n",
      };
      const { errors } = compileProject(files);
      expect(errors).toEqual([]);
      expect(recordedRun(files, context)).toEqual([1]);
    },
  );

  test.for([
    ['"Helpers"', "Helpers.sdm", "helpers.sdm"],
    ['"helpers.SDM"', "helpers.SDM", "helpers.sdm"],
    ['"./Lib/helpers"', "./Lib/helpers.sdm", "./lib/helpers.sdm"],
  ])(
    "says the spelling of a path that differs only by case: run %s",
    ([operand, written, meant], context) => {
      const files: Record<string, string> = {
        "main.sd": mainRunning(operand!),
        "helpers.sdm": "harness_record(1)\n",
        "lib/helpers.sdm": "harness_record(2)\n",
      };
      const { diagnostics } = compileProject(files);
      expect(diagnostics(MAIN)).toEqual([
        {
          message: coded("unknown-run-path-with-matches", { path: written!, matches: `'${meant}'` }),
          severity: 1,
          range: operandRange(operand!),
        },
      ]);
      expect(recordedRun(files, context)).toEqual([]);
    },
  );

  test("says the spelling of a path into another project", (context) => {
    const files = {
      "other/main.sd": "scene start\n  done\nend\n",
      "other/helpers.sdm": "harness_record(1)\n",
    };
    const { result, diagnostics } = compileProject({
      "main.sd": mainRunning('"other/Helpers"'),
      ...files,
    });
    expect(diagnostics(MAIN).map((d) => d.message)).toEqual([
      coded("unknown-run-path-with-matches", { path: "other/Helpers.sdm", matches: "'other/helpers.sdm'" }),
    ]);
    const [error] = (result.program.diagnostics?.[MAIN] ?? []).filter((d) => d.severity === 1);
    expect(error!.data).toMatchObject({
      runFixes: [{ title: "Change to 'other/helpers'", newText: '"other/helpers"' }],
    });
    const fixedFiles = { "main.sd": mainRunning('"other/helpers"'), ...files };
    const fixed = compileProject(fixedFiles);
    expect(fixed.errors).toEqual([]);
    expect(recordedRun(fixedFiles, context)).toEqual([1]);
  });

  test("lists every path that differs only by case", () => {
    const { diagnostics } = compileProject({
      "main.sd": mainRunning('"Helpers"'),
      "helpers.sdm": "harness_record(1)\n",
      "HELPERS.sdm": "harness_record(2)\n",
    });
    expect(diagnostics(MAIN).map((d) => d.message)).toEqual([
      coded("unknown-run-path-with-matches", { path: "Helpers.sdm", matches: "'HELPERS.sdm' or 'helpers.sdm'" }),
    ]);
  });

  test("reports a path no file has, with no suggestion", () => {
    const { diagnostics } = compileProject({
      "main.sd": mainRunning('"missing"'),
      "helpers.sdm": "harness_record(1)\n",
    });
    expect(diagnostics(MAIN).map((d) => d.message)).toEqual([
      coded("unknown-run-path", { path: "missing.sdm" }),
    ]);
  });
});

test("the guide's example of both forms reports nothing", () => {
  const [example] = guideExamples("Structure.md").filter(({ code }) => /^run /m.test(code));
  const { errors } = compileProject({
    "main.sd": `${example!.code}\nscene start\n  done\nend\n`,
    "lib/helpers.sdm": "helped = 1\n",
  });
  expect(errors).toEqual([]);
});
