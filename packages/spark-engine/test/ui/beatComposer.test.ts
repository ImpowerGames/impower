import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { AnimateElementsMessage } from "../../src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { StyleBendsMessage } from "../../src/game/modules/ui/classes/messages/StyleBendsMessage";
import { UpdateElementMessage } from "../../src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteImageMessage } from "../../src/game/modules/ui/classes/messages/WriteImageMessage";
import { WriteTextMessage } from "../../src/game/modules/ui/classes/messages/WriteTextMessage";
import { BeatComposer } from "../../src/game/modules/ui/compose/BeatComposer";
import type { SettlingElements } from "../../src/game/modules/ui/compose/ComposePort";
import type { BeatWait } from "../../src/game/modules/ui/compose/Composition";
import { SettledPictures } from "../../src/game/modules/ui/compose/SettledPictures";
import { UIStateStore, type LineLabels } from "../../src/game/modules/ui/state/UIStateStore";
import type { OwnedMotion } from "../../src/game/modules/ui/types/OwnedMotion";
import type { StandingScreen } from "../../src/game/modules/ui/types/StandingScreen";
import { NO_SWAPS } from "./harness/noSwaps";

interface Sent {
  method: string;
  params: any;
}

const elementOf = (id: string) => ({ id, name: id }) as unknown as Element;

const update = (element: string) => UpdateElementMessage.type.request({ element, breakpoints: {} });

const text = (target: string) => WriteTextMessage.type.request({ target, instructions: [], instant: false });

const picture = (target: string, more: { elements?: string[]; reportsExit?: boolean } = {}) =>
  WriteImageMessage.type.request({ target, instructions: [], instant: false, ...more });

const motion = (phase: OwnedMotion["phase"], more: Partial<OwnedMotion> = {}): OwnedMotion => ({
  phase,
  start: () => Promise.resolve(),
  finish: () => {},
  settle: () => {},
  ...more,
});

const standing = { build: 1 } as StandingScreen;

const beatOf = (number: number, motions: OwnedMotion[] = []): BeatWait => ({
  time: 100,
  hold: 0,
  lag: 0,
  number,
  held: [],
  asks: [],
  motions,
  settling: new Promise(() => {}),
  settle: () => {},
  resolve: () => {},
});

const answered = () => new Promise((resolve) => setImmediate(resolve));

const names = (messages: readonly any[]): string[] =>
  messages.map(({ method, params }) => `${method} ${params.element ?? params.target ?? ""}`.trim());

function composerOf(watched: { line?: string[]; showing?: string[] } = {}) {
  const store = new UIStateStore();
  const sent: Sent[] = [];
  const expected: (string | number)[] = [];
  const cancelled: (string | number)[] = [];
  const now = {
    composeBeats: true,
    simulating: false,
    replaying: false,
    beatPlaying: false,
    endsTransitions: false,
    mayResize: false,
    resizesOnArrival: false,
    beat: undefined as BeatWait | undefined,
    claims: new Map<string, number>(),
    settledClaims: new Map<string, number>(),
    settling: { gone: [], hidden: [] } as SettlingElements,
    styled: [] as Element[],
    unreported: [] as Element[],
    waiting: new Set<Element>(),
    log: [] as string[],
    stood: [] as StandingScreen[],
  };
  const composer = new BeatComposer(
    store,
    {
      lineWatched: () => new Set(watched.line),
      showingWatched: () => new Set(watched.showing),
    },
    {
      registerStyleBends: (beat) => void now.log.push(`bends ${beat?.number ?? "none"}`),
      styleImageElements: () => now.styled,
      unreportedStyleElements: () => now.unreported,
    },
    {
      afterBeat: (_beat, bending) => bending.map((element) => picture(`after ${element.id}`)),
      now: (elements) => elements.map((element) => picture(`now ${element.id}`)),
    },
    {
      wire: {
        send: (message) => sent.push(message as unknown as Sent),
        expect: (request) => {
          expected.push(request.id);
          return new Promise(() => {});
        },
        cancel: (id) => cancelled.push(id),
      },
      context: () => ({ system: { composeBeats: now.composeBeats, simulating: now.simulating } }) as never,
      replaying: () => now.replaying,
      beatPlaying: () => now.beatPlaying,
      endsTransitions: () => now.endsTransitions,
      breakpoints: () => ({ sm: 400 }),
      beat: () => now.beat,
      inside: () => false,
      mayResize: () => now.mayResize,
      resizesOnArrival: () => now.resizesOnArrival,
      settledStoryLag: () => 0,
      removedIds: () => new Set(),
      swaps: () => ({ ...NO_SWAPS, waits: (element: Element) => now.waiting.has(element) }),
      showingClaims: (settled) => (settled ? now.settledClaims : now.claims),
      settlingElements: () => now.settling,
      startMotions: (beat) => now.log.push(`start ${beat.number}`),
      settleBeat: (beat) => now.log.push(`settle ${beat.number}`),
      beatSent: (beat, waits) => now.log.push(`sent ${beat.number} ${waits}`),
      stand: (screen) => now.stood.push(screen),
      locate: ([, line]) => ({ uri: "main", range: { start: { line, character: 0 }, end: { line, character: 0 } } }),
    },
  );
  const say = (line: LineLabels) => {
    store.state.line = line;
    composer.flush();
  };
  return { composer, store, sent, expected, cancelled, now, say };
}

describe("the batch of changes to the screen", () => {
  test("several changes schedule one batch, sent whole and in order once the work ends", async () => {
    const t = composerOf();
    t.composer.enqueue(update("a"));
    t.composer.enqueue(update("b"));
    t.composer.enqueue(update("c"));
    expect(t.sent).toEqual([]);
    await answered();
    expect(t.sent.map((m) => m.method)).toEqual(["ui/batch"]);
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/update a", "ui/update b", "ui/update c"]);
    expect(t.sent[0]!.params).not.toHaveProperty("beat");

    t.composer.enqueue(update("d"));
    await answered();
    expect(t.sent).toHaveLength(2);
    expect(names(t.sent[1]!.params.messages)).toEqual(["ui/update d"]);
  });

  test("a flush sends what is waiting at once, and nothing is sent again by the scheduled one", async () => {
    const t = composerOf();
    t.composer.enqueue(update("a"));
    t.composer.flush();
    expect(t.sent).toHaveLength(1);
    await answered();
    expect(t.sent).toHaveLength(1);
  });

  test("nothing is gathered while the game replays a route", async () => {
    const t = composerOf();
    t.now.replaying = true;
    t.composer.enqueue(update("a"));
    await answered();
    expect(t.sent).toEqual([]);
  });

  test("a batch says when transitions end at once", () => {
    const t = composerOf();
    t.now.endsTransitions = true;
    t.composer.enqueue(update("a"));
    t.composer.flush();
    expect(t.sent[0]!.params.settled).toBe(true);
  });

  test("work sent alone goes in its own batch, past the beat being composed, and each message says it is retired", () => {
    const t = composerOf();
    t.composer.begin("beat", 4);
    t.composer.sendAlone(() => {
      t.composer.enqueue(update("a"));
      expect(t.composer.take(text("b"))).toEqual({ by: "alone" });
    });
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/write-text b", "ui/update a"]);
    expect(t.sent[0]!.params.messages.map((m: Sent) => m.params.retired)).toEqual([true, true]);
    expect(t.composer.composing).toBe(true);
  });

  test("what a retired layout leaves goes past the beat being composed, unless that beat removes it", async () => {
    const t = composerOf();
    t.composer.begin("beat", 4);
    t.composer.enqueue(update("a"));
    t.composer.sendRetired(false);
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/update a"]);

    t.composer.whileRemoving(() => {
      t.composer.enqueue(update("b"));
      t.composer.sendRetired(false);
    });
    expect(t.sent).toHaveLength(1);
    await t.composer.end();
    expect(t.sent[1]!.params.beat).toBe(4);
    expect(names(t.sent[1]!.params.messages[0].params.messages)).toEqual(["ui/update b"]);
  });
});

describe("what the page is told about the line and the layouts showing", () => {
  test("a line's marks are sent once, and again only when they change", () => {
    const t = composerOf({ line: ["variant", "speaker"] });
    const lines = () => t.sent.flatMap((m) => m.params.messages).map((m: Sent) => m.params.line);
    t.say({ variant: "left", speaker: "mia" });
    t.say({ variant: "left", speaker: "mia" });
    t.composer.flush();
    expect(lines()).toEqual([{ variant: "left", speaker: "mia" }]);
    t.say({ speaker: "mia" });
    expect(lines()).toEqual([{ variant: "left", speaker: "mia" }, { speaker: "mia" }]);
  });

  test("only the marks a style watches are sent", () => {
    const t = composerOf({ line: ["speaker"] });
    t.say({ variant: "left", speaker: "mia" });
    t.say({ variant: "right", speaker: "mia" });
    expect(t.sent.flatMap((m) => m.params.messages).map((m: Sent) => m.params)).toEqual([
      { changes: {}, line: { speaker: "mia" } },
    ]);
  });

  test("the layouts showing are sent whole first, then as changes, and whole again to a new page", () => {
    const t = composerOf({ showing: ["menu", "notes"] });
    const showing = () => t.sent.splice(0).flatMap((m) => m.params.messages).map((m: Sent) => m.params);
    t.now.claims = new Map([["menu", 1]]);
    t.composer.flush();
    expect(showing()).toEqual([{ changes: { menu: 1 }, reset: true }]);
    t.composer.flush();
    expect(showing()).toEqual([]);
    t.now.claims = new Map([["notes", 2]]);
    t.composer.flush();
    expect(showing()).toEqual([{ changes: { menu: -1, notes: 2 } }]);
    t.composer.forgetSent();
    t.composer.flush();
    expect(showing()).toEqual([{ changes: { notes: 2 }, reset: true }]);
  });
});

describe("composing a beat", () => {
  test("everything a beat changes is held, then sent as one batch in its order", async () => {
    const t = composerOf();
    expect(t.composer.begin("beat", 7)).toBe(true);
    t.composer.noteSource([0, 12, 0, 12, 5]);
    t.composer.enqueue(update("a"));
    expect(t.composer.take(text("dialogue"))).toEqual({ by: "composition", result: "dialogue" });
    const animate = AnimateElementsMessage.type.request({ effects: [] });
    expect(t.composer.take(animate)).toEqual({ by: "composition", result: expect.any(Promise) });
    expect(t.composer.take(update("b"))).toBeUndefined();
    await answered();
    expect(t.sent).toEqual([]);

    let after = 0;
    t.composer.afterSent(() => (after = t.sent.length));
    await t.composer.end({ time: 500 });
    expect(t.sent).toHaveLength(1);
    const { messages, ...params } = t.sent[0]!.params;
    expect(params).toEqual({
      beat: 7,
      time: 500,
      source: { uri: "main", range: { start: { line: 12, character: 0 }, end: { line: 12, character: 0 } } },
    });
    expect(names(messages)).toEqual(["ui/write-text dialogue", "ui/animate", "ui/batch"]);
    expect(t.expected).toEqual([animate.id]);
    expect(after).toBe(1);
    expect(t.composer.composing).toBe(false);
  });

  test("what follows a sent beat goes out on its own, naming the beat, and leaves what waits to be sent alone (I-4488)", async () => {
    const t = composerOf();
    t.composer.begin("beat", 7);
    t.composer.enqueue(update("a"));
    t.composer.afterSent((number) => {
      t.composer.enqueue(update("other"));
      t.composer.follow(number, () => t.composer.enqueue(update("mark")));
    });
    await t.composer.end();
    await answered();
    expect(t.sent.map(({ params }) => [params.beat, params.follows, names(params.messages)])).toEqual([
      [7, undefined, ["ui/batch"]],
      [undefined, 7, ["ui/update mark"]],
      [undefined, undefined, ["ui/update other"]],
    ]);
  });

  test("what follows a beat joins the next one when that is already being composed (I-4488)", async () => {
    const t = composerOf();
    t.composer.begin("beat", 8);
    t.composer.follow(7, () => t.composer.enqueue(update("mark")));
    await t.composer.end();
    await answered();
    expect(t.sent.map(({ params }) => [params.beat, params.follows])).toEqual([[8, undefined]]);
    expect(names(t.sent[0]!.params.messages[0].params.messages)).toEqual(["ui/update mark"]);
  });

  test("an entry goes in one timed batch with the question about its words, and what follows it goes after (I-4855)", () => {
    const t = composerOf();
    const beat = beatOf(7);
    const words = text("dialogue");
    beat.held.push(words);
    t.composer.noteWaiting(words, [elementOf("entry")], { waits: "resize", until: ["phone"] });
    expect(t.composer.entersWithWords(beat)).toBe(true);
    t.composer.enterWithWords(beat, () => {
      t.composer.enterGroup(() => {
        t.composer.enqueue(update("entry"));
        return [];
      }, 999, 7);
      t.composer.follow(7, () => t.composer.enqueue(update("mark")));
    }, 100, 520);
    expect(t.sent.map(({ params }) => [params.beat, params.time, params.follows, names(params.messages)])).toEqual([
      [7, 520, undefined, ["ui/update entry", "ui/start-words"]],
      [undefined, undefined, 7, ["ui/update mark"]],
    ]);
    const [, asked] = t.sent[0]!.params.messages;
    expect(asked.params).toEqual({ line: 100, texts: [{ elements: ["entry"], waits: "resize", until: ["phone"] }] });
    expect(beat.asks).toMatchObject([{ writes: [words], entry: true }]);
  });

  test("what a returning element takes over from goes in the batch of the line's words, after it comes in (#3805)", () => {
    const t = composerOf();
    const beat = beatOf(7);
    const words = update("words");
    beat.held.push(words);
    t.composer.noteWaiting(words, [elementOf("entry")], { waits: "resize", until: ["phone"] });
    const later: number[] = [];
    t.composer.enterWithWords(beat, () => {
      t.composer.enterGroup(
        () => {
          t.composer.enqueue(update("gone"));
          t.composer.sendRetired(true);
          return [update("back")];
        },
        999,
        7,
        () => t.composer.enqueue(update("old")),
      );
      t.composer.group.after(() => later.push(t.sent.length));
      expect(later).toEqual([]);
    }, 100, 520);
    expect(t.sent.map(({ params }) => [params.beat, params.time, names(params.messages)])).toEqual([
      [7, 520, ["ui/update gone", "ui/update back", "ui/update old", "ui/start-words"]],
    ]);
    expect(later).toEqual([1]);
  });

  test("what a settled group kept goes out also when something ends while it settles (#3805)", () => {
    const t = composerOf();
    t.composer.settleGroup(() => {
      t.composer.enqueue(update("gone"));
      t.composer.sendRetired(true);
      return [update("kept")];
    });
    expect(t.sent.map(({ params }) => names(params.messages))).toEqual([["ui/update gone"], ["ui/update kept"]]);
  });

  test("what follows a group that failed is dropped, and does not go out after the next group (I-4855)", () => {
    const t = composerOf();
    expect(() =>
      t.composer.enterGroup(() => {
        t.composer.follow(7, () => t.composer.enqueue(update("stray")));
        throw new Error("failed");
      }, 500, 7),
    ).toThrow("failed");
    t.composer.enterGroup(() => [update("next")], 520, 8);
    expect(t.sent.map(({ params }) => [params.beat, names(params.messages)])).toEqual([[8, ["ui/update next"]]]);
  });

  test("an entry its words wait for, or that holds no words, does not wait for them (I-4855)", () => {
    const t = composerOf();
    const beat = beatOf(7);
    expect(t.composer.entersWithWords(beat)).toBe(false);
    beat.held.push(update("sound"));
    expect(t.composer.entersWithWords(beat)).toBe(false);
    const words = text("dialogue");
    beat.held.push(words);
    t.composer.noteWaiting(words, [elementOf("entry")], { waits: "resize", until: ["phone"] });
    t.now.resizesOnArrival = true;
    expect(t.composer.entersWithWords(beat)).toBe(false);
    t.now.resizesOnArrival = false;
    expect(t.composer.entersWithWords(beat)).toBe(true);
    t.composer.noteWaiting(words, [elementOf("entry")], { waits: "motion", until: ["phone"] });
    expect(t.composer.entersWithWords(beat)).toBe(false);
  });

  test("a held message is a copy, so a later change to it is not sent", async () => {
    const t = composerOf();
    t.composer.begin("beat", 1);
    const write = text("dialogue");
    t.composer.take(write);
    write.params.target = "changed";
    await t.composer.end();
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/write-text dialogue"]);
  });

  test("a beat waits for the work and the layouts it opens before it is sent", async () => {
    const t = composerOf();
    t.composer.begin("beat", 1);
    let finish = () => {};
    t.composer.wait(new Promise((resolve) => (finish = resolve)));
    const mount = Promise.resolve();
    t.composer.ownMount(mount);
    expect(t.composer.mounting).toBe(true);
    const ended = t.composer.end();
    await answered();
    expect(t.sent).toEqual([]);
    finish();
    await answered();
    expect(t.sent).toEqual([]);
    t.composer.releaseMount(mount);
    await ended;
    expect(t.sent).toHaveLength(1);
  });

  test("an unfinished beat is sent as it is when the next begins, and its open work passes to the next", async () => {
    const t = composerOf();
    t.composer.begin("beat", 1);
    let finish = () => {};
    t.composer.wait(new Promise((resolve) => (finish = resolve)));
    t.composer.take(text("one"));
    const first = t.composer.end();
    expect(t.composer.begin("beat", 1)).toBe(false);
    expect(t.composer.begin("beat", 2)).toBe(true);
    expect(t.sent.map((m) => m.params.beat)).toEqual([1]);
    t.composer.take(text("two"));
    const second = t.composer.end();
    await answered();
    expect(t.sent).toHaveLength(1);
    finish();
    await Promise.all([first, second]);
    expect(t.sent.map((m) => names(m.params.messages))).toEqual([["ui/write-text one"], ["ui/write-text two"]]);
  });

  test("a second beginning joins the beat that is still open", () => {
    const t = composerOf();
    expect(t.composer.begin("beat", 1)).toBe(true);
    expect(t.composer.begin("beat", 2)).toBe(false);
    expect(t.composer.begin("display")).toBe(false);
    expect(t.composer.kind).toBe("beat");
  });

  test.each(["composeBeats", "simulating", "replaying"] as const)("no beat is composed when `%s` forbids it", (key) => {
    const t = composerOf();
    t.now[key] = key !== "composeBeats";
    expect(t.composer.begin()).toBe(false);
    expect(t.composer.take(text("a"))).toBeUndefined();
  });

  test("a dropped beat sends nothing, ends its motions and gives up the answers it waited for", async () => {
    const t = composerOf();
    t.now.beat = beatOf(5);
    t.composer.begin("beat");
    const animate = AnimateElementsMessage.type.request({ effects: [] });
    const leaving = picture("portrait", { reportsExit: true });
    t.composer.take(animate);
    t.composer.take(leaving);
    expect(t.composer.exitReport(leaving)).toBeInstanceOf(Promise);
    let done = false;
    t.composer.afterSent(() => (done = true));
    t.composer.enqueue(update("a"));
    t.composer.discard();
    await answered();
    expect(t.sent).toEqual([]);
    expect(t.now.log).toEqual(["settle 5"]);
    expect(t.cancelled).toEqual([animate.id, leaving.id]);
    expect(done).toBe(true);
  });
});

describe("changes to the display made at once", () => {
  test("go in one batch as the work ends, with nothing waited for", () => {
    const t = composerOf();
    t.composer.composeDisplay(() => {
      t.composer.enqueue(update("a"));
      t.composer.enqueue(update("b"));
      expect(t.sent).toHaveLength(0);
    });
    expect(t.sent).toHaveLength(1);
    expect(names(t.sent[0]!.params.messages[0].params.messages)).toEqual(["ui/update a", "ui/update b"]);
    expect(t.composer.composing).toBe(false);
  });

  test("join a beat already being composed, which stays open", () => {
    const t = composerOf();
    t.composer.begin("beat", 4);
    t.composer.composeDisplay(() => t.composer.enqueue(update("a")));
    expect(t.sent).toHaveLength(0);
    expect(t.composer.kind).toBe("beat");
  });
});

describe("a screen held for its first beat", () => {
  test("the first beat joins the held screen and both go in one batch", async () => {
    const t = composerOf();
    t.composer.begin("display");
    t.composer.take(text("restored"));
    t.composer.hold(standing);
    expect(t.composer.heldForBeat).toBe(true);
    expect(t.composer.begin("beat", 9)).toBe(true);
    t.composer.take(text("line"));
    await t.composer.end();
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.params).toMatchObject({ beat: 9, sweep: true });
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/write-text restored", "ui/write-text line"]);
    expect(t.now.stood).toEqual([standing, standing]);
  });

  test("a beat that starts from the held screen follows a mark that closes it", async () => {
    const t = composerOf();
    t.composer.begin("display");
    t.composer.take(text("restored"));
    const closing = { jsonrpc: "2.0", method: "ui/reconcile-sweep", params: { beforeBeat: true } };
    t.composer.hold(standing, closing);
    t.composer.begin("beat", 9);
    t.composer.take(text("line"));
    await t.composer.end();
    expect(t.sent).toHaveLength(1);
    const { messages } = t.sent[0]!.params;
    expect(messages.map((m: Sent) => m.method)).toEqual(["ui/write-text", "ui/reconcile-sweep", "ui/write-text"]);
    expect(messages[1]).toEqual(closing);
  });

  test("the mark that closes the held screen names the pictures of the boxes the page has not reported, although the beat bends them (I-5208)", async () => {
    const t = composerOf();
    t.now.unreported = [elementOf("box")];
    t.composer.begin("display");
    t.composer.take(text("restored"));
    t.composer.hold(standing, { jsonrpc: "2.0", method: "ui/reconcile-sweep", params: { beforeBeat: true } });
    t.composer.begin("beat", 9);
    t.composer.take(StyleBendsMessage.type.request({ bend: 1, choices: [{ element: "box", target: "box", writes: [] }] }));
    await t.composer.end();
    const { messages, openingPictures } = t.sent[0]!.params;
    expect(messages[1].params.beforeBeat).toBe(true);
    expect(messages[1].params).toHaveProperty("openingPictures");
    expect(names(messages[1].params.openingPictures)).toEqual(["ui/write-image now box"]);
    expect(openingPictures).toBeUndefined();
  });

  test("a cutscene that closes the held screen early sends that mark once, with its pictures, before what the cutscene draws (I-5001)", async () => {
    const t = composerOf();
    t.now.unreported = [elementOf("box")];
    t.composer.begin("display");
    t.composer.take(text("restored"));
    t.composer.hold(standing, { jsonrpc: "2.0", method: "ui/reconcile-sweep", params: { beforeBeat: true } });
    t.composer.closeHeldScreen();
    t.composer.take(text("cutscene"));
    t.composer.begin("beat", 9);
    t.composer.take(StyleBendsMessage.type.request({ bend: 1, choices: [{ element: "box", target: "box", writes: [] }] }));
    await t.composer.end();
    expect(t.sent).toHaveLength(1);
    const { messages, openingPictures } = t.sent[0]!.params;
    expect(messages.map((m: Sent) => m.method)).toEqual(["ui/write-text", "ui/reconcile-sweep", "ui/write-text", "ui/style-bends"]);
    expect(messages[1].params.beforeBeat).toBe(true);
    expect(names(messages[1].params.openingPictures)).toEqual(["ui/write-image now box"]);
    expect(openingPictures).toBeUndefined();
  });

  test("with no beat to come, the held screen is shown on its own", async () => {
    const t = composerOf();
    t.composer.begin("display");
    t.composer.hold(standing);
    await answered();
    expect(t.sent).toEqual([]);
    t.composer.showHeld();
    await answered();
    expect(t.sent.map((m) => m.params.sweep)).toEqual([true]);
  });
});

describe("a beat whose elements move", () => {
  const moving = (motions: OwnedMotion[]) => {
    const t = composerOf();
    const beat = (t.now.beat = beatOf(6, motions));
    t.composer.begin("beat");
    return { ...t, beat };
  };

  test("its words that wait for their box and its pictures are held, and the batch names the pictures to load", async () => {
    const t = moving([motion("arrive")]);
    const words = t.composer.onBeat(text("dialogue"), true);
    const portrait = t.composer.onBeat(picture("portrait"), true);
    t.composer.noteWaiting(words, [], { waits: "motion", until: [] });
    t.composer.take(words);
    t.composer.take(portrait);
    t.composer.take(t.composer.onBeat(text("note"), false));
    await t.composer.end();
    const { messages, waitsForPictures } = t.sent[0]!.params;
    expect(messages.map((m: Sent) => [m.params.target, m.params.held])).toEqual([
      ["dialogue", true],
      ["note", undefined],
      [undefined, undefined],
    ]);
    expect(messages.at(-1).method).toBe("ui/start-words");
    expect(names(waitsForPictures)).toEqual(["ui/write-image portrait"]);
    expect(names(t.beat.held)).toEqual(["ui/write-text dialogue", "ui/write-image portrait"]);
    expect(t.now.log).toEqual(["bends 6", "start 6", "sent 6 true"]);
  });

  test("the batch says how the screen ends up, from what leaves and hides", async () => {
    const t = moving([motion("leave")]);
    t.composer.noteBending([elementOf("box")]);
    t.now.settling = { gone: [elementOf("old")], hidden: [elementOf("plate")] };
    t.now.settledClaims = new Map([["menu", 1]]);
    await t.composer.end();
    const { settledBy, settledPictures } = t.sent[0]!.params;
    expect(settledBy.map((m: Sent) => m.params)).toEqual([
      { element: "old", retired: true },
      { element: "plate", style: { display: "none" }, breakpoints: { sm: 400 } },
      { changes: { menu: 1 }, reset: true },
    ]);
    expect(names(settledPictures)).toEqual(["ui/write-image after box"]);
    expect(t.beat.settledBySent).toBe(true);
  });

  test("a beat whose page waits for the old one says so and leaves out how the screen ends up", async () => {
    const t = moving([motion("leave", { drops: true })]);
    t.composer.noteBending([elementOf("box")]);
    await t.composer.end();
    expect(t.sent[0]!.params.waitsForSwap).toBe(true);
    expect(t.sent[0]!.params).not.toHaveProperty("settledPictures");
  });

  test("motions that start with the line start when its batch is sent, and one of another beat does not wait", async () => {
    const t = moving([]);
    const started: string[] = [];
    const together = motion("arrive", {
      together: true,
      start: () => {
        started.push("arrive");
        return Promise.resolve();
      },
    });
    expect(t.composer.startWithLine(t.beat, together)).toBe(true);
    expect(t.composer.startWithLine(t.beat, motion("arrive"))).toBe(false);
    expect(t.composer.startWithLine(beatOf(1), together)).toBe(false);
    t.composer.withLine(() => started.push("work"));
    expect(started).toEqual([]);
    await t.composer.end();
    expect(started).toEqual(["work", "arrive"]);
  });

  test("a later part of the same line joins the beat still moving and takes its number", async () => {
    const t = composerOf();
    const beat = (t.now.beat = beatOf(8, [motion("arrive")]));
    beat.composition = {} as never;
    t.composer.begin("beat", 20);
    t.composer.joinBeat();
    expect(t.composer.composingBeat()).toBe(beat);
    t.composer.take(t.composer.onBeat(text("more"), true));
    await t.composer.end();
    expect(t.sent[0]!.params.beat).toBe(8);
    expect(names(beat.held)).toEqual(["ui/write-text more"]);
    await expect(Promise.all(beat.joins!)).resolves.toEqual([undefined]);
    expect(t.now.log).toEqual(["bends none"]);
  });
});

describe("a screen whose styles pick pictures", () => {
  test("a settled screen sends each holder's picture once, in place of the write that would load it", async () => {
    const t = composerOf();
    t.now.endsTransitions = true;
    t.now.styled = [elementOf("box"), elementOf("frame")];
    t.store.state.styleImage = { frame: { wrote: "plain" } } as never;
    t.composer.begin("display");
    const badge = elementOf("badge");
    t.composer.noteSettledStyle(badge);
    t.composer.noteBending([badge]);
    t.composer.take(picture("box", { elements: ["box"] }));
    t.composer.take(picture("both", { elements: ["box", "other"] }));
    await t.composer.end();
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/write-image both"]);
    expect(names(t.sent[0]!.params.settledPictures)).toEqual(["ui/write-image now badge", "ui/write-image now box"]);
  });

  test("a line's batch names the pictures of the boxes the page has not reported yet, once each", async () => {
    const t = composerOf();
    t.now.unreported = [elementOf("box"), elementOf("frame")];
    t.composer.begin("beat", 3);
    t.composer.take(text("line"));
    await t.composer.end();
    const { params } = t.sent[0]!;
    expect(names(params.openingPictures)).toEqual(["ui/write-image now box", "ui/write-image now frame"]);
    expect(params).not.toHaveProperty("settledPictures");
    t.now.unreported = [];
    t.composer.begin("beat", 4);
    t.composer.take(text("next"));
    await t.composer.end();
    expect(t.sent[1]!.params).not.toHaveProperty("openingPictures");
  });

  test("a line with motions names them apart from the pictures its screen ends up with, and leaves out a box whose arrival picks its picture", async () => {
    const t = composerOf();
    t.now.beat = beatOf(6, [motion("arrive")]);
    t.now.unreported = [elementOf("box"), elementOf("plate")];
    t.composer.begin("beat");
    t.composer.noteBending([elementOf("badge")]);
    t.composer.take(StyleBendsMessage.type.request({ bend: 1, choices: [{ element: "plate", target: "plate", writes: [] }] }));
    await t.composer.end();
    const { openingPictures, settledPictures } = t.sent[0]!.params;
    expect(names(openingPictures)).toEqual(["ui/write-image now box"]);
    expect(names(settledPictures)).toEqual(["ui/write-image after badge"]);
  });

  test("a line whose page waits names the pictures of its boxes among those its screen ends up with, and the batch that lets the page in names them again (I-4917)", async () => {
    const t = composerOf();
    const box = elementOf("box");
    t.now.beat = beatOf(6, [motion("leave")]);
    t.now.unreported = [box];
    t.now.waiting.add(box);
    t.composer.begin("beat");
    t.composer.take(text("line"));
    await t.composer.end();
    expect(t.sent[0]!.params).not.toHaveProperty("openingPictures");
    expect(names(t.sent[0]!.params.settledPictures)).toEqual(["ui/write-image after box"]);

    t.composer.enterGroup(() => [update("other")], 100);
    expect(t.sent[1]!.params).not.toHaveProperty("openingPictures");
    t.composer.enterGroup(() => {
      t.now.waiting.clear();
      return [update("page")];
    }, 200);
    expect(names(t.sent[2]!.params.openingPictures)).toEqual(["ui/write-image now box"]);
  });

  test("a page let in because its line is completed names the pictures of its boxes too (I-4917)", () => {
    const t = composerOf();
    t.now.unreported = [elementOf("box"), elementOf("inner")];
    t.now.waiting.add(t.now.unreported[1]!);
    t.composer.settleGroup(() => [update("page")]);
    expect(names(t.sent[0]!.params.messages)).toEqual(["ui/update page"]);
    expect(names(t.sent[0]!.params.openingPictures)).toEqual(["ui/write-image now box"]);
  });

  test("a settled screen, which already sends each holder's picture, names none apart", async () => {
    const t = composerOf();
    t.now.endsTransitions = true;
    t.now.styled = [elementOf("box")];
    t.now.unreported = [elementOf("box")];
    t.composer.begin("display");
    await t.composer.end();
    expect(names(t.sent[0]!.params.settledPictures)).toEqual(["ui/write-image now box"]);
    expect(t.sent[0]!.params).not.toHaveProperty("openingPictures");
  });

  const picturesOf = (options: { moving?: boolean; seen?: boolean } = {}) => {
    const store = new UIStateStore();
    store.state.styleImage = { box: { shows: [{ control: "show", assets: ["plain"] }] } } as never;
    const resolved: { picture: string; instant: boolean }[] = [];
    const pictures = new SettledPictures(
      store,
      {
        changedOnceSettled: (bending) => [...bending, elementOf("hidden")],
        nameShownOn: () => [],
        stylePicturesOf: () => new Set(["plain", "lit"]),
        styleImageSeen: () => options.seen ?? true,
      },
      { withoutChange: (work) => work() },
      {
        program: () => ({ styleImages: {} }) as never,
        image: () => ({
          shownIn: (events) => events[0] as never,
          styleInstructions: (_element, name, _before, instant) => {
            resolved.push({ picture: name, instant });
            return [];
          },
        }),
        moving: () => options.moving ?? true,
        attached: (element) => element.id !== "detached",
        keptHidden: (element) => element.id === "kept",
        hiddenOnceSettled: () => (element) => element.id === "hidden",
      },
    );
    return { pictures, resolved };
  };

  const targets = (messages: IMessage[]) =>
    messages.map((m) => [(m as unknown as Sent).params.elements, (m as unknown as Sent).params.instant]);

  test("after a beat, a holder that stays gets each picture but the one it shows", () => {
    const t = picturesOf();
    expect(targets(t.pictures.afterBeat(beatOf(1), [elementOf("box")], []))).toEqual([[["box"], false]]);
    expect(t.resolved).toEqual([{ picture: "lit", instant: false }]);
  });

  test("after a beat, a holder whose bend the beat carries gets none", () => {
    const t = picturesOf();
    const bend = StyleBendsMessage.type.request({ choices: [{ element: "box" }] } as never);
    expect(t.pictures.afterBeat(beatOf(1), [elementOf("box")], [bend])).toEqual([]);
  });

  test("a holder the script keeps hidden gets none, after a beat or now", () => {
    const t = picturesOf();
    expect(t.pictures.afterBeat(beatOf(1), [elementOf("kept")], [])).toEqual([]);
    expect(t.pictures.now([elementOf("kept")])).toEqual([]);
    expect(targets(t.pictures.now([elementOf("box")]))).toEqual([[["box"], true], [["box"], true]]);
  });

  test("a holder not seen yet, or on a screen that does not move, gets its picture at once", () => {
    for (const options of [{ seen: false }, { moving: false }]) {
      const t = picturesOf(options);
      t.pictures.afterBeat(beatOf(1), [elementOf("box")], []);
      expect(t.resolved).toEqual([{ picture: "lit", instant: true }]);
    }
  });

  test("on a settled screen, each holder still on it gets every picture", () => {
    const t = picturesOf();
    expect(targets(t.pictures.now([elementOf("box"), elementOf("detached")]))).toEqual([
      [["box"], true],
      [["box"], true],
    ]);
    expect(t.resolved.map((r) => r.picture)).toEqual(["plain", "lit"]);
  });
});
