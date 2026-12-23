import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { wrapConformanceSource } from "../luau-conformance/conformanceWrapper";
import { loadOfficialLuauVm, type LuauVm } from "../luau-conformance/officialLuauVm";
import { listCases, readCase, readExemptions } from "./caseFiles";
import { MAIN_FILE, type CorpusCase, type Layer, type Step, type StepRecord } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { checkAgainstLuau, plainLuauOf } from "./luauOracleCheck";
import { CaseRecorder, recordedStory } from "./recordedStory";
import { replayCase, replayExemptedCase } from "./replayCase";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

const played = (snippet: string, layer: Layer = "luau"): CorpusCase => {
  const source = wrapConformanceSource(snippet);
  const player = new CasePlayer(new CaseProgram(new Map([[MAIN_FILE, source]])));
  const steps: Step[] = [{ op: "createVm" }, { op: "start", target: { kind: "beginning" } }];
  const expected: StepRecord[] = steps.map((step) => player.play(step));
  for (;;) {
    const step: Step = { op: "run" };
    const record = player.play(step);
    steps.push(step);
    expected.push(record);
    if (record.op !== "run" || record.stop.kind !== "beat") break;
  }
  return {
    area: "oracle-check",
    name: "snippet",
    marks: { area: "oracle-check", layer },
    project: new Map([[MAIN_FILE, source]]),
    edits: new Map(),
    steps,
    expected,
  };
};

describe("checking a plain-Luau case against the official Luau VM", () => {
  test("finds the snippet only in a Luau-layer case whose script is the conformance wrapper around it", () => {
    expect(plainLuauOf(played('print("a")'))).toBe('print("a")');
    expect(plainLuauOf(played('print("a")', "story"))).toBeNull();
    const edited = played('print("a")');
    expect(
      plainLuauOf({ ...edited, project: new Map([[MAIN_FILE, `${edited.project.get(MAIN_FILE)}\n`]]) }),
    ).toBeNull();
  });

  test("agrees with a case whose printed lines, completion and error are Luau's", () => {
    expect(checkAgainstLuau(played('print("a")\nprint(1 + 2)\nassert(true)'), vm)).toMatchObject({
      kind: "agrees",
      luau: { lines: ["a", "3"], completed: true, error: null },
    });
    expect(checkAgainstLuau(played('print("a")\nlocal t = nil\nprint(t.x)'), vm)).toMatchObject({
      kind: "agrees",
      luau: { lines: ["a"], completed: false, error: "attempt to index nil with 'x'" },
    });
  });

  test.runIf(OVER_TYPESCRIPT_VM)("restates a printed line as Luau prints it and names the first field that differs", () => {
    const recorded = played('print("one")\nprint("b", 2, nil)');
    const verdict = checkAgainstLuau(recorded, vm);
    expect(verdict.kind).toBe("differs");
    if (verdict.kind !== "differs") return;
    expect(verdict.vm.lines).toEqual(["one", "b 2 nil"]);
    expect(verdict.luau.lines).toEqual(["one", "b\t2\tnil"]);
    expect(verdict.step).toBe(4);
    expect(verdict.difference).toEqual({
      field: "stop.beat.display[0].text[0].text",
      expected: "b\t2\tnil",
      actual: "b 2 nil",
    });
    expect(verdict.expected[3]).toMatchObject({
      stop: {
        kind: "beat",
        beat: {
          parts: [{ kind: "text", text: "b\t2\tnil\n" }],
          display: [{ text: [{ kind: "text", text: "b\t2\tnil" }] }],
        },
      },
    });
    const restated = { ...recorded, expected: verdict.expected };
    expect(() => replayCase(restated)).toThrow(/differs at step 4 \(run\), field stop\.beat\.display\[0\]\.text\[0\]\.text/);
    replayExemptedCase(restated, { case: "snippet", step: 4, field: "stop.beat.display[0].text[0].text", reason: "r", ticket: "I-1" });
  });

  test.runIf(OVER_TYPESCRIPT_VM)("restates a printed line holding a backslash: the beat's parts read its escape, its display table keeps it", () => {
    const verdict = checkAgainstLuau(played('print("a\\\\b", 1)'), vm);
    expect(verdict).toMatchObject({ kind: "differs", luau: { lines: ["a\\b\t1"] }, vm: { lines: ["a\\b 1"] } });
    if (verdict.kind !== "differs") return;
    expect(verdict.expected[2]).toMatchObject({
      stop: {
        kind: "beat",
        beat: {
          parts: [{ kind: "text", text: "a\\b\t1\n" }],
          display: [{ text: [{ kind: "text", text: "a\\\\b\t1" }] }],
        },
      },
    });
  });

  test("reads a printed line holding a line feed as the one line the VM printed", () => {
    expect(checkAgainstLuau(played('print("a\\nb")\nprint("c")'), vm)).toMatchObject({
      kind: "agrees",
      luau: { lines: ["a\nb", "c"], completed: true, error: null },
    });
  });

  test.runIf(OVER_TYPESCRIPT_VM)("restates a printed line holding a line feed", () => {
    const verdict = checkAgainstLuau(played('print("a\\nb", 1)'), vm);
    expect(verdict).toMatchObject({ kind: "differs", luau: { lines: ["a\nb\t1"] }, vm: { lines: ["a\nb 1"] } });
    if (verdict.kind !== "differs") return;
    expect(verdict.expected[2]).toMatchObject({
      stop: { kind: "beat", beat: { parts: [{ kind: "text", text: "a\nb\t1\n" }] } },
    });
  });

  test.runIf(OVER_TYPESCRIPT_VM)("restates an error message as Luau raises it", () => {
    const recorded = played("utf8.char('x')");
    const verdict = checkAgainstLuau(recorded, vm);
    expect(verdict).toMatchObject({
      kind: "differs",
      step: 3,
      difference: {
        field: "diagnostics[0].message",
        expected: "invalid argument #1 to 'char' (number expected, got string)",
        actual: "utf8.char: number expected",
      },
    });
    if (verdict.kind !== "differs") return;
    replayExemptedCase(
      { ...recorded, expected: verdict.expected },
      { case: "snippet", step: 3, field: "diagnostics[0].message", reason: "r", ticket: "I-1" },
    );
  });

  test("refuses a case whose VM shows two prints as one beat, though the text is the same", () => {
    const recorded = played('print("a")\nprint("b")');
    const [first, second] = recorded.expected
      .map((record, index) => ({ record, index }))
      .filter(({ record }) => record.op === "run" && record.stop.kind === "beat")
      .map(({ index }) => index);
    const merged = recorded.expected[first!]!;
    if (merged.op !== "run" || merged.stop.kind !== "beat") throw new Error("expected a beat");
    const beat = {
      ...merged.stop.beat,
      parts: [{ kind: "text", text: "a\nb\n" }],
      display: [{ text: [{ kind: "text", text: "a\nb" }] }],
    };
    const expected = [...recorded.expected];
    expected[first!] = { ...merged, stop: { kind: "beat", beat } };
    expected.splice(second!, 1);
    const steps = [...recorded.steps];
    steps.splice(second!, 1);
    expect(checkAgainstLuau({ ...recorded, steps, expected }, vm)).toMatchObject({
      kind: "unrestatable",
      reason: "Luau prints 2 lines, and the VM prints 1",
    });
  });

  test.runIf(OVER_TYPESCRIPT_VM)("refuses to restate a case whose VM stops where Luau runs on", () => {
    expect(checkAgainstLuau(played('assert(#"é" == 2)\nprint("after")'), vm)).toMatchObject({
      kind: "unrestatable",
      reason: "Luau runs the snippet to its end, and the VM does not",
    });
  });

  test("leaves a story-layer case alone", () => {
    expect(checkAgainstLuau(played('print("b", 2)', "story"), vm)).toEqual({ kind: "not-plain-luau" });
  });
});

describe.runIf(OVER_TYPESCRIPT_VM)("recording a plain-Luau case", () => {
  const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-oracle-"));
  const withTicket = new CaseRecorder(corpusRoot);
  const withoutTicket = new CaseRecorder(corpusRoot);
  const withoutOracle = new CaseRecorder(corpusRoot);
  const withBadTicket = new CaseRecorder(corpusRoot);
  const siblingRefused = new CaseRecorder(corpusRoot);

  afterAll(() => {
    rmSync(corpusRoot, { recursive: true, force: true });
  });

  const play = (snippet: string, recorder: CaseRecorder, context: Parameters<typeof recordedStory>[2]) => {
    const { story } = recordedStory(new Map([[MAIN_FILE, wrapConformanceSource(snippet)]]), "luau", context, recorder);
    return story.ContinueMaximally();
  };

  test("a plain-Luau test whose print differs from Luau's", (context) => {
    expect(play('print("x", 1)', withTicket, context)).toContain("x 1");
  });

  test("a plain-Luau test that agrees with Luau", (context) => {
    expect(play('print("same")', withTicket, context)).toContain("same");
  });

  test("a plain-Luau test recorded with no ticket for its difference", (context) => {
    expect(play('print("y", 2)', withoutTicket, context)).toContain("y 2");
  });

  test("a plain-Luau test recorded with no oracle", (context) => {
    expect(play('print("z")', withoutOracle, context)).toContain("z");
  });

  test("a plain-Luau test recorded with a ticket an exemption cannot name", (context) => {
    expect(play('print("w", 3)', withBadTicket, context)).toContain("w 3");
  });

  test("a plain-Luau test whose second story differs from Luau with no ticket", (context) => {
    expect(play('print("v")', siblingRefused, context)).toContain("v");
    expect(play('print("u", 4)', siblingRefused, context)).toContain("u 4");
  });

  test("writes Luau's records and an exemption for a difference, and the case alone where the VM agrees", () => {
    withTicket.useOracle({ vm, ticket: "I-7" });
    const outcomes = withTicket.finish();
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["exempted", "written"]);
    const area = "luau-oracle-check";
    const differing = "a-plain-luau-test-whose-print-differs-from-luau-s";
    const exemption = readExemptions(corpusRoot).get(`${area}/${differing}`);
    expect(exemption).toMatchObject({ case: differing, field: "stop.beat.display[0].text[0].text", ticket: "I-7" });
    expect(exemption?.reason).toBe(
      `The TypeScript VM differs from Luau: at step ${exemption?.step}, field stop.beat.display[0].text[0].text, Luau gives "x\\t1" and the TypeScript VM gives "x 1".`,
    );
    const written = readCase(corpusRoot, { area, name: differing });
    expect(JSON.stringify(written.expected)).toContain('"parts":[{"kind":"text","text":"x\\t1\\n"}]');
    replayExemptedCase(written, exemption!);
    replayCase(readCase(corpusRoot, { area, name: "a-plain-luau-test-that-agrees-with-luau" }));
  });

  test("refuses a difference with no ticket to track it, and a plain-Luau case with no oracle to check it", () => {
    withoutTicket.useOracle({ vm, ticket: null });
    const [unticketed] = withoutTicket.finish();
    expect(unticketed).toMatchObject({ kind: "unrecordable" });
    expect(unticketed?.kind === "unrecordable" && unticketed.reason).toMatch(/SPARKDOWN_CORPUS_LUAU_TICKET/);
    const [unchecked] = withoutOracle.finish();
    expect(unchecked).toMatchObject({ kind: "unrecordable" });
    expect(unchecked?.kind === "unrecordable" && unchecked.reason).toMatch(/no oracle/);
    withBadTicket.useOracle({ vm, ticket: "3266" });
    const [misnamed] = withBadTicket.finish();
    expect(misnamed).toMatchObject({ kind: "unrecordable" });
    expect(misnamed?.kind === "unrecordable" && misnamed.reason).toMatch(/its exemption cannot be listed/);
    expect(listCases(corpusRoot).map((ref) => ref.name).sort()).toEqual([
      "a-plain-luau-test-that-agrees-with-luau",
      "a-plain-luau-test-whose-print-differs-from-luau-s",
    ]);
  });

  test("writes nothing for a test when the oracle refuses one of its stories", () => {
    siblingRefused.useOracle({ vm, ticket: null });
    const [agreeing, differing] = siblingRefused.finish();
    expect(differing).toMatchObject({ kind: "unrecordable" });
    expect(differing?.kind === "unrecordable" && differing.reason).toMatch(/SPARKDOWN_CORPUS_LUAU_TICKET/);
    expect(agreeing).toMatchObject({ kind: "unrecordable" });
    expect(agreeing?.kind === "unrecordable" && agreeing.reason).toBe(
      `another story its test made cannot be recorded: ${differing?.id}`,
    );
    expect(listCases(corpusRoot).map((ref) => ref.name).sort()).toEqual([
      "a-plain-luau-test-that-agrees-with-luau",
      "a-plain-luau-test-whose-print-differs-from-luau-s",
    ]);
  });
});

describe.runIf(OVER_TYPESCRIPT_VM)("recording several plain-Luau cases that differ from Luau", () => {
  const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-oracle-several-"));
  const first = new CaseRecorder(corpusRoot);
  const again = new CaseRecorder(corpusRoot);

  afterAll(() => {
    rmSync(corpusRoot, { recursive: true, force: true });
  });

  const play = (snippet: string, context: Parameters<typeof recordedStory>[2]) => {
    for (const recorder of [first, again]) {
      const { story } = recordedStory(new Map([[MAIN_FILE, wrapConformanceSource(snippet)]]), "luau", context, recorder);
      story.ContinueMaximally();
    }
  };

  test("a first test whose print differs from Luau's", (context) => {
    play('print("p", 5)', context);
  });

  test("a second test whose print differs from Luau's", (context) => {
    play('print("q", 6)', context);
  });

  test("lists an exemption for each case it records, and records none of them again", () => {
    first.useOracle({ vm, ticket: "I-7" });
    expect(first.finish().map((outcome) => outcome.kind)).toEqual(["exempted", "exempted"]);
    const area = "luau-oracle-check";
    expect([...readExemptions(corpusRoot).keys()].sort()).toEqual([
      `${area}/a-first-test-whose-print-differs-from-luau-s`,
      `${area}/a-second-test-whose-print-differs-from-luau-s`,
    ]);
    again.useOracle({ vm, ticket: "I-7" });
    expect(again.finish().map((outcome) => outcome.kind)).toEqual(["exists", "exists"]);
  });
});
