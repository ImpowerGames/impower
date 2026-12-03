import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";
import { caseFilesOf, listCases, readCase, writeCase, writeCaseFiles, type CaseRef } from "./caseFiles";
import { MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { announce, CaseRecorder, passedFinally, recordedStory, testUnrecordableReason, untrustedFile } from "./recordedStory";
import { replayCase } from "./replayCase";

const AREA = "corpus-recorder";
const FILE = "packages/sparkdown/test/corpus/corpusRecorder.test.ts";

const project = (...lines: string[]): Files => new Map([[MAIN_FILE, `${lines.join("\n")}\n`]]);

const GREETING = project("scene start", "  Hello.", "  World.", "end");

const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-recorder-"));
const recording = new CaseRecorder(corpusRoot);

const caseNamed = (name: string): CaseRef => ({ area: AREA, name });

const namesWritten = (): string[] => listCases(corpusRoot).map((ref) => ref.name);

const finishRecording = (): string[] => {
  announce(recording.finish());
  return namesWritten();
};

afterAll(() => {
  rmSync(corpusRoot, { recursive: true, force: true });
});

describe("which tests the recorder writes cases for", () => {
  test("writes a case only for a test whose final state is a pass and that is not expected to fail", () => {
    expect(passedFinally({ result: { state: "pass" } })).toBe(true);
    expect(passedFinally({ result: { state: "fail" } })).toBe(false);
    expect(passedFinally({ result: { state: "skip" } })).toBe(false);
    expect(passedFinally({ result: { state: "run" } })).toBe(false);
    expect(passedFinally({})).toBe(false);
    expect(passedFinally({ result: { state: "pass" }, fails: true })).toBe(false);
  });

  test("refuses every test of a file in which a test failed, and concurrent, retried and repeated tests", () => {
    const passing = { result: { state: "pass" } };
    expect(testUnrecordableReason(passing, false)).toBeNull();
    expect(testUnrecordableReason(passing, true)).toMatch(/a test of its file failed/);
    expect(testUnrecordableReason({ ...passing, concurrent: true }, false)).toMatch(/runs concurrently/);
    expect(testUnrecordableReason({ ...passing, retry: 2 }, false)).toMatch(/retried or repeated/);
    expect(testUnrecordableReason({ ...passing, repeats: 1 }, false)).toMatch(/retried or repeated/);
  });

  test("distrusts a file in which any test failed or is expected to fail, however deep in its suites", () => {
    const pass = { result: { state: "pass" } };
    expect(untrustedFile({ ...pass, tasks: [pass, { ...pass, tasks: [pass] }] })).toBe(false);
    expect(untrustedFile({ ...pass, tasks: [pass, { ...pass, tasks: [{ result: { state: "fail" } }] }] })).toBe(true);
    expect(untrustedFile({ ...pass, tasks: [{ ...pass, tasks: [{ ...pass, fails: true }] }] })).toBe(true);
    expect(untrustedFile({ ...pass, tasks: [{ result: { state: "skip" } }] })).toBe(false);
  });
});

describe("recording a case from a test", () => {
  test("a test that plays a story and then skips itself", (context) => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
    context.skip();
  });

  test("writes no case for a test whose final result is not a pass", () => {
    expect(finishRecording()).toEqual([]);
  });

  test("a test that makes a story and never plays it", () => {
    const { program } = recordedStory(GREETING, "story", recording);
    expect(program.compiled).toBeDefined();
  });

  test("writes no case for a story that was never played", () => {
    expect(finishRecording()).toEqual([]);
  });

  test("a test that plays a story and passes", () => {
    onTestFinished(() => {
      expect(namesWritten()).toEqual([]);
    });
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.ContinueMaximally()).toBe("Hello.\nWorld.\n");
    expect(story.canContinue).toBe(false);
  });

  test("writes the case of a test that passed once the test and its finished hooks are over, and the case replays", () => {
    expect(namesWritten()).toEqual([]);
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    expect(finishRecording()).toEqual([ref.name]);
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

  test("a test that plays two stories after making one it never plays", () => {
    recordedStory(GREETING, "story", recording);
    for (const lines of [["  First."], ["  Second."]]) {
      const { story } = recordedStory(project("scene start", ...lines, "end"), "story", recording);
      story.Continue();
    }
  });

  test("numbers the stories a test played by their place among the played ones", () => {
    const name = "a-test-that-plays-two-stories-after-making-one-it-never-plays";
    const names = finishRecording();
    expect(names).toContain(name);
    expect(names).toContain(`${name}-2`);
    expect(names).not.toContain(`${name}-3`);
    expect(readCase(corpusRoot, caseNamed(name)).expected.at(-1)).toMatchObject({
      stop: { beat: { text: "First.\n" } },
    });
    expect(readCase(corpusRoot, caseNamed(`${name}-2`)).expected.at(-1)).toMatchObject({
      stop: { beat: { text: "Second.\n" } },
    });
  });

  test("a test that saves one standing three times", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    story.Continue();
    const saves = [story.state.ToJson(), story.state.ToJson(), story.state.ToJson()];
    expect(new Set(saves).size).toBe(1);
    story.state.LoadJson(saves[2]!);
    expect(story.Continue()).toBe("World.\n");
  });

  test("names each save by its place among the test's saves", () => {
    finishRecording();
    const written = readCase(corpusRoot, caseNamed("a-test-that-saves-one-standing-three-times"));
    expect(written.steps.filter((step) => step.op === "toSave" || step.op === "loadSave")).toEqual([
      { op: "toSave", gameVersion: "", as: "save-1" },
      { op: "toSave", gameVersion: "", as: "save-2" },
      { op: "toSave", gameVersion: "", as: "save-3" },
      { op: "loadSave", save: "save-3" },
    ]);
  });

  test("refuses to replace a case that another test recorded", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    const held = readCase(corpusRoot, ref);
    const test = held.marks.recordedFrom!.test;
    const other: CorpusCase = {
      ...held,
      marks: { ...held.marks, recordedFrom: { file: "elsewhere/corpusRecorder.test.ts", test } },
    };
    expect(() => writeCase(corpusRoot, other)).toThrow(
      `${AREA}/${ref.name} is already the case of ${FILE} > ${test}, so another source cannot replace it.`,
    );
    expect(readCase(corpusRoot, ref)).toEqual(held);
  });

  test("refuses files it cannot write before it removes the case they would replace", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    const held = readCase(corpusRoot, ref);
    const files = new Map([["wrong//path.sd", "x\n"], ...caseFilesOf(held)]);
    expect(() => writeCaseFiles(corpusRoot, ref, files)).toThrow(/names a file wrong\/\/path\.sd/);
    expect(readCase(corpusRoot, ref)).toEqual(held);
    const inside = new Map([...caseFilesOf(held), ["case.json/note.txt", "x\n"]]);
    expect(() => writeCaseFiles(corpusRoot, ref, inside)).toThrow(/names a file case\.json\/note\.txt inside case\.json, which is a file/);
    const nested = new Map([...caseFilesOf(held), ["scenes.sd", "x\n"], ["scenes.sd/more.sd", "x\n"]]);
    expect(() => writeCaseFiles(corpusRoot, ref, nested)).toThrow(/names a file scenes\.sd\/more\.sd inside scenes\.sd, which is a file/);
    expect(readCase(corpusRoot, ref)).toEqual(held);
  });

  test("replaces a case it owns and leaves nothing but the case beside it", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    const held = readCase(corpusRoot, ref);
    const before = readdirSync(join(corpusRoot, "cases", AREA)).sort();
    writeCase(corpusRoot, { ...held, project: new Map([...held.project, ["notes.sd", "scene notes\nend\n"]]) });
    expect(readCase(corpusRoot, ref).project.get("notes.sd")).toBe("scene notes\nend\n");
    writeCase(corpusRoot, held);
    expect(readCase(corpusRoot, ref)).toEqual(held);
    expect(readdirSync(join(corpusRoot, "cases", AREA)).sort()).toEqual(before);
  });

  test("a test that is retried", { retry: 1 }, () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("Greets with a carriage return!", () => {
    const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\r\n  Hello.\r\nend\r\n"]]), "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("Greets with a carriage return?", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("Plays a greeting!", { retry: 1 }, () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("Plays a greeting?", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test.concurrent("a test that runs concurrently", () => {
    const { story } = recordedStory(GREETING, "story", recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("writes no case for a retried or concurrent test, and says why", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const names = finishRecording();
      expect(names).not.toContain("a-test-that-is-retried");
      expect(names).not.toContain("a-test-that-runs-concurrently");
      expect(names).toContain("plays-a-greeting");
      expect(readCase(corpusRoot, caseNamed("greets-with-a-carriage-return")).marks.recordedFrom?.test).toBe(
        "recording a case from a test > Greets with a carriage return?",
      );
      expect(readCase(corpusRoot, caseNamed("plays-a-greeting")).marks.recordedFrom?.test).toBe(
        "recording a case from a test > Plays a greeting?",
      );
      expect(warned).toHaveBeenCalledWith(
        `corpus: ${AREA}/a-test-that-is-retried was not recorded, because it is retried or repeated, so its stories cannot be tied to the run that passed.`,
      );
      expect(warned).toHaveBeenCalledWith(
        `corpus: ${AREA}/a-test-that-runs-concurrently was not recorded, because it runs concurrently with other tests, so its stories cannot be told apart from theirs.`,
      );
    } finally {
      warned.mockRestore();
    }
  });
});

describe("recording a test's externals and what reaches the machine", () => {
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
    finishRecording();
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

  test("a test that binds its external again with another constant", () => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', '  Now {price("lamp")}.', "end"),
      "story",
      recording,
    );
    story.BindExternalFunction("price", () => 15);
    expect(story.Continue()).toBe("It costs 15.\n");
    story.BindExternalFunction("price", () => 16);
    expect(story.Continue()).toBe("Now 16.\n");
  });

  test("a test whose script reads the clock", () => {
    const { story } = recordedStory(
      project("function tick()", "  return os.clock()", "end", "scene start", "  Hello.", "end"),
      "story",
      recording,
    );
    expect(typeof story.EvaluateFunction("tick")).toBe("number");
  });

  test("a test whose script reads the clock while its VM is made", () => {
    const { story } = recordedStory(
      project("store stamp = os.time()", "scene start", "  Hello.", "end"),
      "story",
      recording,
    );
    expect(typeof story.variablesState["stamp"]).toBe("number");
  });

  test("a test whose VM returns half of a surrogate pair", () => {
    const { story } = recordedStory(
      project("function half()", '  return string.sub("\u{1F600}", 1, 1)', "end", "scene start", "  Hello.", "end"),
      "story",
      recording,
    );
    expect(story.EvaluateFunction("half")).toHaveLength(1);
  });

  test("a test whose source ends its lines with carriage returns", () => {
    const { story } = recordedStory(
      new Map([[MAIN_FILE, "scene start\r\n  Hello.\r\nend\r\n"]]),
      "story",
      recording,
    );
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("writes no case for those tests, and says why", () => {
    const names = finishRecording();
    const unrecorded: [string, string][] = [
      [
        "a-test-whose-external-computes-its-result",
        "its external double returns more than one value or a table, and a case holds an external as one constant",
      ],
      [
        "a-test-that-binds-its-external-again-with-another-constant",
        "its external price returns more than one value or a table, and a case holds an external as one constant",
      ],
      [
        "a-test-whose-script-reads-the-clock",
        "its script read the clock or the time zone, which reach the machine and not the case's host",
      ],
      [
        "a-test-whose-script-reads-the-clock-while-its-vm-is-made",
        "its script read the clock or the time zone, which reach the machine and not the case's host",
      ],
      [
        "a-test-whose-vm-returns-half-of-a-surrogate-pair",
        "the VM returned a string with a lone UTF-16 surrogate, which a case cannot carry",
      ],
      [
        "a-test-whose-source-ends-its-lines-with-carriage-returns",
        "its source main.sd holds a carriage return, and a case's files end their lines with line feeds alone",
      ],
    ];
    for (const [name, reason] of unrecorded) {
      expect(names).not.toContain(name);
      expect(warned).toHaveBeenCalledWith(`corpus: ${AREA}/${name} was not recorded, because ${reason}.`);
    }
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
    finishRecording();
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
    const player = new CasePlayer(new CaseProgram(before, edits));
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
