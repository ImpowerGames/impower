import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { listCases, readCase, writeCase, type CaseRef } from "./caseFiles";
import { MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { recordedStory, type Recording } from "./recordedStory";
import { replayCase } from "./replayCase";

const AREA = "corpus-recorder";
const FILE = "packages/sparkdown/test/corpus/corpusRecorder.test.ts";

const project = (...lines: string[]): Files => new Map([[MAIN_FILE, `${lines.join("\n")}\n`]]);

const GREETING = project("scene start", "  Hello.", "  World.", "end");

const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-recorder-"));
const recording: Recording = { corpusRoot };

const caseNamed = (name: string): CaseRef => ({ area: AREA, name });

const namesWritten = (): string[] => listCases(corpusRoot).map((ref) => ref.name);

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

describe("recording a case from a test", () => {
  test.fails("a test that plays a story and then fails", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Goodbye.\n");
  });

  test("writes no case for a test that failed", () => {
    expect(namesWritten()).toEqual([]);
  });

  test("a test that makes a story and never plays it", () => {
    const { program } = recordedStory(GREETING, "story", recording);
    expect(program.compiled).toBeDefined();
  });

  test("writes no case for a story that was never played", () => {
    expect(namesWritten()).toEqual([]);
  });

  test("a test that plays a story and passes", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.ContinueMaximally()).toBe("Hello.\nWorld.\n");
    expect(story.canContinue).toBe(false);
  });

  test("writes the case of a test that passed, named after the test, and the case replays", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    expect(listCases(corpusRoot)).toEqual([ref]);
    const written = readCase(corpusRoot, ref);
    expect(written.marks).toEqual({
      area: AREA,
      layer: "story",
      recordedFrom: {
        file: FILE,
        test: "recording a case from a test > a test that plays a story and passes",
      },
    });
    expect(written.project).toEqual(GREETING);
    expect(written.steps.map((step) => step.op)).toEqual(["createVm", "standing", "run", "run", "run"]);
    expect(written.expected.at(-1)).toMatchObject({ op: "run", stop: { kind: "ended", ending: "out" } });
    replayCase(written);
  });

  test("a test that plays two stories", () => {
    for (const lines of [["  First."], ["  Second."]]) {
      const { story } = recordedStory(project("scene start", ...lines, "end"), "story", recording);
      story.Continue();
    }
  });

  test("names the second story of a test after the test and its place in it", () => {
    expect(namesWritten()).toContain("a-test-that-plays-two-stories");
    const second = readCase(corpusRoot, caseNamed("a-test-that-plays-two-stories-2"));
    expect(second.expected.at(-1)).toMatchObject({ stop: { beat: { text: "Second.\n" } } });
  });
});

describe("recording a test's externals", () => {
  const warned = vi.spyOn(console, "warn");

  beforeAll(() => {
    warned.mockImplementation(() => {});
  });

  afterAll(() => {
    warned.mockRestore();
  });

  test("a test whose external returns one constant", () => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', "end"),
      "story",
      recording,
    );
    story.BindExternalFunction("price", () => 15);
    expect(story.Continue()).toBe("It costs 15.\n");
  });

  test("writes a constant external into the case's source as a function that returns it", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-returns-one-constant"));
    const source = written.project.get(MAIN_FILE)!;
    expect(source).toContain("function price(...)\n  return 15\nend");
    expect(source).not.toContain("external");
    replayCase(written);
  });

  test("a test whose external computes its result", () => {
    const { story } = recordedStory(
      project("external double(n)", "scene start", "  {double(2)} and {double(4)}.", "end"),
      "story",
      recording,
    );
    story.BindExternalFunction("double", (n: number) => n * 2);
    expect(story.Continue()).toBe("4 and 8.\n");
  });

  test("writes no case for an external that computes its result, and says why", () => {
    expect(namesWritten()).not.toContain("a-test-whose-external-computes-its-result");
    expect(warned).toHaveBeenCalledWith(
      `corpus: ${AREA}/a-test-whose-external-computes-its-result was not recorded, because its external double computes its result, and a case holds an external as one constant.`,
    );
  });
});

describe("the story object a recorded test drives", () => {
  test("a test that uses globals, a call, a start and a reset", () => {
    const { story } = recordedStory(
      project(
        "store count = 1",
        "function double(n) return n * 2 end",
        "scene start",
        "  Count {count}.",
        "end",
        "scene other",
        "  Other {count}.",
        "end",
      ),
      "story",
      recording,
    );
    expect(story.variablesState["count"]).toBe(1);
    story.variablesState["count"] = 5;
    expect(story.variablesState["missing"]).toBeNull();
    expect(story.EvaluateFunction("double", [4])).toBe(8);
    expect(story.Continue()).toBe("Count 5.\n");
    story.ChoosePathString("other");
    expect(story.Continue()).toBe("Other 5.\n");
    story.ResetState();
    expect(story.Continue()).toBe("Count 1.\n");
  });

  test("records each of those as a step of the surface, and the case replays", () => {
    const written = readCase(
      corpusRoot,
      caseNamed("a-test-that-uses-globals-a-call-a-start-and-a-reset"),
    );
    expect(written.steps).toEqual([
      { op: "createVm" },
      { op: "global", name: "count" },
      { op: "setGlobal", name: "count", value: 5 },
      { op: "global", name: "missing" },
      { op: "call", name: "double", args: [4] },
      { op: "standing" },
      { op: "run" },
      { op: "start", target: { kind: "flow", name: "other" } },
      { op: "standing" },
      { op: "run" },
      { op: "reset" },
      { op: "standing" },
      { op: "run" },
    ]);
    expect(written.expected[3]).toEqual({ op: "global", ok: false, failure: { kind: "unknownGlobal" } });
    expect(written.expected[4]).toMatchObject({ op: "call", ok: true, values: [8] });
    replayCase(written);
  });

  test("a story that raises an error throws when the test gave it no handler", () => {
    const { story } = recordedStory(
      project("scene start", '  & error("broken")', "end"),
      "story",
      null,
    );
    expect(() => story.Continue()).toThrow(/gave it no onError handler\. The first was: .*broken/);
  });

  test("a story hands what it raised to the test's handler, errors before warnings", () => {
    const { story } = recordedStory(
      project("scene start", '  & error("broken")', "end"),
      "story",
      null,
    );
    const raised: [string, number][] = [];
    story.onError = (message, type) => raised.push([message, type]);
    story.Continue();
    expect(raised).toHaveLength(1);
    expect(raised[0]![0]).toContain("broken");
    expect(raised[0]![1]).toBe(1);
  });

  test("refuses what the surface cannot do", () => {
    const { story } = recordedStory(GREETING, "story", null);
    expect(() => story.ChoosePathString("start", false)).toThrow(/empty call stack/);
    expect(() => story.EvaluateFunction("start", [], true)).toThrow(/discards the text/);
    expect(() => story.state.LoadJson("{}")).toThrow(/loads only a save it wrote/);
    expect(() => story.ChooseChoiceIndex(0)).toThrow("choice out of range");
  });
});

describe("a case with an edit step", () => {
  const before = project("store count = 1", "scene start", "  Count {count}.", "  Again.", "end");
  const after = project("store count = 1", "scene start", "  Count {count}.", "  Once more.", "end");
  const steps: Step[] = [
    { op: "createVm" },
    { op: "run" },
    { op: "setProgram", edit: "reworded" },
    { op: "run" },
    { op: "run" },
  ];

  test("applies the edited source as a program update, and round-trips through its files", () => {
    const edits = new Map([["reworded", after]]);
    const player = new CasePlayer(new CaseProgram(before), edits);
    const corpusCase: CorpusCase = {
      area: "edits",
      name: "a-reworded-line",
      marks: { area: "edits", layer: "story" },
      project: before,
      edits,
      steps,
      expected: steps.map((step) => player.play(step)),
    };
    expect(corpusCase.expected[2]).toEqual({
      op: "setProgram",
      ok: true,
      declarations: "carried",
      diagnostics: [],
    });
    expect(corpusCase.expected[4]).toMatchObject({ stop: { beat: { text: "Once more.\n" } } });
    writeCase(corpusRoot, corpusCase);
    const read = readCase(corpusRoot, corpusCase);
    expect(read).toEqual(corpusCase);
    replayCase(read);
  });
});
