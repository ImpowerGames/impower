import { plainText, type StoryPart } from "../../src/display/storyParts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from "vitest";
import { caseFilesOf, caseFolder, listCases, readCase, writeCase, writeCaseFiles, type CaseRef } from "./caseFiles";
import { MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { caseNameOfTest } from "./caseNames";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { REPO_ROOT } from "./corpusRoot";
import { runtimeRecorderFor } from "../runtime/runtimeRecordingHarness";
import {
  announce,
  CaseRecorder,
  ranToAPass,
  recordedStory,
  sharedRecorder,
  sharedTracks,
  testUnrecordableReason,
} from "./recordedStory";
import type { CorpusStory } from "./CorpusStory";
import { judgeCase } from "./recordCase";
import { sharedRecording } from "./recordedTests";
import { CaseMismatch, replayCase } from "./replayCase";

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
    expect(ranToAPass({ result: { state: "pass" } })).toBe(true);
    expect(ranToAPass({ result: { state: "fail" } })).toBe(false);
    expect(ranToAPass({ result: { state: "skip" } })).toBe(false);
    expect(ranToAPass({ result: { state: "run" } })).toBe(false);
    expect(ranToAPass({})).toBe(false);
    expect(testUnrecordableReason({ result: { state: "pass" } })).toBeNull();
    expect(testUnrecordableReason({ result: { state: "pass" }, fails: true })).toMatch(/^it is expected to fail/);
  });

  test("refuses a test that is retried or repeated, whose attempts all run as the same test", () => {
    const pass = { result: { state: "pass" } };
    expect(testUnrecordableReason(pass)).toBeNull();
    expect(testUnrecordableReason({ ...pass, retry: 1 })).toMatch(/retried or repeated/);
    expect(testUnrecordableReason({ ...pass, repeats: 1 })).toMatch(/retried or repeated/);
    expect(testUnrecordableReason({ result: { state: "pass", retryCount: 1 } })).toMatch(/retried or repeated/);
    expect(testUnrecordableReason({ ...pass, concurrent: true })).toMatch(/runs concurrently/);
    expect(testUnrecordableReason({ ...pass, suite: { suite: { concurrent: true } } })).toMatch(/runs concurrently/);
    expect(testUnrecordableReason({ ...pass, suite: { suite: {} } })).toBeNull();
  });
});

describe("recording a case from a test", () => {
  test("a test that makes a story and never plays it", (context) => {
    const { program } = recordedStory(GREETING, "story", context, recording);
    expect(program.compiled).toBeDefined();
  });

  test("writes no case for a story that was never played", () => {
    expect(finishRecording()).toEqual([]);
  });

  test("a test that plays a story and passes", (context) => {
    onTestFinished(() => {
      expect(namesWritten()).toEqual([]);
    });
    const { story } = recordedStory(GREETING, "story", context, recording);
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

  test("a test that plays two stories after making one it never plays", (context) => {
    recordedStory(GREETING, "story", context, recording);
    for (const lines of [["  First."], ["  Second."]]) {
      const { story } = recordedStory(project("scene start", ...lines, "end"), "story", context, recording);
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
      stop: { beat: { parts: [{ kind: "text", text: "First.\n" }] } },
    });
    expect(readCase(corpusRoot, caseNamed(`${name}-2`)).expected.at(-1)).toMatchObject({
      stop: { beat: { parts: [{ kind: "text", text: "Second.\n" }] } },
    });
  });

  test("a test that saves one standing three times", (context) => {
    const { story } = recordedStory(GREETING, "story", context, recording);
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

  test("refuses to write a case whose folder exists, whichever test recorded it", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    const held = readCase(corpusRoot, ref);
    const test = held.marks.recordedFrom!.test;
    const other: CorpusCase = {
      ...held,
      marks: { ...held.marks, recordedFrom: { file: "elsewhere/corpusRecorder.test.ts", test } },
    };
    const refusal = `${AREA}/${ref.name} already has ${caseFolder(corpusRoot, ref)}; delete that folder to write the case again.`;
    expect(() => writeCase(corpusRoot, other)).toThrow(refusal);
    expect(() => writeCase(corpusRoot, held)).toThrow(refusal);
    expect(readCase(corpusRoot, ref)).toEqual(held);
  });

  test("writes the case again once its folder is deleted", () => {
    const ref = caseNamed("a-test-that-plays-a-story-and-passes");
    const held = readCase(corpusRoot, ref);
    rmSync(caseFolder(corpusRoot, ref), { recursive: true });
    writeCase(corpusRoot, held);
    expect(readCase(corpusRoot, ref)).toEqual(held);
  });

  test("refuses files with paths a case cannot hold before it writes anything", () => {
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

  test("Greets with a carriage return!", (context) => {
    const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\r\n  Hello.\r\nend\r\n"]]), "story", context, recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("Greets with a carriage return?", (context) => {
    const { story } = recordedStory(GREETING, "story", context, recording);
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("plays a story another run already recorded under another name", (context) => {
    const held = readCase(corpusRoot, caseNamed("a-test-that-plays-a-story-and-passes"));
    writeCase(corpusRoot, {
      ...held,
      name: "recorded-under-another-name",
      marks: {
        ...held.marks,
        recordedFrom: { file: FILE, test: "recording a case from a test > plays a story another run already recorded under another name" },
      },
    });
    recordedStory(GREETING, "story", context, recording).story.Continue();
  });

  test("writes no case for a test the corpus already holds cases from", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const names = finishRecording();
      expect(names).toContain("recorded-under-another-name");
      expect(names).not.toContain("plays-a-story-another-run-already-recorded-under-another-name");
      expect(warned).toHaveBeenCalledWith(
        `corpus: ${AREA}/plays-a-story-another-run-already-recorded-under-another-name was not recorded: the corpus already holds ${AREA}/recorded-under-another-name recorded from this test; delete them to record it again.`,
      );
    } finally {
      warned.mockRestore();
    }
  });

  test("plays + once", (context) => {
    recordedStory(GREETING, "story", context, recording).story.Continue();
  });

  test("plays == once", (context) => {
    recordedStory(GREETING, "story", context, recording).story.Continue();
  });

  test("ends the name two recorded tests share in a hash of each one's full name", () => {
    const names = finishRecording().filter((name) => name.startsWith("plays-once")).sort();
    expect(names).toEqual([
      caseNameOfTest("plays + once", 1, "recording a case from a test > plays + once"),
      caseNameOfTest("plays == once", 1, "recording a case from a test > plays == once"),
    ].sort());
    expect(names.every((name) => /^plays-once-[0-9a-f]{8}$/.test(name))).toBe(true);
  });

  test("lets the test that is recorded keep a name an unrecordable story shares", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      finishRecording();
      expect(readCase(corpusRoot, caseNamed("greets-with-a-carriage-return")).marks.recordedFrom?.test).toBe(
        "recording a case from a test > Greets with a carriage return?",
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

  test("a test whose external returns one constant", (context) => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("price", () => 15);
    expect(story.Continue()).toBe("It costs 15.\n");
  });

  test("a test whose external hands back what the script gives it", (context) => {
    const { story } = recordedStory(
      project("external echo(value)", "scene start", "  Got {echo(2 + 3)}.", "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("echo", (value: unknown) => value);
    expect(story.Continue()).toBe("Got 5.\n");
  });

  test("a test whose external returns a string holding braces", (context) => {
    const { story } = recordedStory(
      project(
        "external shape()",
        "function matches()",
        "  return shape() == '{x {y} z}'",
        "end",
        "scene start",
        "  Matches {matches()}.",
        "end",
      ),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("shape", () => "{x {y} z}");
    expect(story.Continue()).toBe("Matches true.\n");
  });

  test("a test whose external is only told what happened", (context) => {
    const { story } = recordedStory(
      project(
        "external note(value, detail)",
        "function run()",
        '  note(1, "a")',
        "  note(math.huge)",
        '  note(1, "a")',
        "end",
        "scene start",
        "  & run()",
        "  Done.",
        "end",
      ),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("note", () => undefined);
    expect(story.Continue()).toBe("Done.\n");
  });

  test("a test with not-a-number, signed zeros and an uncalled external", (context) => {
    const { story } = recordedStory(
      project(
        "external note(value, detail)",
        "external unused(value)",
        "function run()",
        "  note(0/0, -math.huge)",
        "  note(-0)",
        "  note(0)",
        "end",
        "scene start",
        "  & run()",
        "  Done.",
        "end",
      ),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("note", () => undefined);
    story.BindExternalFunction("unused", () => undefined);
    expect(story.Continue()).toBe("Done.\n");
  });

  test("a test whose external is given a delete character", (context) => {
    const { story } = recordedStory(
      project("external note(value)", "scene start", '  & note("a\\127b")', "  Done.", "end"),
      "story",
      context,
      recording,
    );
    const given: unknown[] = [];
    story.BindExternalFunction("note", (value: unknown) => {
      given.push(value);
    });
    expect(story.Continue()).toBe("Done.\n");
    expect(given).toEqual(["a\x7fb"]);
  });

  test("writes a constant external into the case's source as a function that records each call and returns the constant", () => {
    finishRecording();
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-returns-one-constant"));
    const source = written.project.get(MAIN_FILE)!;
    expect(source).toContain(
      'function price(...)\n  if select("#", ...) == 1 and (select(1, ...)) == "lamp" then\n  end\n  return 15\nend',
    );
    expect(source).not.toContain("external");
    replayCase(written);
  });

  test("fails the replay of a case whose script gives its external another value than the recording", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-hands-back-what-the-script-gives-it"));
    expect(written.project.get(MAIN_FILE)!).toContain("(select(1, ...)) == 5 then");
    replayCase(written);
    const changed = { ...written, project: new Map([[MAIN_FILE, written.project.get(MAIN_FILE)!.replace("2 + 3", "2 + 4")]]) };
    expect(() => replayCase(changed)).toThrow(CaseMismatch);
  });

  test("fails the replay of a case whose script skips, adds or reorders a call of its external, or changes an argument", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-is-only-told-what-happened"));
    const source = written.project.get(MAIN_FILE)!;
    replayCase(written);
    const calls = '  note(1, "a")\n  note(math.huge)\n  note(1, "a")\n';
    expect(source).toContain(calls);
    for (const changedCalls of [
      '  note(1, "a")\n  note(math.huge)\n  do end\n',
      '  note(1, "a")\n  note(math.huge)\n  note(1, "a"); note(1, "a")\n',
      '  note(math.huge)\n  note(1, "a")\n  note(1, "a")\n',
      '  note(1, "b")\n  note(math.huge)\n  note(1, "a")\n',
      '  note(1, "a")\n  note(0)\n  note(1, "a")\n',
      '  note(1)\n  note(math.huge)\n  note(1, "a")\n',
    ]) {
      const changed = { ...written, project: new Map([[MAIN_FILE, source.replace(calls, changedCalls)]]) };
      expect(() => replayCase(changed), changedCalls).toThrow(CaseMismatch);
    }
    expect(source).toContain(
      'function note(...)\n  if select("#", ...) == 2 and (select(1, ...)) == 1 and (select(2, ...)) == "a" then\n  elseif select("#", ...) == 1 and (select(1, ...)) == 1/0 then\n  end\nend',
    );
  });

  test("fails the replay of a case whose script gives its external a number for not-a-number, a zero of the other sign or the other infinity, or calls an external its recording never called", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-with-not-a-number-signed-zeros-and-an-uncalled-external"));
    const source = written.project.get(MAIN_FILE)!;
    replayCase(written);
    const calls = "  note(0/0, -math.huge)\n  note(-0)\n  note(0)\n";
    expect(source).toContain(calls);
    for (const changedCalls of [
      "  note(1, -math.huge)\n  note(-0)\n  note(0)\n",
      "  note(0/0, math.huge)\n  note(-0)\n  note(0)\n",
      "  note(0/0, -math.huge)\n  note(0)\n  note(0)\n",
      "  note(0/0, -math.huge)\n  note(-0)\n  note(-0)\n",
      "  note(0/0, -math.huge)\n  note(0)\n  note(-0)\n",
      "  note(0/0, -math.huge); unused(1)\n  note(-0)\n  note(0)\n",
    ]) {
      const changed = { ...written, project: new Map([[MAIN_FILE, source.replace(calls, changedCalls)]]) };
      expect(() => replayCase(changed), changedCalls).toThrow(CaseMismatch);
    }
    expect(source).toContain(
      [
        "function note(...)",
        '  if select("#", ...) == 2 and (select(1, ...)) ~= (select(1, ...)) and (select(2, ...)) == -1/0 then',
        '  elseif select("#", ...) == 1 and (select(1, ...)) == 0 and 1 / (select(1, ...)) == -1/0 then',
        '  elseif select("#", ...) == 1 and (select(1, ...)) == 0 and 1 / (select(1, ...)) == 1/0 then',
        "  end",
        "end",
      ].join("\n"),
    );
    expect(source).toContain('function unused(...)\n  if select("#", ...) < 0 then\n  end\nend');
  });

  test("writes a string constant with a brace so that the case reads it as written", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-returns-a-string-holding-braces"));
    expect(written.project.get(MAIN_FILE)!).toContain('return "\\{x \\{y} z}"');
    replayCase(written);
  });

  test("writes a delete character in a string constant as an escape", () => {
    const written = readCase(corpusRoot, caseNamed("a-test-whose-external-is-given-a-delete-character"));
    const source = written.project.get(MAIN_FILE)!;
    expect(source).toContain('if select("#", ...) == 1 and (select(1, ...)) == "a\\127b" then');
    expect(source).not.toContain("\x7f");
    replayCase(written);
  });

  test("a test whose external computes its result", (context) => {
    const { story } = recordedStory(
      project("external double(n)", "scene start", "  {double(2)} and {double(4)}.", "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("double", (n: number) => n * 2);
    expect(story.Continue()).toBe("4 and 8.\n");
  });

  test("a test that binds its external again with another constant", (context) => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', '  Now {price("lamp")}.', "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("price", () => 15);
    expect(story.Continue()).toBe("It costs 15.\n");
    story.BindExternalFunction("price", () => 16);
    expect(story.Continue()).toBe("Now 16.\n");
  });

  test("a test whose external is given a table", (context) => {
    const { story } = recordedStory(
      project("external note(value)", "scene start", "  & note({})", "  Done.", "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("note", () => undefined);
    expect(story.Continue()).toBe("Done.\n");
  });

  test("a test that calls an external it never binds", (context) => {
    const { story } = recordedStory(
      project("external lost(value)", "scene start", "  & lost(1)", "  Done.", "end"),
      "story",
      context,
      recording,
    );
    const errors: string[] = [];
    story.onError = (message) => {
      errors.push(message);
    };
    story.Continue();
    expect(errors).not.toEqual([]);
  });

  test("refuses a story whose function for an external would not take the branch of a call its script makes", (context) => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', "end"),
      "story",
      context,
      null,
    );
    story.BindExternalFunction("price", () => 15);
    expect(story.Continue()).toBe("It costs 15.\n");
    const misrecorded = {
      sources: story.sources,
      edits: story.edits,
      storedSaves: story.storedSaves,
      steps: story.steps,
      records: story.records,
      externalResults: story.externalResults,
      externalCalls: new Map([["price", [["chair"]]]]),
    } as unknown as CorpusStory;
    const identity = { area: AREA, name: "misrecorded", layer: "story", recordedFrom: { file: FILE, test: "misrecorded" } } as const;
    expect(judgeCase(corpusRoot, misrecorded, identity)).toEqual({
      kind: "unrecordable",
      reason: "the function written for its external price chose other branches than its recorded calls: it recorded [false] for [true]",
    });
  });

  test("a test whose edit moves the function a case writes for its external", (context) => {
    const { story } = recordedStory(
      project("external price(item)", "scene start", '  It costs {price("lamp")}.', "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("price", () => 15);
    story.perform({ op: "createVm" });
    expect(
      story.edit(project("external price(item)", "scene start", '  It costs {price("lamp")}.', "  Again.", "end")),
    ).toMatchObject({ ok: true });
    expect(story.perform({ op: "run" })).toMatchObject({
      stop: {
        kind: "beat",
        beat: {
          parts: [
            { kind: "text", text: "It costs " },
            { kind: "value", text: "15" },
            { kind: "text", text: ".\n" },
          ],
        },
      },
    });
  });

  test("a test that gives its external half of a surrogate pair", (context) => {
    const { story } = recordedStory(
      project("external note(value)", "scene start", '  & note(string.sub("\u{1F600}", 1, 1))', "  Done.", "end"),
      "story",
      context,
      recording,
    );
    const given: unknown[] = [];
    story.BindExternalFunction("note", (value: unknown) => {
      given.push(value);
    });
    expect(story.Continue()).toBe("Done.\n");
    expect(given).toEqual(["\u{1F600}".slice(0, 1)]);
  });

  test("a test whose external returns half of a surrogate pair", (context) => {
    const { story } = recordedStory(
      project("external half()", "scene start", "  & half()", "  Done.", "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("half", () => "\u{1F600}".slice(0, 1));
    expect(story.Continue()).toBe("Done.\n");
  });

  test("a test that gives its external a byte and the character of the same code", (context) => {
    const { story } = recordedStory(
      project("external note(byte, character)", "scene start", '  & note(string.char(0xC2), "Â")', "  Done.", "end"),
      "story",
      context,
      recording,
    );
    const given: unknown[][] = [];
    story.BindExternalFunction("note", (byte: unknown, character: unknown) => {
      given.push([byte, character]);
    });
    expect(story.Continue()).toBe("Done.\n");
    expect(given).toEqual([["Â", "Â"]]);
  });

  test("a test whose external returns an accented character", (context) => {
    const { story } = recordedStory(
      project("external accented()", "scene start", "  & accented()", "  Done.", "end"),
      "story",
      context,
      recording,
    );
    story.BindExternalFunction("accented", () => "café");
    expect(story.Continue()).toBe("Done.\n");
  });

  test("a test whose script reads the clock", (context) => {
    const { story } = recordedStory(
      project("function tick()", "  return os.clock()", "end", "scene start", "  Hello.", "end"),
      "story",
      context,
      recording,
    );
    expect(typeof story.EvaluateFunction("tick")).toBe("number");
  });

  test("a test whose script reads the clock while its VM is made", (context) => {
    const { story } = recordedStory(
      project("store stamp = os.time()", "scene start", "  Hello.", "end"),
      "story",
      context,
      recording,
    );
    expect(typeof story.variablesState["stamp"]).toBe("number");
  });

  test("a test whose VM returns half of a surrogate pair", (context) => {
    const { story } = recordedStory(
      project("function half()", '  return string.sub("\u{1F600}", 1, 1)', "end", "scene start", "  Hello.", "end"),
      "story",
      context,
      recording,
    );
    expect(story.EvaluateFunction("half")).toHaveLength(1);
  });

  test("a test whose source ends its lines with carriage returns", (context) => {
    const { story } = recordedStory(
      new Map([[MAIN_FILE, "scene start\r\n  Hello.\r\nend\r\n"]]),
      "story",
      context,
      recording,
    );
    expect(story.Continue()).toBe("Hello.\n");
  });

  test("a test that plays a story with line feeds and one with carriage returns", (context) => {
    expect(recordedStory(GREETING, "story", context, recording).story.Continue()).toBe("Hello.\n");
    const { story } = recordedStory(new Map([[MAIN_FILE, "scene start\r\n  Hello.\r\nend\r\n"]]), "story", context, recording);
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
        "a-test-whose-external-is-given-a-table",
        "its external note is given a table or a function, and a case's function for an external compares each argument with a constant",
      ],
      [
        "a-test-that-calls-an-external-it-never-binds",
        "its externals, written as functions that check their calls, change what step 3 records at field diagnostics[0]",
      ],
      [
        "a-test-whose-edit-moves-the-function-a-case-writes-for-its-external",
        "an edit of its story moves the externals of main.sd, and a case reads each stub's conditions at one place",
      ],
      [
        "a-test-that-gives-its-external-half-of-a-surrogate-pair",
        "its external note is given or returns a string with a lone UTF-16 surrogate, which a case's function for it cannot hold",
      ],
      [
        "a-test-whose-external-returns-half-of-a-surrogate-pair",
        "its external half is given or returns a string with a lone UTF-16 surrogate, which a case's function for it cannot hold",
      ],
      [
        "a-test-that-gives-its-external-a-byte-and-the-character-of-the-same-code",
        "its external note is given or returns a string with a code unit from 0x80 to 0xFF, which the VM holds alike for a byte and a character, so a case's function for it cannot say which one Luau compares",
      ],
      [
        "a-test-whose-external-returns-an-accented-character",
        "its external accented is given or returns a string with a code unit from 0x80 to 0xFF, which the VM holds alike for a byte and a character, so a case's function for it cannot say which one Luau compares",
      ],
      [
        "a-test-whose-script-reads-the-clock",
        "its script read the clock or the time zone, or printed a table's identity, during a step or the creation of its VM",
      ],
      [
        "a-test-whose-script-reads-the-clock-while-its-vm-is-made",
        "its script read the clock or the time zone, or printed a table's identity, during a step or the creation of its VM",
      ],
      [
        "a-test-whose-vm-returns-half-of-a-surrogate-pair",
        "the VM returned a string with a lone UTF-16 surrogate, which a case cannot carry",
      ],
      [
        "a-test-whose-source-ends-its-lines-with-carriage-returns",
        "its source main.sd holds a carriage return, and a case's files end their lines with line feeds alone",
      ],
      [
        "a-test-that-plays-a-story-with-line-feeds-and-one-with-carriage-returns",
        `another story its test made cannot be recorded: ${AREA}/a-test-that-plays-a-story-with-line-feeds-and-one-with-carriage-returns-2`,
      ],
      [
        "a-test-that-plays-a-story-with-line-feeds-and-one-with-carriage-returns-2",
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
  test("a test that uses globals, a call, a start and a reset", (context) => {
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
      context,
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

  test("a story that raises an error throws when the test gave it no handler", (context) => {
    const { story } = recordedStory(
      project("scene start", '  & error("broken")', "end"),
      "story",
      context,
      null,
    );
    expect(() => story.Continue()).toThrow(/gave it no onError handler\. The first was: .*broken/);
  });

  test("a story hands what it raised to the test's handler, errors before warnings", (context) => {
    const { story } = recordedStory(
      project("scene start", '  & error("broken")', "end"),
      "story",
      context,
      null,
    );
    const raised: [string, number][] = [];
    story.onError = (message, type) => raised.push([message, type]);
    story.Continue();
    expect(raised).toHaveLength(1);
    expect(raised[0]![0]).toContain("broken");
    expect(raised[0]![1]).toBe(1);
  });

  test("records every story made outside the covered folders in a recording run, and none outside one", () => {
    expect(sharedTracks("packages/sparkdown/test/memory/Saves.test.ts", true)).toBe(true);
    expect(sharedTracks("packages/sparkdown/test/luau-conformance/typecheck/TypeInfer.test.ts", true)).toBe(true);
    expect(sharedTracks("packages/sparkdown/test/memory/Saves.test.ts", false)).toBe(false);
    expect(sharedTracks("packages/sparkdown/test/luau-conformance/typecheck/TypeInfer.test.ts", false)).toBe(false);
  });

  test("records every story made in a covered folder, of either layer, in every run", () => {
    expect(sharedTracks("packages/sparkdown/test/runtime/Choices.test.ts", false)).toBe(true);
    expect(sharedTracks("packages/sparkdown/test/luau-conformance/Strings.test.ts", false)).toBe(true);
    expect(sharedTracks("packages/sparkdown/test/display-transport/glueJoin.test.ts", false)).toBe(true);
  });

  test("records the runtime harness's stories in a covered folder, and leaves the runtime tests unrecorded when the packed-program tests play them again", (context) => {
    const at = (path: string): typeof context =>
      ({ ...context, task: { ...context.task, file: { ...context.task.file, filepath: join(REPO_ROOT, path) } } }) as unknown as typeof context;
    expect(runtimeRecorderFor(at("packages/sparkdown/test/runtime/Choices.test.ts"))).toBe(sharedRecorder);
    expect(runtimeRecorderFor(at("packages/sparkdown/test/compiler/gapSkip2055.test.ts"))).toBe(sharedRecorder);
    expect(runtimeRecorderFor(at("packages/sparkdown/test/program/packedRuntimeFixtures.1of2.test.ts"))).toBeNull();
    expect(runtimeRecorderFor(at("packages/sparkdown/test/memory/Saves.test.ts"))).toBeNull();
  });

  test("refuses what the surface cannot do", (context) => {
    const { story } = recordedStory(GREETING, "story", context, null);
    expect(() => story.ChoosePathString("start", false)).toThrow(/empty call stack/);
    expect(() => story.EvaluateFunction("start", [], true)).toThrow(/discards the text/);
    expect(() => story.ChooseChoiceIndex(0)).toThrow("choice out of range");
  });

  test("keeps a save another story wrote as a stored save, and loads it by that name", (context) => {
    const first = recordedStory(GREETING, "story", context, null).story;
    expect(first.Continue()).toBe("Hello.\n");
    const saved = first.state.toJson();
    const second = recordedStory(GREETING, "story", context, null).story;
    second.state.LoadJson(saved);
    second.state.LoadJson(saved);
    expect(second.storedSaves).toEqual(new Map([["stored-1", saved]]));
    expect(second.steps.filter((step) => step.op === "loadSave")).toEqual([
      { op: "loadSave", save: "stored-1" },
      { op: "loadSave", save: "stored-1" },
    ]);
    expect(second.Continue()).toBe("World.\n");
    expect(() => second.state.LoadJson("{}")).toThrow(/could not be loaded/);
    expect(second.storedSaves.get("stored-2")).toBe("{}");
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
    expect(corpusCase.expected[4]).toMatchObject({ stop: { beat: { parts: [{ kind: "text", text: "Once more.\n" }] } } });
    writeCase(corpusRoot, corpusCase);
    const read = readCase(corpusRoot, corpusCase);
    expect(read).toEqual(corpusCase);
    replayCase(read);
  });
});

describe("a recorded test that loads a save it stores and edits its project", () => {
  const greeting = (closing: string): Files =>
    project("scene start", "  Hello.", "  -> closing", "end", "scene closing", `  ${closing}`, "end");
  const BEFORE = greeting("Again.");
  const AFTER = greeting("Once more.");
  let written = "";

  test("a test that loads a save another story wrote and then edits its project", (context) => {
    const { story: writer } = recordedStory(BEFORE, "story", context, null);
    expect(writer.Continue()).toBe("Hello.\n");
    written = writer.state.ToJson();
    const { story } = recordedStory(BEFORE, "story", context, recording);
    story.perform({ op: "createVm" });
    const save = story.store("greeted", written);
    expect(story.perform({ op: "loadSave", save })).toMatchObject({ ok: true });
    expect(story.edit(AFTER)).toMatchObject({ ok: true });
    const shown: string[] = [];
    for (let record = story.perform({ op: "run" }); ; record = story.perform({ op: "run" })) {
      if (record.stop.kind !== "beat") {
        break;
      }
      shown.push(plainText(record.stop.beat.parts as unknown as StoryPart[]));
    }
    expect(shown).toContain("Once more.\n");
    expect(shown).not.toContain("Again.\n");
  });

  test("records the stored save and the edit in its case, and the case replays", () => {
    finishRecording();
    const recorded = readCase(corpusRoot, caseNamed("a-test-that-loads-a-save-another-story-wrote-and-then-edits-its-project"));
    expect(recorded.saves).toEqual(new Map([["greeted", written]]));
    expect(recorded.edits).toEqual(new Map([["edit-1", AFTER]]));
    expect(recorded.steps.slice(0, 3)).toEqual([
      { op: "createVm" },
      { op: "loadSave", save: "greeted" },
      { op: "setProgram", edit: "edit-1" },
    ]);
    replayCase(recorded);
  });
});

describe("a retried test", () => {
  const retriedRoot = mkdtempSync(join(tmpdir(), "corpus-retried-"));
  const retried = new CaseRecorder(retriedRoot);
  let attempt = 0;

  afterAll(() => {
    rmSync(retriedRoot, { recursive: true, force: true });
  });

  test("plays a story on each attempt and passes on its second", { retry: 1 }, (context) => {
    attempt += 1;
    recordedStory(GREETING, "story", context, retried).story.Continue();
    expect(attempt).toBe(2);
  });

  test("writes no case for either attempt, and says why", () => {
    const name = "plays-a-story-on-each-attempt-and-passes-on-its-second";
    const reason = testUnrecordableReason({ retry: 1 })!;
    expect(retried.finish()).toEqual([
      { kind: "unrecordable", id: `${AREA}/${name}`, reason },
      { kind: "unrecordable", id: `${AREA}/${name}-2`, reason },
    ]);
    expect(listCases(retriedRoot)).toEqual([]);
  });
});

describe("what a recorded story refuses", () => {
  test("refuses to set a member it does not have, whose effect the surface cannot carry", (context) => {
    const story: Record<string, unknown> = recordedStory(GREETING, "story", context, null).story as never;
    expect(() => {
      story["onExecute"] = () => {};
    }).toThrow(/has no onExecute/);
    expect(() => {
      (story["state"] as Record<string, unknown>)["PushToOutputStream"] = () => {};
    }).toThrow(TypeError);
    story["onError"] = () => {};
    story["collapseWhitespace"] = false;
    expect(story["collapseWhitespace"]).toBe(false);
  });

  test("refuses a step once it is sealed, and counts it as played outside its test", (context) => {
    const { story } = recordedStory(GREETING, "story", context, null);
    expect(story.Continue()).toBe("Hello.\n");
    story.seal();
    expect(() => story.Continue()).toThrow(/plays only while the test that made it runs/);
    expect(story.playedOutsideItsTest).toBe(true);
    expect(story.steps).toHaveLength(3);
  });

  test("hands the warnings its declarations raise to onError when it is made and reset, and throws them without one", (context) => {
    const warning = project(
      "function trigger()",
      '  display({text = "A", continues = true})',
      "  return 0",
      "end",
      "store a = trigger()",
      "scene start",
      "  Hello.",
      "end",
    );
    expect(() => recordedStory(warning, "story", context, null).story.Continue()).toThrow(/does not join it/);
    const { story } = recordedStory(warning, "story", context, null);
    const reported: string[] = [];
    story.onError = (message) => reported.push(message);
    expect(story.Continue()).toBe("Hello.\n");
    story.ResetState();
    expect(reported).toEqual([expect.stringContaining("does not join it"), expect.stringContaining("does not join it")]);
  });

  test("takes a creation option only before its first step", (context) => {
    const { story } = recordedStory(GREETING, "story", context, null);
    story.Continue();
    expect(() => {
      story.collapseWhitespace = false;
    }).toThrow(/before its first step/);
  });
});

describe("the shared recording of a test file", () => {
  test("stays the one recording after a test resets the modules", async () => {
    const shared = sharedRecording();
    expect(shared).not.toBeNull();
    vi.resetModules();
    const story = await import("./recordedStory");
    const tests = await import("./recordedTests");
    expect(story.sharedRecorder).toBe(sharedRecorder);
    expect(tests.sharedRecording()).toBe(shared);
  }, 60_000);
});
