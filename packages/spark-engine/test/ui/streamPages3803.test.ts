import { describe, expect, test } from "vitest";
import { BEAT_LEAD_MS } from "../../src/game/core/utils/sharedClock";
import { coordinator, tick } from "./harness/reactiveDrivers";
import {
  answer,
  askedIn,
  beatBatches,
  clickOn,
  effectsIn,
  entryIds,
  entryTexts,
  mountOf,
  openPhone,
  phone,
  playing,
  playUntil,
  settleAll,
  shown,
  swapsSent,
  writesOf,
} from "./harness/streamPages";
import { atRest, destroyed, moves, wire } from "./harness/swapStage";
import { flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const TURN = `
MIA [receive]: one
MIA [receive]: two >
SAM [receive]: [[show portrait SAM]] three
MIA [receive]: four
`;

const REPLY = `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: [[show portrait MIA]] three >
`;

const portraitShows = (messages: any[]): string[] => playing(messages, "show").filter((id) => /portrait|actor/.test(id));

const echoAsked = (messages: any[]): boolean =>
  askedIn(messages).some((id) => id.includes("echo")) ||
  writesOf(messages, "three").some((m) => !m.params.held && m.params.time !== undefined && m.params.elements.some((id: string) => id.includes("echo")));

const notices = (h: UIHarness): any[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params);

const nothingLeft = async (h: UIHarness, entries: string[]) => {
  await settleAll(h);
  expect(atRest(h)).toEqual([]);
  expect(entryTexts(h)).toEqual(entries);
};

const timed = (h: UIHarness) => {
  const clock = { now: 0 };
  h.game.context.system.now = () => clock.now;
  const sounds: number[] = [];
  const audio = h.game.module.audio as any;
  let next = 0;
  audio.schedule = () => (next += 1);
  audio.isReady = () => true;
  audio.triggerAll = (ids: number[], at: number) => {
    if (ids.length > 0) {
      sounds.push(at);
    }
  };
  const until = async (line: string) => {
    for (let i = 0; i < 300 && shown(h) !== line; i += 1) {
      await tick(h, 100, 20);
    }
    expect(shown(h)).toBe(line);
    await tick(h, 0, 60);
  };
  return { clock, sounds, until };
};

describe("a page turn of a stream with no `#swap` starts in the line's first frame (#3803)", () => {
  test("one batch holds what leaves, the carried entry's move, the next line's entry, its words and the portrait", async () => {
    const h = await playUntil(phone({ stream: "#replace=run #carry=1" }, TURN), "two");
    const [leaving] = entryIds(h, "one");
    const [carried] = entryIds(h, "two");
    await clickOn(h);
    expect(shown(h)).toBe("three");
    const batches = beatBatches(h);
    expect(batches).toHaveLength(1);
    const [batch] = batches;
    const [next] = entryIds(h, "three");
    expect(effectsIn([batch])).toContainEqual({ element: leaving, presence: "hide", lifts: true, removed: true });
    expect(playing([batch], "show")).toContain(next);
    expect(portraitShows([batch]).length).toBeGreaterThan(0);
    expect(moves([batch])).toHaveLength(1);
    expect(askedIn([batch])).toContain(next);
    expect(destroyed([batch])).toEqual([]);
    expect([batch.params.waitsForSwap, batch.params.swap, batch.params.after]).toEqual([undefined, undefined, undefined]);
    const marks = (id: string | undefined) =>
      wire([batch]).filter((m) => m?.method === "ui/update" && m.params.element === id).map((m) => m.params.attributes ?? {});
    expect(marks(carried)).toContainEqual({ "data-carried": "" });
    expect(marks(next)).toContainEqual({ "data-latest": "" });
    expect(marks(leaving)).toEqual([]);
    await nothingLeft(h, ["two", "three", "four"]);
  });

  test("each old entry goes when its own motion ends, while the new one still arrives", async () => {
    const h = await playUntil(phone({}, TURN), "two");
    const [one] = entryIds(h, "one");
    const [two] = entryIds(h, "two");
    await clickOn(h);
    h.reset();
    expect(await answer(h, "hide", one)).toBe(1);
    expect(destroyed(h.messages)).toEqual([one]);
    expect(await answer(h, "hide", two)).toBe(1);
    expect(destroyed(h.messages)).toEqual([one, two]);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    await nothingLeft(h, ["three", "four"]);
  });

  test("`[[clear phone]]` turns the page the same way", async () => {
    const h = await playUntil(phone({ stream: "" }, "MIA [receive]: one >\n[[clear phone]] SAM [receive]: three"), "one");
    const [one] = entryIds(h, "one");
    await clickOn(h);
    expect(shown(h)).toBe("three");
    const batches = beatBatches(h);
    expect(batches).toHaveLength(1);
    const [next] = entryIds(h, "three");
    expect(playing(batches, "hide")).toContain(one);
    expect(playing(batches, "show")).toContain(next);
    expect(askedIn(batches)).toContain(next);
    await nothingLeft(h, ["three"]);
  });

  test("a click finishes the turn and shows the page the run ends on", async () => {
    const h = await playUntil(phone({}, TURN), "two");
    await clickOn(h);
    await clickOn(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(shown(h)).toBe("four");
    await nothingLeft(h, ["three", "four"]);
  });
});

describe("an entry on a line that turns no page (#3803)", () => {
  test("arrives in the batch that moves the entries above it", async () => {
    const h = await playUntil(phone({ stream: "#stack=bottom" }, TURN), "two");
    await clickOn(h);
    const [batch] = beatBatches(h);
    const [next] = entryIds(h, "three");
    expect(moves([batch])).toHaveLength(1);
    expect(playing([batch], "show")).toContain(next);
    expect(askedIn([batch])).toContain(next);
    await nothingLeft(h, ["one", "two", "three", "four"]);
  });
});

describe("a page turn of a stream with `#swap=wait` (#3803)", () => {
  const WAIT = "#replace=run #swap=wait";

  test("only the page waits: the portrait and the words outside the stream start with the line", async () => {
    const h = await playUntil(phone({ stream: WAIT }, TURN), "two");
    const leaving = [...entryIds(h, "one"), ...entryIds(h, "two")];
    await clickOn(h);
    expect(shown(h)).toBe("three");
    const batches = beatBatches(h);
    expect(batches).toHaveLength(2);
    const [line, page] = batches;
    const next = entryIds(h, "three");
    expect([line.params.waitsForSwap, page.params.swap]).toEqual([true, true]);
    expect([...page.params.after].sort()).toEqual([...leaving].sort());
    expect(effectsIn([line]).filter((effect) => leaving.includes(effect.element))).toEqual(
      expect.arrayContaining(leaving.map((element) => ({ element, presence: "hide", lifts: true, removed: true, stays: true }))),
    );
    expect(portraitShows([line]).length).toBeGreaterThan(0);
    expect(echoAsked([line])).toBe(true);
    expect(playing([line], "show")).not.toContain(next[0]);
    expect(moves([line])).toHaveLength(1);

    expect(destroyed([page]).sort()).toEqual([...leaving].sort());
    expect(playing([page], "show")).toEqual(next);
    expect(askedIn([page])).toEqual(next);
    expect(moves([page])).toHaveLength(1);
    expect(writesOf([page], "three").every((m) => m.params.held)).toBe(true);

    await settleAll(h);
    const starts = h.startedTexts().filter(({ text }) => text === "three");
    expect(starts.filter(({ elements }) => elements?.includes(next[0]!))).toHaveLength(1);
    await nothingLeft(h, ["three", "four"]);
  });

  test("the words of the next entry start once it is on the page, and the line's own words do not wait for them", async () => {
    const h = await playUntil(phone({ stream: WAIT }, TURN), "two");
    await clickOn(h);
    const asked = h.heldWords();
    const page = asked.filter((request) => request.params.texts.some((text: any) => text.elements.includes(entryIds(h, "three")[0])));
    expect(page).toHaveLength(1);
    expect(page[0].params.line).toBeDefined();
    const outside = writesOf(h.messages, "three").filter((m) => m.params.elements.some((id: string) => id.includes("echo")));
    expect(outside.length + asked.length - page.length).toBeGreaterThan(0);
    await nothingLeft(h, ["three", "four"]);
  });

  test("a line whose words are not in the stream starts them with the line", async () => {
    const h = await playUntil(
      phone({ stream: "#swap=wait" }, "MIA [receive]: one >\nSAM: [[clear phone]] [[show portrait SAM]] outside words"),
      "one",
    );
    await clickOn(h);
    const [line, page] = beatBatches(h);
    expect([line.params.waitsForSwap, page.params.swap]).toEqual([true, true]);
    expect(portraitShows([line]).length).toBeGreaterThan(0);
    expect(writesOf([page], "outside words")).toEqual([]);
    expect(coordinator(h)._finishedExecution).toBe(false);
    h.releaseWords();
    await wait(h, 30);
    expect(h.heldPresence().some(({ params }) => params.effects.every(({ presence }: any) => presence === "hide"))).toBe(true);
    expect(h.startedTexts().map(({ text }) => text)).toContain("outside words");
    expect(coordinator(h)._finishedExecution).toBe(true);
    await nothingLeft(h, []);
  });

  test("an entry whose words go in a `content` of a `#kind` comes with the page, and its words after it", async () => {
    const source = phone({ stream: WAIT }, TURN).replace(
      "template.bubble.incoming #kind=dialogue #variant=receive  { text }",
      "template.said.bubble.incoming #kind=dialogue #variant=receive { content { text } }",
    );
    expect(source).toContain("#kind=dialogue");
    const h = await playUntil(source, "two");
    await clickOn(h);
    const [line, page] = beatBatches(h);
    const next = entryIds(h, "three");
    expect([line.params.waitsForSwap, page.params.swap]).toEqual([true, true]);
    expect(playing([page], "show")).toEqual(next);
    expect(askedIn([line]).filter((id) => id.startsWith(next[0]!))).toEqual([]);
    expect(askedIn([page]).length).toBeGreaterThan(0);
    await nothingLeft(h, ["three", "four"]);
  });

  test("old entries with no motion of their own make the page arrive in the first frame", async () => {
    const still = `  (@initial) { opacity = 0 }`;
    const h = await playUntil(phone({ stream: WAIT, bubble: still }, TURN), "two");
    const leaving = [...entryIds(h, "one"), ...entryIds(h, "two")];
    await clickOn(h);
    const batches = beatBatches(h);
    expect(batches).toHaveLength(1);
    expect(destroyed(batches).sort()).toEqual([...leaving].sort());
    expect(playing(batches, "show")).toContain(entryIds(h, "three")[0]);
    await nothingLeft(h, ["three", "four"]);
  });

  test("a motion that never ends is not waited for", async () => {
    const endless = `  (@hide) { animation = "swaying 1s infinite" }`;
    const h = await playUntil(
      phone({ stream: WAIT, bubble: endless, extra: "define animation.swaying {\n  keyframes = { { rotate = \"0deg\" }, { rotate = \"9deg\" } }\n}" }, TURN),
      "two",
    );
    await clickOn(h);
    expect(swapsSent(h)).toEqual([]);
    expect(entryTexts(h)).toEqual(["three", "four"]);
    await nothingLeft(h, ["three", "four"]);
  });

  test("a click finishes the turn and shows the page the run ends on", async () => {
    const h = await playUntil(phone({ stream: WAIT }, TURN), "two");
    await clickOn(h);
    await clickOn(h);
    expect(wire(h.messages).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(shown(h)).toBe("four");
    await nothingLeft(h, ["three", "four"]);
  });

  test("a line whose words are there at once waits for its page before its pause counts", async () => {
    const h = await playUntil(phone({ stream: WAIT }, TURN.replace("three", "<speed=0>three")), "two");
    await clickOn(h);
    for (let i = 0; i < 20; i += 1) {
      await tick(h, 100, 20);
    }
    expect(shown(h)).toBe("three");
    expect(beatBatches(h)).toHaveLength(2);
    expect(await answer(h, "hide")).toBeGreaterThan(0);
    await tick(h, 100, 20);
    expect(shown(h)).toBe("three");
    await tick(h, 200, 20);
    expect(shown(h)).toBe("four");
    await nothingLeft(h, ["three", "four"]);
  });

  test("a click on a line that is done while the old page still leaves finishes the turn and goes on", async () => {
    const h = await playUntil(
      phone({ stream: "#swap=wait" }, "MIA [receive]: one >\nSAM: [[clear phone]] outside words >\nSAM: later words"),
      "one",
    );
    await clickOn(h);
    for (let i = 0; i < 60 && !coordinator(h)._finishedExecution; i += 1) {
      h.releaseWords();
      await tick(h, 100, 20);
    }
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    h.reset();
    await clickOn(h);
    expect(wire(h.messages).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    expect(shown(h)).toBe("later words");
    await nothingLeft(h, []);
  });

  const WENT_ON = "MIA [receive]: one >\n[[clear phone]] <speed=0>They look up. >>";
  const ACTION = {
    stream: "#swap=wait",
    beside: "content #kind=action #clear { text }\n    options { choice { text } }",
    extra: 'define audio.beep {\n  src = "https://example.com/beep.wav"\n}',
  };
  const endLeaves = (h: UIHarness) => wire(h.messages).filter((m) => m?.method === "ui/end-leave");
  const beside = (h: UIHarness): string => (coordinator(h)._instructions?.text?.["action"] ?? []).map((event: any) => event.text).join("");
  const choices = (h: UIHarness): number => coordinator(h)._instructions?.choices?.length ?? 0;
  const wait = async (h: UIHarness, times = 20) => {
    for (let i = 0; i < times; i += 1) {
      await tick(h, 50, 20);
    }
  };
  const leavesByItself = async (lines: string) => {
    const h = await playUntil(phone(ACTION, `${WENT_ON}\n${lines}`), "one");
    const { sounds } = timed(h);
    await clickOn(h);
    await wait(h);
    expect(beside(h)).toBe("They look up.");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    sounds.length = 0;
    return { h, sounds };
  };
  const CHOICE = "choose\n  + [Stay.]\n    MIA [receive]: <speed=0>stayed >\n  + [Go.]\n    MIA [receive]: <speed=0>went >\nend";

  test.each([
    ["a line of the stream", "MIA [receive]: three >", (h: UIHarness) => shown(h) === "three"],
    ["a picture", "[[show portrait MIA]] >", (h: UIHarness) => portraitShows(h.messages).length > 0],
    ["a sound", "((play sound beep)) >", (_: UIHarness, sounds: number[]) => sounds.length > 0],
    ["a choice", CHOICE, (h: UIHarness) => choices(h) === 2],
  ] as [string, string, (h: UIHarness, sounds: number[]) => boolean][])("a line that ends with `>>` goes on to %s once its own page is there", async (_name, lines, came) => {
    const { h, sounds } = await leavesByItself(lines);
    expect(came(h, sounds)).toBe(false);
    await answer(h, "hide");
    await wait(h, 2);
    h.releaseLayout();
    await wait(h, 4);
    expect(came(h, sounds)).toBe(true);
    await settleAll(h);
    expect(atRest(h)).toEqual([]);
  });

  test("a line of its own stream after a `>>` starts its sounds with its words", async () => {
    const { h, sounds } = await leavesByItself("MIA [receive]: three >");
    await answer(h, "hide");
    await wait(h, 2);
    expect(shown(h)).toBe("three");
    expect(sounds).toEqual([]);
    h.releaseWords();
    await flushMicrotasks(60);
    expect(sounds).toHaveLength(1);
    await wait(h);
    expect(coordinator(h)._finishedExecution).toBe(true);
    await nothingLeft(h, ["three"]);
  });

  test("a click while a line that ends with `>>` still waits for its page finishes the page and goes on, and skips no line", async () => {
    const { h } = await leavesByItself("MIA [receive]: <speed=0>three >\nMIA [receive]: <speed=0>four >");
    h.reset();
    await clickOn(h);
    expect(endLeaves(h)).toHaveLength(1);
    expect(shown(h)).toBe("three");
    await settleAll(h);
    await wait(h, 4);
    expect(coordinator(h)._finishedExecution).toBe(true);
    await clickOn(h);
    expect(shown(h)).toBe("four");
    await nothingLeft(h, ["three", "four"]);
  });

  test("two lines that end with `>>` and each turn a page do so one after the other", async () => {
    const { h } = await leavesByItself("MIA [receive]: <speed=0>two >>\n[[clear phone]] <speed=0>They look down. >>\nMIA [receive]: three >");
    await answer(h, "hide");
    for (let i = 0; i < 40 && beside(h) !== "They look down."; i += 1) {
      h.releaseWords();
      h.releaseLayout();
      await answer(h, "show");
      await tick(h, 50, 20);
    }
    await wait(h);
    expect(beside(h)).toBe("They look down.");
    h.reset();
    await clickOn(h);
    expect(endLeaves(h)).toHaveLength(1);
    expect(shown(h)).toBe("three");
    await nothingLeft(h, ["three"]);
  });

  test("a click on a line with choices whose page waits shows the page and the choices, and the choice is still the player's", async () => {
    const h = await playUntil(phone({ ...ACTION, stream: "#replace=run #swap=wait" }, `MIA [receive]: one >\nMIA [receive]: which\n${CHOICE}`), "one");
    await clickOn(h);
    await wait(h);
    expect(shown(h)).toBe("which");
    expect(choices(h)).toBe(2);
    expect(coordinator(h)._finishedExecution).toBe(false);
    h.reset();
    await clickOn(h);
    expect(endLeaves(h)).toHaveLength(1);
    expect(coordinator(h)._finishedExecution).toBe(true);
    await clickOn(h);
    expect(shown(h)).toBe("which");
    expect(atRest(h)).toEqual([]);
    expect(entryTexts(h)).toEqual(["which"]);
    (coordinator(h) as any).choose(1);
    await wait(h, 4);
    expect(shown(h)).toBe("went");
    await nothingLeft(h, ["went"]);
  });

  test("a choice made while its page still waits ends the old page and leaves nothing behind", async () => {
    const h = await playUntil(phone({ ...ACTION, stream: "#replace=run #swap=wait" }, `MIA [receive]: one >\nMIA [receive]: which\n${CHOICE}`), "one");
    await clickOn(h);
    await wait(h, 4);
    h.reset();
    (coordinator(h) as any).choose(0);
    await wait(h, 4);
    expect(endLeaves(h)).toHaveLength(1);
    expect(shown(h)).toBe("stayed");
    await nothingLeft(h, ["stayed"]);
  });

  const chooseBeforeFirstBatch = (h: UIHarness) => {
    const { motions } = h.game.module.ui as any;
    const onTurn = motions.onTurn.bind(motions);
    let chosen = false;
    motions.onTurn = (...asked: any[]) => {
      onTurn(...asked);
      if (!chosen) {
        chosen = true;
        queueMicrotask(() => {
          (coordinator(h) as any).choose(0);
          coordinator(h)?.onUpdate({ deltaMS: 0 });
        });
      }
    };
  };

  test.each([
    ["#replace=run #swap=wait", "", ["stayed"]],
    ["#swap=wait", "[[clear phone]] ", ["which", "stayed"]],
  ])("a choice made before the first batch of its line takes the old page away in the batch that shows the next one (%s)", async (stream, clear, entries) => {
    const h = await playUntil(phone({ ...ACTION, stream }, `MIA [receive]: one >\n${clear}MIA [receive]: which\n${CHOICE}`), "one");
    const old = entryIds(h, "one");
    expect(old).toHaveLength(1);
    chooseBeforeFirstBatch(h);
    await clickOn(h);
    expect(shown(h)).toBe("stayed");
    const first = h.messages.findIndex((message) => writesOf([message], "stayed").length > 0);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(destroyed(h.messages.slice(0, first))).toEqual([]);
    expect(destroyed([h.messages[first]])).toEqual(old);
    await nothingLeft(h, entries);
  });

  test("a choice made before the page of its line went out shows the next line, whole after a click", async () => {
    const h = await playUntil(phone({ ...ACTION, stream: "#replace=run #swap=wait" }, `MIA [receive]: one >\nMIA [receive]: which\n${CHOICE}`), "one");
    chooseBeforeFirstBatch(h);
    await clickOn(h);
    await clickOn(h);
    expect(shown(h)).toBe("stayed");
    expect(mountOf(h).awaitingLeave).toBeFalsy();
    expect(entryIds(h, "stayed")).toHaveLength(1);
    await nothingLeft(h, ["stayed"]);
  });

  test("a live value is read when the page turns, and a wrong one is reported once and reads as `together`", async () => {
    const lines = `
      MIA [receive]: one >
      & mode = "wait"
      MIA [receive]: two >
      & mode = "later"
      MIA [receive]: three >
      MIA [receive]: four >`;
    const source = phone({ stream: "#replace=run #swap={mode}", extra: "store mode = nil" }, lines);
    const h = await playUntil(source, "one");
    const told: string[] = [];
    const turns: number[] = [];
    for (const line of ["two", "three", "four"]) {
      h.reset();
      await clickOn(h);
      expect(shown(h)).toBe(line);
      turns.push(swapsSent(h).length);
      await settleAll(h);
      told.push(...notices(h).map((notice) => JSON.stringify(notice)));
      for (let i = 0; i < 60 && !coordinator(h)._finishedExecution; i += 1) {
        await tick(h, 100, 20);
      }
    }
    expect(turns).toEqual([1, 0, 0]);
    expect(told).toHaveLength(1);
    for (const word of ["#swap", "later", "together", "wait"]) {
      expect(told[0]).toContain(`\`${word}\``);
    }
    expect(entryTexts(h)).toEqual(["four"]);
  });
});

describe("a reply with `#add=after` is in its place before the next line's entry arrives (#3803)", () => {
  test.each([
    ["with a turn", "#replace=run", ["reply", "three"]],
    ["without one", "", ["one", "reply", "three"]],
  ])("%s: the reply and the portrait start at the click, the entry and its words once the reply is in place", async (_, stream, entries) => {
    const h = await playUntil(phone({ stream }, REPLY), "reply");
    await clickOn(h);
    expect(shown(h)).toBe("three");
    const batches = beatBatches(h);
    expect(batches).toHaveLength(1);
    const [reply] = entryIds(h, "reply");
    const [next] = entryIds(h, "three");
    expect(playing(batches, "show")).toContain(reply);
    expect(playing(batches, "show")).not.toContain(next);
    expect(portraitShows(batches).length).toBeGreaterThan(0);
    expect(askedIn(batches)).not.toContain(next);
    expect(echoAsked(batches)).toBe(true);
    h.reset();
    h.releaseLayout();
    await answer(h, "show", "outgoing");
    expect(playing(h.messages, "show")).toEqual([next]);
    expect(askedIn(h.messages)).toEqual([next]);
    await nothingLeft(h, entries);
  });

  test("with `#swap=wait` the page holds the reply, and the entry follows it", async () => {
    const h = await playUntil(phone({ stream: "#replace=run #swap=wait" }, REPLY), "reply");
    await clickOn(h);
    const [line, page] = beatBatches(h);
    const [reply] = entryIds(h, "reply");
    const [next] = entryIds(h, "three");
    expect(portraitShows([line]).length).toBeGreaterThan(0);
    expect(playing([page], "show")).toEqual([reply]);
    expect(askedIn([page])).toEqual([]);
    await answer(h, "hide");
    h.releaseLayout();
    h.reset();
    await answer(h, "show", "outgoing");
    expect(playing(h.messages, "show")).toEqual([next]);
    expect(askedIn(h.messages)).toEqual([next]);
    await nothingLeft(h, ["reply", "three"]);
  });

  test.each(["", "#replace=run", "#replace=run #swap=wait"])("the next line's entry travels from where its `#from` element was once the reply is in place (`%s`)", async (stream) => {
    const h = await playUntil(phone({ stream, incoming: "#from=draft" }, REPLY), "reply");
    const marks = (messages: any[], name: string): [string, string | null][] =>
      wire(messages).flatMap((m: any) =>
        m?.method === "ui/update" && m.params.attributes && name in m.params.attributes ? [[m.params.element, m.params.attributes[name]] as [string, string | null]] : [],
      );
    await clickOn(h);
    const [next] = entryIds(h, "three");
    const origins = marks(h.messages, "data-stream-origin");
    expect(origins.map(([, value]) => value)).toEqual([""]);
    expect(origins[0]![0]).toContain("draft");
    expect(marks(h.messages, "data-stream-from")).toEqual([]);
    await answer(h, "hide");
    h.releaseLayout();
    h.reset();
    await answer(h, "show", "outgoing");
    expect(playing(h.messages, "show")).toEqual([next]);
    const travelling = h.messages.findIndex((m) => marks([m], "data-stream-from").some(([, value]) => value !== null));
    expect(marks([h.messages[travelling]], "data-stream-from")).toEqual([[next, origins[0]![0]]]);
    expect(marks(h.messages.slice(travelling + 1), "data-stream-from")).toEqual([[next, null]]);
    expect(marks(h.messages, "data-stream-origin")).toEqual([[origins[0]![0], null]]);
    await nothingLeft(h, stream ? ["reply", "three"] : ["one", "reply", "three"]);
  });

  test("a portrait and a style picture that still change elsewhere on the page do not hold the next entry back", async () => {
    const extra = `override style.card {
  image = "MIA"
  (@speaker(SAM)) { image = "SAM" }
}`;
    const h = await playUntil(phone({ stream: "", beside: "card { image }", extra }, REPLY), "reply");
    await clickOn(h);
    expect(wire(beatBatches(h)).filter((m) => m?.method === "ui/style-bends")).toHaveLength(1);
    h.reset();
    h.releaseLayout();
    await answer(h, "show", "outgoing");
    expect(h.heldPresence().some((request) => /portrait|actor/.test(request.params.effects[0].element))).toBe(true);
    expect(playing(h.messages, "show")).toEqual(entryIds(h, "three"));
    await clickOn(h);
    await nothingLeft(h, ["one", "reply", "three"]);
  });
});

describe("two streams in one layout (#3803)", () => {
  const beside = `stream.log #advance=auto #pause=0.2s #replace=run #swap=wait {
      template.note #kind=dialogue { text }
    }`;

  test("only the one with `#swap=wait` waits", async () => {
    const h = await playUntil(phone({ beside, extra: "define style.phone {\n  (>> note) {\n    transition = \"opacity 0.2s\"\n    (@initial) { opacity = 0 }\n    (@hide) { opacity = 0 }\n  }\n}" }, TURN), "two");
    await clickOn(h);
    const [line, page] = beatBatches(h);
    expect(playing([line], "show")).toContain(entryIds(h, "three", 0)[0]);
    expect(playing([page], "show")).toEqual(entryIds(h, "three", 1));
    expect(page.params.after.every((id: string) => id.includes("note"))).toBe(true);
    await settleAll(h);
    expect(entryTexts(h, 0)).toEqual(["three", "four"]);
    expect(entryTexts(h, 1)).toEqual(["three", "four"]);
    expect(atRest(h)).toEqual([]);
  });
});

describe("a line's words and its sounds start together (#3803)", () => {
  test("on a later line of a run, after the story was paused", async () => {
    const h = await playUntil(phone({}, "MIA [receive]: one >\nMIA [receive]: two\nMIA [receive]: three >"), "one");
    const { clock, sounds, until } = timed(h);
    h.game.pause();
    clock.now += 700;
    h.game.unpause();
    await clickOn(h);
    await settleAll(h);
    h.reset();
    sounds.length = 0;
    await until("three");
    const times = writesOf(h.messages, "three").flatMap((m) => m.params.time ?? []);
    expect(new Set(times)).toEqual(new Set([clock.now + BEAT_LEAD_MS]));
    h.releaseWords();
    await flushMicrotasks(60);
    expect(sounds).toEqual([clock.now + BEAT_LEAD_MS]);
    await nothingLeft(h, ["two", "three"]);
  });

  test.each([
    ["holds only the room of a later line", "#replace=run #swap=wait", "MIA [aside]: two\nMIA [receive]: three >", ["three"]],
    ["stays empty", "#swap=wait", "[[clear phone]] MIA [aside]: two >", []],
  ])("on a line beside a page that waits and %s, before that page is there", async (_name, stream, next, entries) => {
    const beside = `stream.log #advance=auto #pause=0.2s {
      template.note #kind=dialogue #variant=aside { text }
    }`;
    const h = await playUntil(phone({ stream, beside }, `MIA [receive]: one >\n${next}`), "one");
    const { clock, sounds } = timed(h);
    await clickOn(h);
    expect(shown(h)).toBe("two");
    expect(swapsSent(h)).toHaveLength(1);
    const line = clock.now + BEAT_LEAD_MS;
    clock.now += 90;
    h.releaseWords();
    await flushMicrotasks(60);
    expect(sounds).toEqual([line]);
    await answer(h, "hide");
    await answer(h, "show");
    expect(sounds).toEqual([line]);
    await nothingLeft(h, entries);
  });

  const NOW = `define typewriter.receive {
  letter_pause = 0.05
  start_after = "nothing"
}`;

  test("with `start_after = \"nothing\"` in a page that waits, once that page is there", async () => {
    const h = await playUntil(phone({ stream: "#replace=run #swap=wait", extra: NOW }, "MIA [receive]: one >\nMIA [receive]: typed later >"), "one");
    const { clock, sounds } = timed(h);
    await clickOn(h);
    const [, page] = beatBatches(h);
    expect(writesOf([page], "typed later").map((m) => m.params.held)).toEqual([true]);
    expect(askedIn([page])).toEqual(writesOf([page], "typed later")[0].params.elements);
    clock.now += 500;
    await answer(h, "hide");
    expect(sounds).toEqual([]);
    h.releaseWords({ resize: 500 });
    await flushMicrotasks(60);
    expect(sounds).toHaveLength(1);
    expect(sounds[0]).toBeGreaterThan(500);
    await nothingLeft(h, ["typed later"]);
  });

  test("with `start_after = \"nothing\"` after a reply that joins, once the reply is in place", async () => {
    const h = await playUntil(phone({ stream: "", extra: NOW }, "MIA [receive]: one\nSAM [send]: reply >\nMIA [receive]: typed later >"), "reply");
    const { clock, sounds } = timed(h);
    await clickOn(h);
    const [next] = entryIds(h, "typed later");
    const writes = () => writesOf(h.messages, "typed later").filter((m) => m.params.elements.some((id: string) => id.startsWith(next!)));
    expect(writes().map((m) => m.params.held)).toEqual([true]);
    const asked = () => askedIn(h.messages).some((id) => id.startsWith(next!));
    expect(asked()).toBe(false);
    clock.now += 400;
    h.releaseLayout();
    await answer(h, "show", "outgoing");
    expect(asked()).toBe(true);
    h.releaseWords();
    await flushMicrotasks(60);
    expect(sounds).toEqual([clock.now + BEAT_LEAD_MS]);
    await nothingLeft(h, ["one", "reply", "typed later"]);
  });
});

describe.each(["", " #swap=wait"])("in the middle of a page turn with `#replace=run%s` (#3803)", (swap) => {
  const stream = `#replace=run${swap}`;

  test("a save loads as the settled page", async () => {
    const source = phone({ stream }, TURN);
    const h = await playUntil(source, "two");
    await clickOn(h);
    const next = entryTexts(h);
    const loaded = await openPhone(source, { loadCheckpoint: h.game.save(), holdPresence: false, holdLayout: false, holdWords: false });
    await flushMicrotasks(80);
    expect(entryTexts(loaded)).toEqual(next);
    expect(mountOf(loaded).entries).toHaveLength(next.length);
    expect(playing(loaded.messages, "hide")).toEqual([]);
    expect(swapsSent(loaded)).toEqual([]);
    expect(atRest(loaded)).toEqual([]);
  });

  test("another turn leaves no old entry behind, and shows the later page once", async () => {
    const h = await playUntil(phone({ stream }, "MIA [receive]: one >\nMIA [receive]: two >\nMIA [receive]: three >"), "one");
    const [one] = entryIds(h, "one");
    await clickOn(h);
    expect(shown(h)).toBe("two");
    h.game.clickedToContinue();
    await tick(h, 0, 60);
    expect(shown(h)).toBe("three");
    expect(entryTexts(h)).toEqual(["three"]);
    const [three] = entryIds(h, "three");
    await settleAll(h);
    expect(playing(h.messages, "show").filter((id) => id === three)).toHaveLength(1);
    expect(destroyed(h.messages)).toContain(one);
    expect(mountOf(h).entries).toHaveLength(1);
    await nothingLeft(h, ["three"]);
  });

  test("a page that connects again shows the settled page", async () => {
    const h = await playUntil(phone({ stream }, TURN), "two");
    await clickOn(h);
    h.reset();
    await h.reconnect();
    await flushMicrotasks(80);
    expect(playing(h.messages, "hide")).toEqual([]);
    expect(mountOf(h).entries).toHaveLength(2);
    await nothingLeft(h, ["three", "four"]);
  });
});

test("a waiting stream inside an element that waits as well turns its page and leaves nothing behind (#3803)", async () => {
  const beside = `panel #swap=wait {
      if open then
        stream.log #advance=auto #pause=0.2s #replace=run #swap=wait {
          template.note #kind=dialogue #variant=aside { text }
        }
      else
        blank { text "-" }
      end
    }`;
  const h = await playUntil(
    phone(
      { beside, extra: `store open = true\n\ndefine style.phone {
  (>> note) {\n  transition = "opacity 0.2s"\n  (@initial) { opacity = 0 }\n  (@hide) { opacity = 0 }\n}
}` },
      "MIA [aside]: one >\nMIA [aside]: two >\n& open = false\nMIA [receive]: three >\n& open = true\nMIA [aside]: four >",
    ),
    "one",
  );
  for (const line of ["two", "three", "four"]) {
    await clickOn(h);
    expect(shown(h)).toBe(line);
    await settleAll(h);
    expect(atRest(h)).toEqual([]);
    for (let i = 0; i < 60 && !coordinator(h)._finishedExecution; i += 1) {
      await tick(h, 100, 20);
    }
  }
  expect(entryTexts(h, 1)).toEqual(["four"]);
  expect(mountOf(h, 1).entries).toHaveLength(1);
});
