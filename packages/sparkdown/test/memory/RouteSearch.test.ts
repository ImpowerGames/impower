import { describe, expect, test } from "vitest";
import type { Position, StopRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { lines, memoryStory, runText } from "./memoryRecordingHarness";

const ROUNDS = lines(
  "store gold = 2",
  "store rounds = 0",
  "",
  "scene start",
  "  label top",
  "  & rounds = rounds + 1",
  "  if gold > 1 then",
  "    Rich {rounds}.",
  "  else",
  "    Poor {rounds}.",
  "  end",
  "  if rounds < 2 then",
  "    -> top",
  "  end",
  "  choose",
  "    * [Left]",
  "      Went left.",
  "    * [Right]",
  "      Went right.",
  "  end",
  "  done",
  "end",
);

const SEARCH = { stopAtBeats: false, history: "skip" } as const;

const PAUSING = { ...SEARCH, decisions: "pause" } as const;

interface Sites {
  readonly rich: Position;
  readonly again: Position;
  readonly menu: Position;
  readonly right: Position;
}

const decisionOf = (stop: StopRecord): Extract<StopRecord, { kind: "decision" }> => {
  if (stop.kind !== "decision") {
    throw new Error(`The run stopped at a ${stop.kind}, not a decision.`);
  }
  return stop;
};

const exploreSites = (story: CorpusStory): Sites => {
  const rich = decisionOf(story.perform({ op: "run", options: PAUSING }).stop);
  story.perform({ op: "extendDecisions", verdicts: [{ kind: "condition", site: rich.site, value: true }] });
  const again = decisionOf(story.perform({ op: "run", options: PAUSING }).stop);
  story.perform({ op: "extendDecisions", verdicts: [{ kind: "condition", site: again.site, value: false }] });
  const menu = story.perform({ op: "run", options: PAUSING }).stop;
  if (menu.kind !== "choices") {
    throw new Error(`The run stopped at a ${menu.kind}, not the menu.`);
  }
  return { rich: rich.site, again: again.site, menu: menu.site, right: menu.choices[1]!.address };
};

describe("a route search", () => {
  test("pauses before a condition with no verdict, with its natural value", (context) => {
    const story = memoryStory(ROUNDS, context);
    const paused = story.perform({ op: "run", options: PAUSING });
    expect(paused.stop).toMatchObject({ kind: "decision", on: "jump", value: true, raised: [] });
    expect(paused.standing.status).toBe("paused");
    expect(paused.conditions).toEqual([]);
    const again = story.perform({ op: "run", options: PAUSING });
    expect(again.stop).toEqual(paused.stop);
  });

  test("goes on with verdicts added between runs, pausing only without one", (context) => {
    const story = memoryStory(ROUNDS, context);
    const rich = decisionOf(story.perform({ op: "run", options: PAUSING }).stop);
    story.perform({ op: "extendDecisions", verdicts: [{ kind: "condition", site: rich.site, value: false }] });
    const next = story.perform({ op: "run", options: PAUSING });
    expect(next.conditions).toEqual([{ site: rich.site, value: false }]);
    const again = decisionOf(next.stop);
    expect(again.site).not.toBe(rich.site);
    story.perform({
      op: "extendDecisions",
      verdicts: [
        { kind: "condition", site: again.site, value: true },
        { kind: "condition", site: rich.site, value: true },
      ],
    });
    const second = story.perform({ op: "run", options: PAUSING });
    expect(second.conditions).toEqual([
      { site: again.site, value: true },
      { site: rich.site, value: true },
    ]);
    expect(decisionOf(second.stop).site).toBe(again.site);
  });

  test("forces conditions in order per site, and a menu already showing", (context) => {
    const story = memoryStory(ROUNDS, context);
    story.perform({ op: "capture", kind: "keyframe", as: "top" });
    const sites = exploreSites(story);
    expect(story.perform({ op: "restore", snapshot: "top" })).toEqual({ op: "restore", ok: true });
    story.perform({
      op: "setDecisions",
      verdicts: [
        { kind: "condition", site: sites.rich, value: false },
        { kind: "condition", site: sites.again, value: true },
        { kind: "condition", site: sites.rich, value: true },
        { kind: "condition", site: sites.again, value: false },
      ],
    });
    const shown = story.perform({ op: "run", options: { ...SEARCH, decisions: "take" } });
    expect(shown.stop).toMatchObject({ kind: "choices", site: sites.menu });
    expect(shown.conditions).toEqual([
      { site: sites.rich, value: false },
      { site: sites.again, value: true },
      { site: sites.rich, value: true },
      { site: sites.again, value: false },
    ]);
    story.perform({ op: "extendDecisions", verdicts: [{ kind: "choice", site: sites.menu, choice: sites.right }] });
    const chose = story.perform({ op: "run", options: SEARCH });
    expect(chose.stop).toMatchObject({ kind: "chose", site: sites.menu, index: 1 });
    expect(chose.standing.status).toBe("ready");
    expect(runText(story)).toBe("Went right.");
  });

  test("replays a route with beats from a list set before the first run", (context) => {
    const story = memoryStory(ROUNDS, context);
    story.perform({ op: "capture", kind: "keyframe", as: "top" });
    const sites = exploreSites(story);
    story.perform({ op: "restore", snapshot: "top" });
    story.perform({
      op: "setDecisions",
      verdicts: [
        { kind: "condition", site: sites.rich, value: false },
        { kind: "condition", site: sites.again, value: true },
        { kind: "condition", site: sites.rich, value: true },
        { kind: "condition", site: sites.again, value: false },
        { kind: "choice", site: sites.menu, choice: sites.right },
      ],
    });
    expect(runText(story)).toBe("Poor 1.");
    expect(runText(story)).toBe("Rich 2.");
    expect(story.perform({ op: "run" }).stop).toMatchObject({ kind: "chose", index: 1 });
    expect(runText(story)).toBe("Went right.");
  });

  test("counts the verdicts taken at each site", (context) => {
    const story = memoryStory(ROUNDS, context);
    story.perform({ op: "capture", kind: "keyframe", as: "top" });
    const sites = exploreSites(story);
    story.perform({ op: "restore", snapshot: "top" });
    story.perform({
      op: "setDecisions",
      verdicts: [
        { kind: "condition", site: sites.rich, value: true },
        { kind: "condition", site: sites.again, value: true },
        { kind: "condition", site: sites.rich, value: false },
        { kind: "condition", site: sites.again, value: false },
        { kind: "choice", site: sites.menu, choice: sites.right },
      ],
    });
    expect(story.perform({ op: "decisionCursors" })).toEqual({ op: "decisionCursors", taken: 0, conditions: [], choices: [] });
    story.perform({ op: "run", options: SEARCH });
    const cursors = story.perform({ op: "decisionCursors" });
    expect(cursors.taken).toBe(5);
    expect(cursors.conditions).toEqual(
      [
        { site: sites.rich, taken: 2 },
        { site: sites.again, taken: 2 },
      ].sort((a, b) => (a.site < b.site ? -1 : 1)),
    );
    expect(cursors.choices).toEqual([{ site: sites.menu, taken: 1 }]);
  });

  test("gives equal states equal digests and different states different ones", (context) => {
    const story = memoryStory(ROUNDS, context);
    const rich = decisionOf(story.perform({ op: "run", options: PAUSING }).stop);
    story.perform({ op: "capture", kind: "keyframe", as: "paused" });
    const branch = (as: string): Position => {
      story.perform({ op: "restore", snapshot: "paused" });
      story.perform({ op: "extendDecisions", verdicts: [{ kind: "condition", site: rich.site, value: true }] });
      const again = decisionOf(story.perform({ op: "run", options: PAUSING }).stop);
      story.perform({ op: "capture", kind: "delta", as });
      return again.site;
    };
    branch("rich");
    const again = branch("rich-again");
    story.perform({ op: "extendDecisions", verdicts: [{ kind: "condition", site: again, value: true }] });
    story.perform({ op: "run", options: PAUSING });
    story.perform({ op: "capture", kind: "delta", as: "second-round" });
    const paused = story.perform({ op: "snapshotDigest", snapshot: "paused", as: "paused" }).digest;
    const rich1 = story.perform({ op: "snapshotDigest", snapshot: "rich", as: "rich" }).digest;
    const rich2 = story.perform({ op: "snapshotDigest", snapshot: "rich-again", as: "rich-again" }).digest;
    const second = story.perform({ op: "snapshotDigest", snapshot: "second-round", as: "second-round" }).digest;
    expect(rich2).toBe(rich1);
    expect(new Set([paused, rich1, second]).size).toBe(3);
    story.perform({ op: "releaseSnapshot", snapshot: "second-round" });
    expect(story.perform({ op: "snapshotDigest", snapshot: "second-round", as: "released" }).digest).toBeNull();
  });
});
