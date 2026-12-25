import { afterEach, describe, expect, test, vi } from "vitest";
import { AnalysisSession, currentCheckerDiagnostics, disposeAnalyses, URI, type Step } from "./analysisSession";

vi.setConfig({ testTimeout: 60000 });
afterEach(disposeAnalyses);

const STORY = `---
typecheck: strict
---

type Mood = "calm" | "angry"
local count: number = 0

define hero {
  name: string = 5
  mood: Mood = "sad"
}

define villain {
  mood: Mood = "calm"
  stats {
    ...: number
    strength = "x"
  }
}

define coin {
  worth = 1
}

scene alpha
  local label: string = count
  Alpha looks around.
end
`;

const HERO = [
  "8:17-8:18 TypeMismatch: Expected this to be 'string', but got 'number'",
  `9:15-9:20 TypeMismatch: Expected this to be '"angry" | "calm"', but got '"sad"'`,
];
const VILLAIN = "16:15-16:18 TypeMismatch: Expected this to be 'number', but got 'string'";
const SCENE = "25:24-25:29 TypeMismatch: Expected this to be 'string', but got 'number'";

function sameAsFresh(session: AnalysisSession, step: Step): string[] {
  expect(step.warm.diagnostics).toEqual(step.fresh.diagnostics);
  expect(step.warm.types).toEqual(step.fresh.types);
  const found = [...step.warm.diagnostics[URI]!].sort();
  expect([...currentCheckerDiagnostics(session.state)[URI]!].sort()).toEqual(found);
  return found;
}

const work = ({ checked, reused, sent }: Step) => ({ checked, reused, sent });

describe("a definition's annotations are one unit of the document (I-411)", () => {
  test("both checkers report the same mismatches, and nothing changed checks nothing", async () => {
    const session = await AnalysisSession.start(STORY);
    const idle = await session.step();
    expect(sameAsFresh(session, idle)).toEqual([...HERO, VILLAIN, SCENE].sort());
    expect(work(idle)).toEqual({ checked: 0, reused: 4, sent: 0 });
  });

  test("an edit in one definition checks that definition alone", async () => {
    const session = await AnalysisSession.start(STORY);
    const fixed = await session.edit("name: string = 5", 'name: string = "Ann"');
    expect(sameAsFresh(session, fixed)).toEqual([HERO[1], VILLAIN, SCENE].sort());
    expect(work(fixed)).toEqual({ checked: 1, reused: 3, sent: 1 });

    const plain = await session.edit("worth = 1", "worth = 2");
    sameAsFresh(session, plain);
    expect(work(plain)).toEqual({ checked: 0, reused: 4, sent: 0 });

    const story = await session.edit("  Alpha looks around.\n", "  Alpha looks around, then leaves.\n");
    sameAsFresh(session, story);
    expect(work(story)).toEqual({ checked: 0, reused: 4, sent: 0 });
  });

  test("an alias's change reaches the definitions that name it", async () => {
    const session = await AnalysisSession.start(STORY);
    const step = await session.edit('type Mood = "calm" | "angry"', 'type Mood = "sad" | "angry"');
    expect(sameAsFresh(session, step)).toEqual(
      [
        HERO[0],
        `13:15-13:21 TypeMismatch: Expected this to be '"angry" | "sad"', but got '"calm"'`,
        VILLAIN,
        SCENE,
      ].sort(),
    );
  });

  test("an annotation added and removed adds and removes its unit", async () => {
    const session = await AnalysisSession.start(STORY);
    const added = await session.edit("worth = 1", 'worth: string = 1');
    expect(sameAsFresh(session, added)).toContain("21:18-21:19 TypeMismatch: Expected this to be 'string', but got 'number'");
    expect(work(added)).toEqual({ checked: 1, reused: 4, sent: 1 });
    const removed = await session.edit("worth: string = 1", "worth = 1");
    expect(sameAsFresh(session, removed)).toEqual([...HERO, VILLAIN, SCENE].sort());
    expect(work(removed)).toEqual({ checked: 0, reused: 4, sent: 0 });
  });

  test("an edited annotation of a store reaches the definition that assigns it", async () => {
    const source =
      '---\ntypecheck: strict\n---\nstore hp = 1\ndefine hero {\n  hurt: any = function()\n    hp = "none"\n  end\n}\n\nscene start\n  A coin.\nend\n';
    const WRONG = "6:9-6:15 TypeMismatch: Expected this to be 'number', but got 'string'";
    const session = await AnalysisSession.start(source);
    sameAsFresh(session, await session.step());
    expect(sameAsFresh(session, await session.edit("store hp = 1", "store hp: number = 1"))).toEqual([WRONG]);
    expect(sameAsFresh(session, await session.edit("store hp: number = 1", "store hp: number | string = 1"))).toEqual([]);
    expect(sameAsFresh(session, await session.edit("store hp: number | string = 1", "store hp: number = 1"))).toEqual([WRONG]);
    const story = await session.edit("  A coin.", "  Two coins.");
    expect(sameAsFresh(session, story)).toEqual([WRONG]);
    expect(work(story).checked).toBe(0);
  });

  test("definitions on one line keep each its own mismatch through an edit elsewhere", async () => {
    const pair = 'define a { hp: number = "x" } define b { mp: string = 1 }\ndefine c { hp = 1 } define d { mp: string = 1 }\n\nscene start\n  A coin.\nend\n';
    const session = await AnalysisSession.start(pair);
    const found = [
      "0:24-0:27 TypeMismatch: Expected this to be 'number', but got 'string'",
      "0:54-0:55 TypeMismatch: Expected this to be 'string', but got 'number'",
      "1:44-1:45 TypeMismatch: Expected this to be 'string', but got 'number'",
    ];
    expect(sameAsFresh(session, await session.step())).toEqual(found);
    const step = await session.edit("  A coin.", "  Two coins.");
    expect(sameAsFresh(session, step)).toEqual(found);
    expect(work(step).checked).toBe(0);
  });

  test("definitions in functions keep their own mismatches through edits around them", async () => {
    const source =
      'function make(power: number)\n  local bonus = 2\n  define foe { hp: string = bonus }\n  return power\nend\n\nscene start\n  & local rate = "x"\n  & local function pay(sum: number)\n      define coin { worth: number = rate, of: string = sum }\n      return sum\n    end\n  & pay(make(1))\n  A coin.\nend\n';
    const session = await AnalysisSession.start(source);
    const inMake = "2:28-2:33 TypeMismatch: Expected this to be 'string', but got 'number'";
    const inPay = [
      "9:36-9:40 TypeMismatch: Expected this to be 'number', but got 'string'",
      "9:55-9:58 TypeMismatch: Expected this to be 'string', but got 'number'",
    ];
    expect(sameAsFresh(session, await session.step())).toEqual([inMake, ...inPay]);
    expect(sameAsFresh(session, await session.edit("local bonus = 2", 'local bonus = "two"'))).toEqual(inPay);
    const moved = await session.edit("function make", "\n\nfunction make");
    expect(sameAsFresh(session, moved)).toEqual(inPay.map((line) => line.replace(/(\d+):(?=\d+[- ])/g, (_, row) => `${Number(row) + 2}:`)).sort());
    const mended = await session.edit("worth: number = rate", "worth: string = rate");
    expect(sameAsFresh(session, mended)).toHaveLength(1);
  });

  test("a definition after a `return` reports its own mismatch alone", async () => {
    const source = 'function make()\n  return 1\n  define foe { hp: number = "x" }\nend\n\nscene start\n  & make()\n  A coin.\nend\n';
    const session = await AnalysisSession.start(source);
    const found = ["2:28-2:31 TypeMismatch: Expected this to be 'number', but got 'string'"];
    expect(sameAsFresh(session, await session.step())).toEqual(found);
    expect(sameAsFresh(session, await session.edit("return 1", "return"))).toEqual(found);
  });

  test("the file's mode turns the script's strict checks and the definitions' checks on and off", async () => {
    const session = await AnalysisSession.start(STORY);
    const nonstrict = await session.edit("typecheck: strict", "typecheck: nonstrict");
    expect(sameAsFresh(session, nonstrict)).toEqual([...HERO, VILLAIN].sort());
    const off = await session.edit("typecheck: nonstrict", "typecheck: nocheck");
    expect(sameAsFresh(session, off)).toEqual([]);
    const strict = await session.edit("typecheck: nocheck", "typecheck: strict");
    expect(sameAsFresh(session, strict)).toEqual([...HERO, VILLAIN, SCENE].sort());
  });
});
