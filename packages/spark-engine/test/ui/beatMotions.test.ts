import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { WriteImageMessage } from "../../src/game/modules/ui/classes/messages/WriteImageMessage";
import { WriteTextMessage } from "../../src/game/modules/ui/classes/messages/WriteTextMessage";
import { BeatMotions } from "../../src/game/modules/ui/compose/BeatMotions";
import type { BeatWait, Composition } from "../../src/game/modules/ui/compose/Composition";
import type { Retirement } from "../../src/game/modules/ui/compose/Presence";
import type { OwnedMotion } from "../../src/game/modules/ui/types/OwnedMotion";

const NOW = 5000;
const LED = NOW + BEAT_LEAD_MS;

const elementOf = (id: string) => ({ id, name: id, children: [] }) as unknown as Element;

const answered = () => new Promise((resolve) => setImmediate(resolve));

const picture = (more: { reportsExit?: boolean } = {}) =>
  WriteImageMessage.type.request({ target: "portrait", instructions: [], instant: true, ...more });

function motionsOf() {
  const now = {
    composeBeats: true,
    moving: true,
    transitionsLayout: false,
    composing: false,
    bends: false,
    storyLag: 0,
    settledStoryLag: 0,
    time: NOW,
    gone: new Set<Element>(),
    retiring: [] as Retirement[],
  };
  const log: string[] = [];
  const sent: { params: any; beat: number }[] = [];
  const afterSent: (() => void)[] = [];
  let serial = 0;
  const context = {
    config: { interpreter: { fallbacks: { text_cue: "speakername" } } },
    system: {
      get composeBeats() {
        return now.composeBeats;
      },
      now: () => now.time,
    },
  } as never;
  const motions: BeatMotions = new BeatMotions(
    {
      startBeat: () => (serial += 1),
      composingBeat: () => (now.composing ? motions.beat : undefined),
      startWithLine: () => false,
      registerBends: (_beat, phase, composed) => {
        log.push(`bends ${phase} ${composed}`);
        return now.bends;
      },
      begin: (kind, number) => {
        log.push(`begin ${kind} ${number}`);
        return true;
      },
      whileRemoving: (work) => work(),
      afterSent: (work) => afterSent.push(work),
      end: async (options) => {
        log.push(`end ${JSON.stringify(options)}`);
      },
      flush: () => {},
      sendBatch: (params, beat) => sent.push({ params, beat }),
    },
    { attached: (element) => !now.gone.has(element) },
    {
      wire: {
        send: (message) => log.push(`send ${(message as { method?: string }).method}`),
        cancel: (id) => log.push(`cancel ${id}`),
      },
      context: () => context,
      storyLag: () => now.storyLag,
      settledStoryLag: () => now.settledStoryLag,
      moving: () => now.moving,
      transitionsLayout: () => now.transitionsLayout,
      retiring: () => now.retiring,
      dropExits: (drops) => log.push(`drop exits ${["a", "b"].filter((id) => drops(elements[id]!))}`),
      emitSettled: async (request: RequestMessage<string, any>) => {
        log.push(`${request.method} ${request.params.settle ? "settle" : (request.params.elements ?? "")}`.trim());
        return undefined;
      },
      retimeWords: (beat, { time, line, words }) => log.push(`words of ${beat.number}: ${time} ${line} ${words}`),
    },
  );
  const elements: Record<string, Element> = { a: elementOf("a"), b: elementOf("b") };
  const beatOf = (time = 1000, wordsAfter?: number) => {
    const words = motions.beginBeat(time, undefined, wordsAfter);
    let at: number | null | undefined;
    void words?.then((value) => {
      at = value;
    });
    const beat = motions.beat!;
    beat.composition = {} as Composition;
    return { beat, typesAt: () => at };
  };
  const motion = (name: string, phase: OwnedMotion["phase"], more: Partial<OwnedMotion> = {}) => {
    let end!: (result?: unknown) => void;
    const played = new Promise<unknown>((resolve) => {
      end = resolve;
    });
    const owned: OwnedMotion = {
      phase,
      start: () => {
        log.push(`start ${name}`);
        return played;
      },
      finish: () => log.push(`finish ${name}`),
      settle: () => log.push(`settle ${name}`),
      ...more,
    };
    return {
      owned,
      end: async (result: unknown = ["moved"]) => {
        end(result);
        await answered();
        await answered();
      },
    };
  };
  const play = async (beat: BeatWait) => {
    motions.closeBeat();
    motions.startMotions(beat);
    motions.beatSent(beat, beat.motions.length > 0);
    await answered();
  };
  return { motions, now, log, sent, afterSent, elements, beatOf, motion, play, said: () => log.splice(0) };
}

describe("the motions of a line", () => {
  test("in turn: what leaves plays, then what moves, then what arrives, and then the words are said", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const [leave, move, arrive] = [t.motion("leave", "leave", { removes: true }), t.motion("move", "move"), t.motion("arrive", "arrive")];
    for (const { owned } of [arrive, move, leave]) {
      t.motions.own(beat, owned);
    }
    await t.play(beat);
    expect(t.said()).toEqual(["start leave"]);
    expect(beat.arriving).toBeFalsy();
    await leave.end();
    expect(t.said()).toEqual(["begin beat 1", "finish leave", "bends move true", `end {"time":${LED}}`, "start move"]);
    await move.end();
    expect(t.said()).toEqual(["finish move", "start arrive"]);
    expect([typesAt(), beat.arriving]).toEqual([undefined, true]);
    await arrive.end();
    expect(typesAt()).toBe(LED);
    expect(t.said()).toEqual(["finish arrive", `words of 1: 1000 ${LED} ${LED}`]);
    expect(t.motions.beat).toBeUndefined();
  });

  test("a line whose motions moved nothing keeps the time it was given", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const move = t.motion("move", "move");
    t.motions.own(beat, move.owned);
    await t.play(beat);
    await move.end([]);
    expect(typesAt()).toBe(1000);
    expect(t.said()).toEqual(["start move", "finish move"]);
  });

  test("what leaves together with the line is not waited for, and ends when it has played", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const [leave, arrive] = [t.motion("leave", "leave", { together: true }), t.motion("arrive", "arrive", { together: true })];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, arrive.owned);
    expect(t.said()).toEqual(["start leave", "start arrive"]);
    await t.play(beat);
    await arrive.end();
    expect(typesAt()).toBe(LED);
    expect(t.said()).toEqual(["finish arrive", `words of 1: 1000 ${LED} ${LED}`]);
    await leave.end();
    expect(t.said()).toEqual(["finish leave"]);
  });

  test("what is added while others play is waited for before anything arrives", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const [move, late, arrive] = [t.motion("move", "move"), t.motion("late leave", "leave"), t.motion("arrive", "arrive")];
    t.motions.own(beat, move.owned);
    t.motions.own(beat, arrive.owned);
    let join!: () => void;
    beat.joins = [new Promise<void>((resolve) => (join = resolve))];
    await t.play(beat);
    t.motions.own(beat, late.owned);
    expect(t.said()).toEqual(["start move", "start late leave"]);
    await move.end();
    expect(t.said()).toEqual(["finish move"]);
    join();
    await answered();
    expect(t.said()).toEqual([]);
    await late.end();
    expect(t.said()).toEqual(["finish late leave", "start arrive"]);
  });

  test("settled while it waits for what was added, nothing arrives and the held exits are given up", async () => {
    for (const added of ["leave", "join"]) {
      const t = motionsOf();
      const { beat, typesAt } = t.beatOf();
      const [move, late, arrive] = [t.motion("move", "move"), t.motion("late leave", "leave"), t.motion("arrive", "arrive")];
      t.motions.own(beat, move.owned);
      t.motions.own(beat, arrive.owned);
      const exit = picture({ reportsExit: true });
      beat.held.push(exit);
      await t.play(beat);
      if (added === "leave") {
        t.motions.own(beat, late.owned);
      } else {
        beat.joins = [new Promise<void>(() => {})];
      }
      await move.end();
      t.said();
      t.motions.settleBeat();
      await answered();
      await answered();
      expect(typesAt()).toBeNull();
      expect(t.said().filter((message) => !message.startsWith("settle"))).toEqual([`cancel ${exit.id}`]);
    }
  });

  test("a style that bends once the leaving is over moves with the line, and so does the layout", async () => {
    const t = motionsOf();
    t.now.bends = true;
    t.now.transitionsLayout = true;
    const { beat } = t.beatOf();
    t.motions.own(beat, t.motion("leave", "leave", { removes: true, start: async () => t.log.push("start leave") }).owned);
    t.motions.own(beat, t.motion("move", "move").owned);
    await t.play(beat);
    expect(t.said()).toEqual([
      "start leave",
      "ui/layout",
      "begin beat 1",
      "finish leave",
      "start move",
      "ui/layout",
      "bends move true",
      `end {"time":${LED}}`,
    ]);
  });

  test("a line that shows nothing new says its words when it is closed", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, 2);
    beat.composition = undefined;
    t.motions.closeBeat();
    await answered();
    expect(typesAt()).toBe(3000);
    expect([beat.presenting, t.motions.beat]).toEqual([false, undefined]);
  });

  test("a layout transition is one of the line's motions, and settles with it", async () => {
    const t = motionsOf();
    t.now.transitionsLayout = true;
    const { beat } = t.beatOf();
    t.motions.own(beat, t.motion("move", "move").owned);
    t.motions.closeBeat();
    t.motions.startMotions(beat);
    expect(t.said()).toEqual(["ui/layout"]);
    t.motions.settleBeat();
    expect(t.said()).toEqual(["settle move", "ui/layout settle"]);
  });

  test("words that start after the pictures wait for that long from the planned time", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, 9);
    const move = t.motion("move", "move");
    t.motions.own(beat, move.owned);
    expect([t.motions.wordsTime(1000), t.motions.wordsTime(1000, "speakername"), t.motions.wordsTime(2000)]).toEqual([10000, 1000, 2000]);
    await t.play(beat);
    await move.end();
    expect(typesAt()).toBe(10000);
    expect(t.said()).toEqual(["start move", "finish move", `words of 1: 1000 ${LED} 10000`]);
  });

  test("a write that waited for the motions goes out with the words, without what is being removed", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const held = WriteTextMessage.type.request({ target: "dialogue", instructions: [], instant: false, time: 1000, elements: ["a", "b"] });
    beat.held.push(held);
    t.now.retiring = [{ element: t.elements["a"]!, held: new Set(), epoch: 1, root: undefined }];
    const move = t.motion("move", "move");
    t.motions.own(beat, move.owned);
    await t.play(beat);
    await move.end();
    expect(t.sent.map(({ params, beat }) => [beat, params.time, params.messages.map((m: any) => [m.params.time, m.params.elements])])).toEqual([
      [1, LED, [[LED, ["b"]]]],
    ]);
  });
});

describe("a line that ends early", () => {
  test("settled, each motion settles once, its words are not waited for, and its held exits are given up", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const [leave, arrive] = [t.motion("leave", "leave"), t.motion("arrive", "arrive")];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, arrive.owned);
    const exit = picture({ reportsExit: true });
    beat.held.push(exit, picture());
    await t.play(beat);
    t.said();
    let settling = false;
    leave.owned.settle = () => {
      settling = t.motions.settling;
    };
    t.motions.settleBeat();
    expect([settling, t.motions.settling, t.motions.beat]).toEqual([true, false, undefined]);
    t.motions.settleBeat(beat);
    await leave.end();
    expect(typesAt()).toBeNull();
    expect(t.said()).toEqual(["settle arrive", `cancel ${exit.id}`]);
    expect(t.sent).toEqual([]);
  });

  test("followed by the next line, a motion that has started plays to its end and the others settle", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const [leave, arrive] = [t.motion("leave", "leave"), t.motion("arrive", "arrive")];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, arrive.owned);
    await t.play(beat);
    t.said();
    const next = t.beatOf(2000);
    expect(t.motions.beat).toBe(next.beat);
    expect(t.said()).toEqual(["settle arrive"]);
    await leave.end();
    expect(typesAt()).toBeNull();
    expect(t.said()).toEqual(["finish leave"]);
  });

  test("a click during a swap ends the leave once, as soon as the swap has been sent", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const leave = t.motion("leave", "leave", { removes: true, drops: true, ahead: true, hides: [t.elements["a"]!] });
    t.motions.own(beat, leave.owned);
    expect(t.motions.endLeave()).toBe(false);
    await t.play(beat);
    expect(t.said()).toEqual(["start leave", "begin beat 1", "finish leave", "bends move true", `end {"time":${LED},"swap":true,"after":["a"]}`]);
    let left = false;
    t.motions.afterLeave(() => {
      left = true;
    });
    expect([t.motions.endLeave(), t.motions.endLeave(), left]).toEqual([true, true, false]);
    expect(t.said()).toEqual([]);
    t.afterSent.forEach((work) => work());
    expect([t.motions.endLeave(), left]).toEqual([true, false]);
    expect(t.said()).toEqual(["send ui/end-leave"]);
    await leave.end();
    expect([left, t.motions.endLeave()]).toEqual([true, false]);
  });

  test("once the swap has been sent, a click or settling the line ends its leave at once", async () => {
    for (const settles of [false, true]) {
      const t = motionsOf();
      const { beat } = t.beatOf();
      t.motions.own(beat, t.motion("leave", "leave", { removes: true, drops: true, ahead: true }).owned);
      await t.play(beat);
      t.afterSent.forEach((work) => work());
      t.said();
      if (settles) {
        t.motions.settleBeat();
      } else {
        t.motions.endLeave();
      }
      expect(t.said()).toEqual([...(settles ? ["settle leave"] : []), "send ui/end-leave"]);
    }
  });

  test("work put off until a swap's leave ends is done when the line is settled or its leave plays on under the next", async () => {
    const swapping = async () => {
      const t = motionsOf();
      const { beat } = t.beatOf();
      const leave = t.motion("leave", "leave", { removes: true, drops: true, ahead: true });
      t.motions.own(beat, leave.owned);
      t.motions.afterLeave(() => t.log.push("work at once"));
      await t.play(beat);
      t.said();
      t.motions.afterLeave(() => t.log.push("work"));
      expect(t.said()).toEqual([]);
      return { ...t, leave };
    };
    const settled = await swapping();
    settled.motions.settleBeat();
    expect(settled.said()).toEqual(["settle leave", "work"]);
    const followed = await swapping();
    followed.beatOf(2000);
    await answered();
    expect(followed.said()).toEqual([]);
    await followed.leave.end();
    expect(followed.said()).toContain("work");
  });

  test("nothing is waited for when the screen does not move or beats are not composed", () => {
    const t = motionsOf();
    t.now.moving = false;
    expect(t.motions.beginBeat(1000)).toBeUndefined();
    t.now.moving = true;
    t.now.composeBeats = false;
    expect(t.motions.beginBeat(1000)).toBeUndefined();
    expect(t.motions.beat).toBeUndefined();
  });
});

describe("the pictures of a line", () => {
  test("shown whole, they are written at once on the elements that still stand", () => {
    const t = motionsOf();
    const { a, b } = t.elements;
    t.beatOf();
    expect(t.motions.collectingPictures).toBe(true);
    t.motions.notePicture([a!, b!], () => picture());
    t.motions.closeBeat();
    expect(t.motions.collectingPictures).toBe(false);
    t.now.gone.add(a!);
    t.motions.settleBeatPictures();
    expect(t.said()).toEqual(["drop exits b", "ui/write-image b"]);
    t.motions.settleBeatPictures();
    expect(t.said()).toEqual([]);
  });

  test("a later write of the same element takes the earlier one's place", () => {
    const t = motionsOf();
    const { a, b } = t.elements;
    t.beatOf();
    t.motions.notePicture([a!, b!], () => picture());
    t.motions.supersedeBeatPictures([b!]);
    t.motions.settleBeatPictures();
    expect(t.said()).toEqual(["drop exits a", "ui/write-image a"]);
  });

  test("after the line has been shown whole, no picture is kept or built", () => {
    const t = motionsOf();
    t.beatOf();
    t.motions.settleBeatPictures();
    let built = 0;
    t.motions.notePicture([t.elements["a"]!], () => {
      built += 1;
      return picture();
    });
    expect(built).toBe(0);
  });
});

test("a time that is played again moves with what the story has waited since", () => {
  const t = motionsOf();
  t.now.storyLag = 300;
  expect(t.motions.replayTime({ time: 1000, lag: 100 })).toBe(1200);
  expect(t.motions.replayTime({})).toBeUndefined();
  expect(t.motions.resumeTime({ time: 1000, lag: 100 }, true)).toBe(1000);
  expect(t.motions.resumeTime({ time: 1000, cueTime: 700, lag: 100 }, false, "speakername")).toBe(900);
});

test("an element is staged only while its line is being composed", () => {
  const t = motionsOf();
  const { beat } = t.beatOf();
  const { a } = t.elements;
  t.motions.stage([a!]);
  expect(beat.staged).toBeUndefined();
  t.now.composing = true;
  t.motions.stage([a!]);
  expect(beat.staged?.has(a!)).toBe(true);
});
