import { describe, expect, it } from "vitest";
import { errorsOf, programCompiler, recordedScript, scriptFiles, storyRun, type RecordingContext } from "./programHarness";

const ROOT = "file://proj/";
const MAIN = `${ROOT}main.sd`;
const HELPER = `${ROOT}helper.luau`;

const quiet = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const lines = (...text: string[]) => [...text, ""].join("\n");

const compile = (
  main: string,
  luau: Record<string, string> = { [HELPER]: 'trail = trail .. "H"' },
) =>
  quiet(() =>
    programCompiler(
      { [MAIN]: main },
      {
        files: [
          ...scriptFiles({ [MAIN]: main }),
          ...Object.entries(luau).map(([uri, text]) => ({
            uri,
            type: "script",
            name: uri.split("/").at(-1)!.split(".")[0]!,
            ext: "luau",
            text,
            version: 1,
            languageId: "luau",
          })),
        ] as never,
      },
    ).compile(MAIN),
  ).program;

const beatsOf = (context: RecordingContext, main: string, picks: number[] = []) => {
  const program = compile(main);
  expect(errorsOf(program)).toEqual([]);
  const story = recordedScript({ "inmemory:///main.sd": main, "inmemory:///helper.luau": 'trail = trail .. "H"' }, context);
  const run = quiet(() => storyRun(story, picks));
  expect(run.errors).toEqual([]);
  return run.beats.map((beat) => beat.text);
};

describe("a run line inside a block body of a scene", () => {
  it("runs the file where it stands in an if body and in a choice body", (context) => {
    expect(
      beatsOf(
        context,
        lines(
          'store trail = ""',
          "",
          "scene start",
          "  if true then",
          "    run helper",
          "  end",
          "  After if {trail}.",
          "  choose",
          "    + Pick",
          "      run helper",
          "      In choice {trail}.",
          "  end",
          "end",
        ),
        [0],
      ),
    ).toEqual(["After if H.\n", "Pick\n", "In choice HH.\n"]);
  });

  it("runs the file in the taken branch of an if, elseif and else, and not in a skipped one", (context) => {
    const branches = (taken: "elseif" | "else") =>
      beatsOf(
        context,
        lines(
          'store trail = ""',
          "",
          "scene start",
          "  if false then",
          "    run helper",
          `  elseif ${taken === "elseif"} then`,
          "    run helper",
          "    run helper",
          "  else",
          "    run helper",
          "  end",
          "  Trail {trail}.",
          "end",
        ),
      );
    expect(branches("elseif")).toEqual(["Trail HH.\n"]);
    expect(branches("else")).toEqual(["Trail H.\n"]);
  });

  it("runs the file as often as a loop body runs", (context) => {
    expect(
      beatsOf(
        context,
        lines(
          'store trail = ""',
          "",
          "scene start",
          "  for i = 1, 3 do",
          "    run helper",
          "  end",
          "  Trail {trail}.",
          "end",
        ),
      ),
    ).toEqual(["Trail HHH.\n"]);
  });

  it("runs the file in a choose block's then clause", (context) => {
    expect(
      beatsOf(
        context,
        lines(
          'store trail = ""',
          "",
          "scene start",
          "  choose",
          "    + Pick",
          "  then",
          "    run helper",
          "  end",
          "  Trail {trail}.",
          "end",
        ),
        [0],
      ),
    ).toEqual(["Pick\n", "Trail H.\n"]);
  });

  it("reports a run of a missing file at the line instead of showing it as text", () => {
    const program = compile(
      lines(
        'store trail = ""',
        "",
        "scene start",
        "  if true then",
        "    run missing",
        "  end",
        "  Trail {trail}.",
        "end",
      ),
    );
    const errors = errorsOf(program);
    expect(errors).toHaveLength(1);
    expect(errors[0]![0]).toBe(4);
    expect(errors[0]![1]).toMatch(/missing/);
  });

  it("reports a run of a name two files share at the line, naming both", () => {
    const program = compile(
      lines(
        'store trail = ""',
        "",
        "scene start",
        "  choose",
        "    + Pick",
        "      run helper",
        "  end",
        "  Trail {trail}.",
        "end",
      ),
      {
        [HELPER]: 'trail = trail .. "H"',
        [`${ROOT}lib/helper.luau`]: 'trail = trail .. "L"',
      },
    );
    const errors = errorsOf(program).filter(([, message]) => message.includes("lib/helper"));
    expect(errors).toHaveLength(1);
    expect(errors[0]![0]).toBe(5);
  });
});
