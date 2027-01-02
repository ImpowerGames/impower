import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import type { WaitingText, WordStarts } from "../../src/game/modules/ui/classes/messages/StartWordsMessage";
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
    turning: false,
    storyLag: 0,
    settledStoryLag: 0,
    time: NOW,
    entersWithWords: false,
    gone: new Set<Element>(),
    retiring: [] as Retirement[],
  };
  const log: string[] = [];
  const sent: { params: any; beat: number }[] = [];
  const left: any[] = [];
  const requests: RequestMessage<string, any>[] = [];
  const afterSent: (() => void)[] = [];
  const waiting = new Map<IMessage, WaitingText>();
  let serial = 0;
  const context = {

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
      get turning() {
        return now.turning;
      },
      beginTurn: ({ number }) => {
        log.push(`begin turn ${number}`);
        now.turning = true;
        return true;
      },
      whileRemoving: (work) => work(),
      afterSent: (work) => afterSent.push(work),
      end: async (options) => {
        log.push(`end ${JSON.stringify(options)}`);
        now.turning = false;
      },
      flush: () => {},
      leave: (messages) => left.push(...messages),
      holds: { release: () => {} },
      lines: { passing: false },
      waitingText: (write) => waiting.get(write),
      entersWithWords: () => now.entersWithWords,
      enterWithWords: (beat, start, line, time) => {
        log.push(`enter ${beat.number} ${line} ${time}`);
        start();
        log.push("entered");
      },
      askEntered: (beat, line) => log.push(`ask entered ${beat.number} ${line}`),
      sendBatch: (params, beat) => sent.push({ params, beat }),
    },
    { attached: (element) => !now.gone.has(element), textElements: () => [] },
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
      endAnimations: (ended) => log.push(`end animations ${ended.map(({ id }) => id)}`),
      retimePictures: (from, to) => log.push(`pictures: ${from} ${to}`),
      dropExits: (drops) => log.push(`drop exits ${["a", "b"].filter((id) => drops(elements[id]!))}`),
      emitSettled: async (request: RequestMessage<string, any>) => {
        requests.push(request);
        log.push(`${request.method} ${request.params.settle ? "settle" : (request.params.elements ?? "")}`.trim());
        return undefined;
      },
      retimeWords: (time, { line, words }) => log.push(`words: ${time} ${line} ${words}`),
    },
  );
  const elements: Record<string, Element> = { a: elementOf("a"), b: elementOf("b") };
  const beatOf = (time = 1000, wordsAfter?: number, wordless = false) => {
    const words = motions.beginBeat(time, undefined, wordsAfter, wordless);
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
  return { motions, now, log, sent, left, requests, waiting, afterSent, elements, beatOf, motion, play, said: () => log.splice(0) };
}

describe("the motions of a line", () => {
  test("what leaves and what joins start with the line, what arrives follows the join, and the words wait for none of them", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const [leave, join, arrive] = [t.motion("leave", "leave"), t.motion("join", "leave", { ahead: true }), t.motion("arrive", "arrive")];
    for (const { owned } of [arrive, join, leave]) {
      t.motions.own(beat, owned);
    }
    expect(t.said()).toEqual(["start join", "start leave"]);
    await t.play(beat);
    expect([t.said(), beat.arriving]).toEqual([[], undefined]);
    await join.end();
    expect(t.said()).toEqual(["start arrive"]);
    expect([typesAt(), beat.arriving]).toEqual([1000, true]);
    await arrive.end();
    await leave.end();
    expect(t.said()).toEqual(["finish arrive", "finish join", "finish leave"]);
    expect(t.motions.beat).toBeUndefined();
  });

  test("an entry that follows the join comes in with its words, in one batch with all that arrives then (I-4855)", async () => {
    const t = motionsOf();
    t.now.entersWithWords = true;
    const { beat } = t.beatOf();
    const [join, first, second, picture] = [
      t.motion("join", "leave", { ahead: true }),
      t.motion("first", "arrive", { ahead: true }),
      t.motion("second", "arrive", { ahead: true }),
      t.motion("picture", "arrive"),
    ];
    for (const { owned } of [join, picture, first, second]) {
      t.motions.own(beat, owned);
    }
    beat.entersInTurn = true;
    await t.play(beat);
    expect(t.said()).toEqual(["start join"]);
    await join.end();
    expect(t.said()).toEqual([`enter 1 1000 ${LED}`, "start picture", "start first", "start second", "entered", "ask entered 1 1000", `words: 1000 1000 ${LED}`]);
  });

  test("a line whose motions moved nothing keeps the time it was given", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    const move = t.motion("move", "leave", { ahead: true });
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
    expect(typesAt()).toBe(1000);
    expect(t.said()).toEqual(["finish arrive"]);
    await leave.end();
    expect(t.said()).toEqual(["finish leave"]);
  });

  test("what is added while others play is waited for before anything arrives", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const [move, late, arrive] = [t.motion("move", "leave", { ahead: true }), t.motion("late join", "leave", { ahead: true }), t.motion("arrive", "arrive")];
    t.motions.own(beat, move.owned);
    t.motions.own(beat, arrive.owned);
    let join!: () => void;
    beat.joins = [new Promise<void>((resolve) => (join = resolve))];
    await t.play(beat);
    t.motions.own(beat, late.owned);
    expect(t.said()).toEqual(["start move", "start late join"]);
    await move.end();
    expect(t.said()).toEqual([]);
    join();
    await answered();
    expect(t.said()).toEqual([]);
    await late.end();
    expect(t.said()).toEqual(["start arrive"]);
  });

  test("settled while it waits for what was added, nothing arrives and the held exits are given up", async () => {
    for (const added of ["motion", "join"]) {
      const t = motionsOf();
      const { beat, typesAt } = t.beatOf();
      const [move, late, arrive] = [t.motion("move", "leave", { ahead: true }), t.motion("late join", "leave", { ahead: true }), t.motion("arrive", "arrive")];
      t.motions.own(beat, move.owned);
      t.motions.own(beat, arrive.owned);
      const exit = picture({ reportsExit: true });
      beat.held.push(exit);
      beat.asks.push({ writes: [], answer: new Promise(() => {}) });
      await t.play(beat);
      if (added === "motion") {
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

  test("a page that waits goes out at once as a batch of its own, plays when the old one is gone, and holds nothing else of the line back", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const [leave, other, page] = [
      t.motion("leave", "leave", { drops: true, hides: [t.elements["a"]!] }),
      t.motion("other", "arrive"),
      t.motion("page", "arrive"),
    ];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, other.owned);
    t.motions.onTurn(beat, false, (settled) => {
      t.log.push(`turn ${settled}`);
      t.motions.own(beat, page.owned);
    });
    await t.play(beat);
    expect(t.said()).toEqual([
      "start leave",
      "begin turn 1",
      "finish leave",
      "turn false",
      `end {"time":${LED},"swap":true,"after":["a"]}`,
      "start other",
    ]);
    await other.end();
    expect(t.said()).toEqual(["finish other"]);
    await leave.end();
    expect(t.said()).toEqual(["start page"]);
  });

  test("a page that waits is shown as settled when its line is settled first, and once only", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    t.motions.own(beat, t.motion("leave", "leave", { drops: true }).owned);
    t.motions.onTurn(beat, false, (settled) => t.log.push(`turn ${settled}`));
    t.motions.settleBeat();
    expect(t.said()).toEqual(["start leave", "settle leave", "turn true"]);
    await t.play(beat);
    expect(t.said().filter((line) => line.startsWith("turn"))).toEqual([]);
  });

  test("a line that shows nothing new says its words when it is closed", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, 2);
    beat.composition = undefined;
    t.motions.closeBeat();
    await answered();
    expect(typesAt()).toBe(3000);
    expect(t.motions.beat).toBeUndefined();
  });

  test("a layout transition is one of the line's motions, and settles with it", async () => {
    const t = motionsOf();
    t.now.transitionsLayout = true;
    const { beat } = t.beatOf();
    t.motions.own(beat, t.motion("move", "leave", { ahead: true }).owned);
    t.motions.closeBeat();
    t.motions.startMotions(beat);
    expect(t.said()).toEqual(["start move", "ui/layout"]);
    t.motions.settleBeat();
    expect(t.said()).toEqual(["settle move", "ui/layout settle"]);
  });

  test("words that start after the pictures wait for that long from the planned time", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, 9);
    const move = t.motion("move", "leave", { ahead: true });
    t.motions.own(beat, move.owned);
    expect([t.motions.wordsTime(1000), t.motions.wordsTime(2000)]).toEqual([10000, 2000]);
    await t.play(beat);
    await move.end();
    expect(typesAt()).toBe(10000);
    expect(t.said()).toEqual(["start move", "finish move"]);
  });

  test("a write that waited for the motions goes out with the words, without what is being removed", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const held = WriteTextMessage.type.request({ target: "dialogue", instructions: [{ control: "show", text: "Hi" }], instant: false, time: 1000, elements: ["a", "b"] });
    beat.held.push(held);
    t.waiting.set(held, { elements: ["a", "b"], waits: "resize", until: ["a", "b"] });
    t.now.retiring = [{ element: t.elements["a"]!, held: new Set(), epoch: 1, root: undefined, pins: [] }];
    const move = t.motion("move", "leave", { ahead: true });
    t.motions.own(beat, move.owned);
    await t.play(beat);
    await move.end();
    expect(t.sent.map(({ params, beat }) => [beat, params.time, params.messages.map((m: any) => [m.params.time, m.params.elements])])).toEqual([
      [1, LED, [[LED, ["b"]]]],
    ]);
  });
});

describe("a line whose words wait for their box", () => {
  const typed = (elements: string[], more: object = {}) =>
    WriteTextMessage.type.request({
      target: "dialogue",
      instructions: [{ control: "show", text: "H" }, { control: "show", text: "i", after: 0.05 }],
      instant: false,
      time: 1000,
      elements,
      ...more,
    });

  const asking = (hold = 0) => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, hold, false);
    const write = typed(["a"]);
    t.waiting.set(write, { elements: ["a"], waits: "resize", until: ["a"], ...(hold > 0 ? { hold: hold * 1000 } : {}) });
    const picture = WriteImageMessage.type.request({ target: "portrait", instructions: [], instant: false, time: 1000 + hold * 1000 });
    beat.held.push(write, picture);
    let answer!: (starts: WordStarts | undefined) => void;
    beat.asks.push({ writes: [write], answer: new Promise((resolve) => (answer = resolve)) });
    const arrive = t.motion("arrive", "arrive", { together: true });
    t.motions.own(beat, arrive.owned);
    return { ...t, beat, typesAt, write, arrive, answer: async (starts: WordStarts | undefined) => {
      answer(starts);
      await answered();
    } };
  };

  test("the page's answer starts the line's clock while a picture still arrives, and what waited is counted from it", async () => {
    const t = asking();
    await t.play(t.beat);
    expect(t.typesAt()).toBeUndefined();
    await t.answer({ line: 1010, resize: 1210 });
    expect(t.typesAt()).toBe(1210);
    expect(t.motions.wordsTime(1000)).toBe(1210);
    expect(t.said()).toEqual(["start arrive", "words: 1000 1010 1210"]);
    expect(t.sent.map(({ params }) => params.messages.map((m: any) => [m.method, m.params.time]))).toEqual([[["ui/write-image", 1210]]]);
    expect(t.motions.beat).toBe(t.beat);
    await t.arrive.end();
    expect(t.motions.beat).toBeUndefined();
    expect(t.said()).toEqual(["finish arrive"]);
  });

  test("a waiting picture's end counts when it comes after the box has settled", async () => {
    const t = asking(2);
    await t.play(t.beat);
    await t.answer({ line: 1010, resize: 1210 });
    expect(t.typesAt()).toBe(3010);
    expect(t.sent.map(({ params }) => params.messages.map((m: any) => m.params.time))).toEqual([[3010]]);
  });

  test("with no answer the words start at once, and are sent to the page to start", async () => {
    const t = asking();
    await t.play(t.beat);
    await t.answer(undefined);
    expect(t.typesAt()).toBe(LED);
    expect(t.sent.map(({ params }) => params.messages.map((m: any) => [m.method, m.params.time]))).toEqual([
      [["ui/write-text", LED], ["ui/write-image", LED]],
    ]);
  });

  test("an answer that comes once the line was settled starts nothing", async () => {
    const t = asking();
    await t.play(t.beat);
    t.motions.settleBeat();
    t.said();
    await t.answer({ line: 1010, resize: 1210 });
    expect(t.typesAt()).toBeNull();
    expect(t.sent).toEqual([]);
    expect(t.said()).toEqual([]);
  });

  test("a line followed by the next line leaves it what it held, and an answer after that starts nothing", async () => {
    const t = asking();
    await t.play(t.beat);
    t.beatOf(2000);
    expect(t.left.map((m) => m.method)).toEqual(["ui/write-text", "ui/write-image"]);
    expect(t.left[1].params.time).toBe(LED);
    t.said();
    await t.answer({ line: 1010, resize: 1210 });
    expect(t.typesAt()).toBeNull();
    expect(t.sent).toEqual([]);
    expect(t.said()).toEqual([]);
    expect(t.motions.wordsTime(2000)).toBe(2000);
  });

  test("with nothing to ask the page, the words start with the line while a picture arrives", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf(1000, undefined, false);
    const arrive = t.motion("arrive", "arrive");
    t.motions.own(beat, arrive.owned);
    await t.play(beat);
    expect(typesAt()).toBe(1000);
    expect(t.said()).toEqual(["start arrive"]);
    t.motions.settleBeat();
    expect(t.said()).toEqual(["settle arrive"]);
  });
});

describe("a line that ends early", () => {
  test("what a line plays on other elements goes on when the next line starts, and ends when that line is settled, on what is still there", () => {
    const t = motionsOf();
    t.beatOf();
    t.motions.accompany([t.elements["a"]!, t.elements["b"]!]);
    t.beatOf(2000);
    expect(t.log.filter((entry) => entry.startsWith("end animations"))).toEqual([]);
    t.now.gone.add(t.elements["b"]!);
    t.motions.settleBeat();
    t.motions.settleBeat();
    expect(t.log.filter((entry) => entry.startsWith("end animations"))).toEqual(["end animations a"]);
  });

  test("settled, each motion settles once, its words are not waited for, and its held exits are given up", async () => {
    const t = motionsOf();
    const { beat, typesAt } = t.beatOf();
    let settling = false;
    const settle = () => {
      settling = t.motions.settling;
    };
    const [leave, arrive] = [t.motion("leave", "leave", { settle }), t.motion("arrive", "arrive")];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, arrive.owned);
    const exit = picture({ reportsExit: true });
    beat.held.push(exit, picture());
    beat.asks.push({ writes: [], answer: new Promise(() => {}) });
    await t.play(beat);
    t.said();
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
    const [join, arrive] = [t.motion("join", "leave", { ahead: true }), t.motion("arrive", "arrive")];
    t.motions.own(beat, join.owned);
    t.motions.own(beat, arrive.owned);
    await t.play(beat);
    t.said();
    const next = t.beatOf(2000);
    expect(t.motions.beat).toBe(next.beat);
    expect(t.said()).toEqual(["settle arrive"]);
    await join.end();
    expect(typesAt()).toBe(1000);
    expect(t.said()).toEqual(["finish join"]);
  });

  test("followed by the next line before its first batch, what drops its page settles before the page turns and the rest plays on", async () => {
    const t = motionsOf();
    const { beat } = t.beatOf();
    const [leave, join] = [t.motion("leave", "leave", { drops: true }), t.motion("join", "leave", { ahead: true })];
    t.motions.own(beat, leave.owned);
    t.motions.own(beat, join.owned);
    t.motions.onTurn(beat, true, (settled) => t.log.push(`page ${settled}`));
    t.said();
    t.beatOf(2000);
    expect(t.said()).toEqual(["settle leave", "page true"]);
    await leave.end();
    await join.end();
    expect(t.said()).toEqual(["finish join"]);
  });

  test("settling a line whose page waits ends the old page's leave once, as soon as the swap has been sent", async () => {
    for (const settledFirst of [false, true]) {
      const t = motionsOf();
      const { beat } = t.beatOf();
      t.motions.own(beat, t.motion("leave", "leave", { drops: true }).owned);
      await t.play(beat);
      t.said();
      if (settledFirst) {
        t.motions.settleBeat();
        expect(t.said()).toEqual(["settle leave"]);
        t.afterSent.forEach((work) => work());
        expect(t.said()).toEqual(["send ui/end-leave"]);
      } else {
        t.afterSent.forEach((work) => work());
        t.motions.settleBeat();
        expect(t.said()).toEqual(["settle leave", "send ui/end-leave"]);
      }
      t.motions.settleBeat(beat);
      expect(t.said()).toEqual([]);
    }
  });

  test("work put off until a swap's leave ends is done when the line is settled or its leave plays on under the next", async () => {
    const swapping = async () => {
      const t = motionsOf();
      const { beat } = t.beatOf();
      const leave = t.motion("leave", "leave", { drops: true });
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

  test("the write that shows a picture at once says that it settles what the line played there", () => {
    const t = motionsOf();
    t.beatOf();
    t.motions.notePicture([t.elements["a"]!], () => picture());
    t.motions.settleBeatPictures();
    expect(t.requests.at(-1)!.params).toMatchObject({ target: "portrait", instant: true, elements: ["a"], settles: true });
  });

  describe("that is left before its motion ends", () => {
    const left = (length: number, now: number) => {
      const t = motionsOf();
      t.beatOf(1000);
      t.motions.notePicture([t.elements["a"]!], () => picture(), { length });
      t.motions.settleBeat();
      t.now.time = now;
      t.beatOf(now);
      t.said();
      return t;
    };

    test("is written at once when a later line is shown whole, before that line's own", () => {
      const t = left(5000, 2000);
      t.beatOf(3000);
      t.motions.notePicture([t.elements["b"]!], () => picture());
      t.motions.settleBeatPictures();
      expect(t.said()).toEqual(["drop exits a,b", "ui/write-image a", "ui/write-image b"]);
      t.beatOf(3500);
      t.motions.settleBeatPictures();
      expect(t.said()).toEqual([]);
    });

    test("is left alone once its motion has ended, or when it has none that ends", () => {
      const ended = left(5000, 2000);
      ended.now.time = 7000;
      ended.motions.settleBeatPictures();
      expect(ended.said()).toEqual([]);
      const looping = left(0, 2000);
      looping.motions.settleBeatPictures();
      expect(looping.said()).toEqual([]);
    });

    test("goes on for as long as the story has waited", () => {
      const t = left(5000, 2000);
      t.now.time = 7000;
      t.now.settledStoryLag = 3000;
      t.motions.settleBeatPictures();
      expect(t.said()).toEqual(["drop exits a", "ui/write-image a"]);
    });

    test("is timed from when its line was left, when that line had not started", () => {
      const t = motionsOf();
      t.beatOf(1000);
      t.motions.notePicture([t.elements["a"]!], () => picture(), { length: 500 });
      t.beatOf(NOW);
      t.said();
      t.now.time = NOW + 400;
      t.motions.settleBeatPictures();
      expect(t.said()).toEqual(["drop exits a", "ui/write-image a"]);
    });

    test("ends no later for a pause that came before its line started", () => {
      const pausedThenLeft = () => {
        const t = motionsOf();
        t.beatOf(1000);
        t.motions.notePicture([t.elements["a"]!], () => picture(), { length: 1000 });
        t.now.settledStoryLag = 5000;
        t.now.time = 6000;
        return t;
      };
      const settledAt = (t: ReturnType<typeof motionsOf>, time: number) => {
        t.said();
        t.now.time = time;
        t.motions.settleBeatPictures();
        return t.said();
      };
      const unstarted = (time: number) => {
        const t = pausedThenLeft();
        t.beatOf(6000);
        return settledAt(t, time);
      };
      expect(unstarted(6900)).toEqual(["drop exits a", "ui/write-image a"]);
      expect(unstarted(7100)).toEqual([]);
      const startedLate = async (time: number) => {
        const t = pausedThenLeft();
        const beat = t.motions.beat!;
        beat.asks.push({ writes: [], answer: Promise.resolve(undefined) } as never);
        t.motions.beatSent(beat, true);
        await answered();
        expect(beat.started).toBe(true);
        t.now.time = 6500;
        t.beatOf(6500);
        return settledAt(t, time);
      };
      return Promise.all([
        expect(startedLate(6900)).resolves.toEqual(["drop exits a", "ui/write-image a"]),
        expect(startedLate(7100)).resolves.toEqual([]),
      ]);
    });

    test("gives way to a later line's picture, and comes before a later line's animation of it", () => {
      const replaced = left(5000, 2000);
      replaced.motions.notePicture([replaced.elements["a"]!], () => picture());
      replaced.motions.settleBeatPictures();
      expect(replaced.said()).toEqual(["drop exits a", "ui/write-image a"]);
      const animated = left(5000, 2000);
      animated.motions.notePicture([animated.elements["a"]!], () => picture(), { length: 100, replaces: false });
      animated.beatOf(3000);
      animated.motions.settleBeatPictures();
      expect(animated.said()).toEqual(["drop exits a", "ui/write-image a", "ui/write-image a"]);
    });

    test("is forgotten when its element is written or gone", () => {
      const written = left(5000, 2000);
      written.motions.supersedeBeatPictures([written.elements["a"]!]);
      written.motions.settleBeatPictures();
      expect(written.said()).toEqual([]);
      const gone = left(5000, 2000);
      gone.now.gone.add(gone.elements["a"]!);
      gone.motions.settleBeatPictures();
      expect(gone.said()).toEqual([]);
    });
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
  expect(t.motions.resumeTime({ time: 1000, lag: 100 }, false)).toBe(1200);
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
