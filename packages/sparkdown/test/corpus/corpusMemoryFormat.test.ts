import { describe, expect, test } from "vitest";
import { caseFilesOf, listCases, parseCase, readCase } from "./caseFiles";
import type { CorpusCase, Files, StepRecord } from "./caseFormat";
import { checkedRecord, checkedSteps } from "./caseSchema";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT } from "./corpusRoot";
import { CorpusStory } from "./CorpusStory";
import { replayCase } from "./replayCase";

const REF = { area: "saves", name: "a-case" };

const CREATED = { op: "createVm", ok: true, diagnostics: [] };
const LOADED = {
  op: "loadSave",
  ok: true,
  report: { beat: 1, beats: 1, exact: true, warnings: [], chosen: null },
  chose: null,
  diagnostics: [],
};
const BEAT = (snapshot: string, decisions: string[] = []) => ({
  snapshot,
  waited: true,
  rewindFloor: false,
  decisionsFixed: false,
  decisions,
});

const filesOf = (steps: object[], records: object[], more: [string, string][] = []): Files =>
  new Map([
    ["main.sd", "scene start\nend\n"],
    ["case.json", '{ "area": "saves", "layer": "story" }\n'],
    ["steps.json", `${JSON.stringify(steps)}\n`],
    ["expected.jsonl", records.map((record) => `${JSON.stringify(record)}\n`).join("")],
    ...more,
  ]);

describe("the schema of the memory steps", () => {
  test("accepts each step of checkpoints, saves, save values and starting values", () => {
    checkedSteps(
      [
        { op: "createVm" },
        { op: "reseed", seed: 3 },
        { op: "start", target: { kind: "beginning" }, preset: { seed: 3, values: [{ key: "store:n", value: 1 }, { form: "once", value: 0 }] } },
        { op: "capture", kind: "keyframe", as: "one" },
        { op: "captureBeat", kind: "delta", as: "two" },
        { op: "restore", snapshot: "one" },
        { op: "restore", snapshot: "one", placement: "exact" },
        { op: "releaseSnapshot", snapshot: "one" },
        { op: "history", as: "h" },
        { op: "saveValues" },
        { op: "applySaveValues", changes: [{ key: "local:0:x", value: { entries: [{ key: "a", value: 1 }] } }] },
        { op: "loadSaveValues", save: "stored" },
        { op: "savedKey", key: "place:0:1:inmemory:///main.sd", as: "once" },
        { op: "placeSavedKey", form: "once" },
      ],
      "steps",
    );
  });

  test("refuses a snapshot kind, a placement or a change the format does not have", () => {
    expect(() => checkedSteps([{ op: "createVm" }, { op: "capture", kind: "full", as: "one" }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "reseed" }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "restore", snapshot: "one", placement: "nearby" }], "steps")).toThrow(/is not the steps/);
    expect(() =>
      checkedSteps([{ op: "createVm" }, { op: "applySaveValues", changes: [{ key: "seed", form: "once", value: 1 }] }], "steps"),
    ).toThrow(/is not the steps/);
  });

  test("accepts each record of those steps, and refuses one with a field the format does not give it", () => {
    for (const record of [
      { op: "reseed", ok: true },
      { op: "reseed", ok: false, failure: { kind: "touched" } },
      { op: "reseed", ok: false, failure: { kind: "drawn" } },
      { op: "start", ok: true, diagnostics: [], skipped: [{ key: "local:0:x", reason: "unknownKey" }, { form: "once", reason: "wrongType" }] },
      { op: "capture", snapshot: "one" },
      { op: "captureBeat", snapshot: "one" },
      { op: "restore", ok: true },
      { op: "restore", ok: false, failure: { kind: "staleSnapshot" } },
      { op: "restore", ok: false, failure: { kind: "unplaced", flow: null } },
      { op: "releaseSnapshot" },
      { op: "history", beats: [BEAT("h-1", ["main.sd:2:3"])] },
      {
        op: "saveValues",
        values: [{ key: "seed", value: 76 }],
        frames: [{ flow: "start", address: null, scopes: [[{ name: "x" }, { name: "y", value: 1 }]], scopeFlows: ["start"], links: [{ name: "z", frame: 0, scope: 1 }] }],
      },
      { op: "applySaveValues", skipped: [] },
      { op: "loadSaveValues", ok: true },
      { op: "loadSaveValues", ok: false, failure: { kind: "newerFormat", format: 4, message: "x" } },
      { op: "savedKey", found: false },
      { op: "placeSavedKey", key: null },
    ]) {
      checkedRecord(record, "record");
    }
    expect(() => checkedRecord({ op: "capture", snapshot: "one", id: 4 }, "record")).toThrow(/is not an expected record/);
    expect(() => checkedRecord({ op: "loadSaveValues", ok: false, failure: { kind: "unplaced", flow: null, message: "x" } }, "record")).toThrow(
      /is not an expected record/,
    );
  });
});

describe("reading a case with stored saves, snapshots and forms", () => {
  const STEPS = [
    { op: "createVm" },
    { op: "loadSave", save: "shipped" },
    { op: "captureBeat", kind: "keyframe", as: "one" },
    { op: "capture", kind: "keyframe", as: "again" },
    { op: "history", as: "h" },
    { op: "restore", snapshot: "h-2" },
    { op: "savedKey", key: "place:0:1:inmemory:///main.sd", as: "once" },
    { op: "applySaveValues", changes: [{ form: "once", value: 0 }] },
  ];
  const RECORDS = [
    CREATED,
    LOADED,
    { op: "captureBeat", snapshot: "one" },
    { op: "capture", snapshot: "one" },
    { op: "history", beats: [BEAT("one"), BEAT("h-2")] },
    { op: "restore", ok: true },
    { op: "savedKey", found: true },
    { op: "applySaveValues", skipped: [] },
  ];
  const SHIPPED: [string, string] = ["saves/shipped.json", '{ "engine": "program" }\n'];

  test("reads a case that follows every rule, and writes its stored saves back where it read them", () => {
    const read = parseCase(REF, filesOf(STEPS, RECORDS, [SHIPPED]));
    expect([...read.saves!]).toEqual([["shipped", '{ "engine": "program" }\n']]);
    expect([...read.project.keys()]).toEqual(["main.sd"]);
    expect(caseFilesOf(read).get("saves/shipped.json")).toBe(SHIPPED[1]);
  });

  test("refuses a stored save no step loads, one outside saves/<name>.json, and a written save that takes its name", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [SHIPPED]))).toThrow(
      "saves/a-case stores the save shipped, and no step loads it.",
    );
    expect(() => parseCase(REF, filesOf(STEPS, RECORDS, [SHIPPED, ["saves/old/shipped.json", "{}\n"]]))).toThrow(
      "saves/a-case/saves/old/shipped.json is not a stored save, a file saves/<name>.json.",
    );
    expect(() => parseCase(REF, filesOf(STEPS, RECORDS, [SHIPPED, ["saves/notes.txt", "x\n"]]))).toThrow(/is not a stored save/);
    expect(() =>
      parseCase(
        REF,
        filesOf([...STEPS, { op: "toSave", gameVersion: "", as: "shipped" }], [...RECORDS, { op: "toSave", ok: true }], [SHIPPED]),
      ),
    ).toThrow("Step 9 of saves/a-case names its save shipped, and the case stores a save of that name.");
    expect(() => parseCase(REF, filesOf(STEPS, RECORDS))).toThrow(
      "Step 2 of saves/a-case loads the save shipped, and no earlier step wrote it nor does the case store it.",
    );
  });

  test("refuses a snapshot name that is neither the one its step gives nor one an earlier record gave, and two steps that give one name", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "restore", snapshot: "one" }], [CREATED, { op: "restore", ok: true }]))).toThrow(
      "Step 2 of saves/a-case names the snapshot one, and no earlier record gave that name.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "capture", kind: "delta", as: "one" }], [CREATED, { op: "capture", snapshot: "two" }])),
    ).toThrow("Step 2 of saves/a-case names a snapshot two, which is neither the name the step gives nor one an earlier record gave.");
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "history", as: "h" }], [CREATED, { op: "history", beats: [BEAT("h-1"), BEAT("h-3")] }])),
    ).toThrow("Step 2 of saves/a-case names a snapshot h-3, which is neither the name the step gives nor one an earlier record gave.");
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "capture", kind: "delta", as: "one" }, { op: "captureBeat", kind: "delta", as: "one" }],
          [CREATED, { op: "capture", snapshot: "one" }, { op: "captureBeat", snapshot: "one" }],
        ),
      ),
    ).toThrow("Step 3 of saves/a-case names its snapshots one, and an earlier step took that name.");
  });

  test("refuses a form named before a savedKey step found it", () => {
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "savedKey", key: "place:9:9:inmemory:///main.sd", as: "once" }, { op: "placeSavedKey", form: "once" }],
          [CREATED, { op: "savedKey", found: false }, { op: "placeSavedKey", key: null }],
        ),
      ),
    ).toThrow("Step 3 of saves/a-case names the form once, and no earlier savedKey step found a key under that name.");
  });

  test("refuses a skipped value under a form its step makes no change under", () => {
    const found = [{ op: "savedKey", key: "place:0:1:inmemory:///main.sd", as: "once" }];
    const foundRecord = [{ op: "savedKey", found: true }];
    const apply = (form: string) => ({ op: "applySaveValues", changes: [{ form, value: "x" }] });
    expect(
      parseCase(REF, filesOf([{ op: "createVm" }, ...found, apply("once")], [CREATED, ...foundRecord, { op: "applySaveValues", skipped: [{ form: "once", reason: "wrongType" }] }]))
        .steps,
    ).toHaveLength(3);
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "applySaveValues", changes: [{ key: "seed", value: "x" }] }],
          [CREATED, { op: "applySaveValues", skipped: [{ form: "ghost", reason: "wrongType" }] }],
        ),
      ),
    ).toThrow("saves/a-case/expected.jsonl line 2 skips a change under the form ghost, and step 2 makes no change under it.");
  });

  test("refuses save values listed out of the order of their keys, or twice", () => {
    const values = (keys: string[]) => ({ op: "saveValues", values: keys.map((key) => ({ key, value: 1 })), frames: [] });
    expect(parseCase(REF, filesOf([{ op: "createVm" }, { op: "saveValues" }], [CREATED, values(["seed", "store:n"])])).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "saveValues" }], [CREATED, values(["store:n", "seed"])]))).toThrow(
      "saves/a-case/expected.jsonl line 2 lists the save value seed after store:n, and a record lists save values once each in the order of their keys.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "saveValues" }], [CREATED, values(["seed", "seed"])]))).toThrow(
      /lists the save value seed after seed/,
    );
  });

  test("refuses, when played, a step that names one key both by two forms", () => {
    const player = new CasePlayer(
      new CaseProgram(new Map([["main.sd", "scene start\n  choose\n    * [Once]\n      Took.\n  end\nend\n"]])),
    );
    player.play({ op: "createVm" });
    for (const as of ["first", "second"]) {
      expect(player.play({ op: "savedKey", key: "place:0:2:inmemory:///main.sd", as })).toEqual({ op: "savedKey", found: true });
    }
    expect(() =>
      player.play({ op: "applySaveValues", changes: [{ form: "first", value: 0 }, { form: "second", value: "x" }] }),
    ).toThrow("A step names one key as both form first and form second, and a case names each key of a step one way.");
  });

  test("refuses, when played, two snapshot steps that take one name, even when the second would return a known snapshot", () => {
    const player = new CasePlayer(new CaseProgram(new Map([["main.sd", "scene start\n  Hi.\n  Bye.\nend\n"]])));
    player.play({ op: "createVm" });
    player.play({ op: "run" });
    expect(player.play({ op: "captureBeat", kind: "keyframe", as: "beat" })).toEqual({ op: "captureBeat", snapshot: "beat" });
    expect(() => player.play({ op: "captureBeat", kind: "keyframe", as: "beat" })).toThrow(
      "Two capture, captureBeat or history steps of the case name their snapshots beat.",
    );
    player.play({ op: "history", as: "h" });
    expect(() => player.play({ op: "history", as: "h" })).toThrow(/name their snapshots h\./);
  });

  test("refuses a stored save under a name an earlier toSave step took", () => {
    const source = new Map([["main.sd", "scene start\n  Hi.\n  Bye.\nend\n"]]);
    const story = new CorpusStory(new CaseProgram(source), source);
    story.perform({ op: "createVm" });
    story.perform({ op: "run" });
    expect(story.perform({ op: "toSave", gameVersion: "", as: "written" })).toEqual({ op: "toSave", ok: true });
    expect(() => story.store("written", "{}")).toThrow("The story already stores a save named written, or a toSave step took that name.");
  });

  test("keeps a literal table's partial mark through the schema", () => {
    checkedRecord(
      { op: "saveValues", values: [{ key: "store:t", value: { entries: [{ key: "a", value: 1 }], partial: true } }], frames: [] },
      "record",
    );
    expect(() =>
      checkedRecord({ op: "saveValues", values: [{ key: "store:t", value: { entries: [], partial: false } }], frames: [] }, "record"),
    ).toThrow(/is not an expected record/);
  });

  test("holds a start's diagnostics and skipped values exactly when the start has a preset", () => {
    const preset = { op: "start", target: { kind: "beginning" }, preset: { seed: 1, values: [] } };
    const plain = { op: "start", target: { kind: "beginning" } };
    const withValues = { op: "start", ok: true, diagnostics: [], skipped: [] };
    expect(parseCase(REF, filesOf([{ op: "createVm" }, preset], [CREATED, withValues])).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, preset], [CREATED, { op: "start", ok: true }]))).toThrow(
      "saves/a-case/expected.jsonl line 2 lacks the diagnostics and skipped values of a start with a preset.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, plain], [CREATED, withValues]))).toThrow(
      "saves/a-case/expected.jsonl line 2 holds the diagnostics and skipped values of a start without a preset.",
    );
  });

  test("refuses a decision placed in a file the project does not hold", () => {
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "history", as: "h" }], [CREATED, { op: "history", beats: [BEAT("h-1", ["other.sd:1:1"])] }])),
    ).toThrow("saves/a-case/expected.jsonl line 2 places decisions at other.sd:1:1, and the project holds no other.sd.");
  });
});

describe("a case that loads a stored save", () => {
  const shipped = listCases(CORPUS_ROOT).filter(
    (ref) => ref.area === "stored-saves" && ref.name.startsWith("loads-the-shipped-save-of-format-version-"),
  );

  test("is in the corpus for each shipped format version", () => {
    expect(shipped).toHaveLength(3);
  });

  const withFirstBeatAfterLoad = (recorded: CorpusCase): { changed: CorpusCase; step: number; shown: string } => {
    const loaded = recorded.steps.findIndex((step) => step.op === "loadSave");
    const run = recorded.steps.findIndex((step, index) => index > loaded && step.op === "run");
    const expected = JSON.parse(JSON.stringify(recorded.expected)) as StepRecord[];
    const record = expected[run] as unknown as { stop: { beat: { parts: { text: string }[] } } };
    const shown = record.stop.beat.parts[0]!.text;
    record.stop.beat.parts[0]!.text = `${shown}!`;
    return { changed: { ...recorded, expected }, step: run + 1, shown };
  };

  for (const ref of shipped) {
    test(`${ref.name} replays, and fails when the first beat after the load differs by one record`, () => {
      const recorded = readCase(CORPUS_ROOT, ref);
      expect(recorded.saves?.size).toBe(1);
      replayCase(recorded);
      const { changed, step, shown } = withFirstBeatAfterLoad(recorded);
      expect(() => replayCase(changed)).toThrow(
        `differs at step ${step} (run), field stop.beat.parts[0].text: the case expects ${JSON.stringify(`${shown}!`)}, and the VM gave ${JSON.stringify(shown)}.`,
      );
    });
  }
});
