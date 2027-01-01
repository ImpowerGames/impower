import { unknownTemplateFrom } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { ErrorType } from "../../src/game/core/enums/ErrorType";
import type { StreamEntry, StreamState } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, finishThenPress, press, release, tick } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const FROM = "data-stream-from";

const HEAD = `store timing = "after"
store origin = "draft"

function send_now()
  timing = nil
end

function raise()
  error("no origin")
end

define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define style.phone {
  (>> bubble) {
    transition_property = "opacity, layout"
    transition_duration = "0.3s"
    (@initial) { opacity = 0 }
  }
}
`;

const incoming = "template.bubble.incoming #kind=dialogue #variant=receive { text }";

const outgoing = (props: string) => `template.bubble.outgoing #kind=dialogue #variant=send ${props} { text }`;

const thread = (props: string, streamProps = "") => `stream.thread ${streamProps} {
    ${incoming}
    ${outgoing(props)}
  }`;

const AROUND = `compose {
    content.draft #kind=dialogue #variant=send #clear { text }
  }
  status.bar { image }
  ghost.outgoing { image }`;

const phone = (stream: string, around = AROUND) => `layout phone {
  ${stream}
  ${around}
}
`;

const story = (layouts: string, lines: string) => `${HEAD}
${layouts}
scene start
${`[[open phone]]\n${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const wordsOf = (text: Record<string, { text?: string }[]> | undefined): string =>
  (text?.["dialogue"] ?? text?.["action"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => wordsOf(coordinator(h)?._instructions?.text);

const named = (entry: StreamEntry): string => `${wordsOf(entry.text)}${entry.from ? ` from ${entry.from}` : ""}`;

const stream = (h: Harness): StreamState | undefined =>
  h.game.module.ui.state.streams?.["phone/0"] as StreamState | undefined;

const settled = (h: Harness): string[] => {
  const { entries = [], reserved = 0 } = stream(h) ?? {};
  return entries.slice(0, entries.length - reserved).map(named);
};

const held = (h: Harness): string[] => {
  const { entries = [], reserved = 0 } = stream(h) ?? {};
  return entries.slice(entries.length - reserved).map(named);
};

const drawn = (h: Harness) => ({
  entries: settled(h),
  held: held(h),
  waiting: stream(h)?.after && named(stream(h)!.after!),
});

const state = (h: Harness) => ({ shown: shown(h), ...drawn(h) });

const notices = (h: Harness): any[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params);

const wire = (messages: any[]): any[] =>
  messages.flatMap((message) => (message?.method === "ui/batch" ? wire(message.params.messages) : [message]));

const origins = (h: Harness): string[] =>
  wire(h.messages)
    .map((message) => message?.params?.attributes?.[FROM] as string | undefined)
    .filter((id): id is string => id != null)
    .map((id) => ["draft", "bar", "ghost"].find((name) => id.split(/[-_]/).includes(name)) ?? id);

async function settle(h: Harness) {
  await flushMicrotasks(10);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

async function start(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  await settle(h);
  return h;
}

async function moving(source: string, line: string) {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  return movedTo(h, line);
}

async function movedTo(h: Harness, line: string) {
  for (let i = 0; i < 200 && !(shown(h) === line && coordinator(h)._finishedExecution); i += 1) {
    await release(h);
    await tick(h, 50, 20);
  }
  expect(shown(h)).toBe(line);
  await release(h);
  await tick(h, 0, 20);
  h.reset();
  return h;
}

async function pressOn(h: Harness) {
  await press(h, 20);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 20);
  }
}

async function clickOn(h: Harness) {
  await finishThenPress(h);
  await settle(h);
}

async function playTo(h: Harness, line: string) {
  for (let beat = 0; beat < 20 && shown(h) !== line; beat += 1) {
    await clickOn(h);
  }
  expect(shown(h)).toBe(line);
  return h;
}

async function followsTo(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
  await settle(h);
}

const played = async (source: string, line: string) => playTo(await start(source), line);

async function previewed(source: string, line: string) {
  const row = source.split("\n").findIndex((text) => text.includes(`: ${line}`) || text.trim().startsWith(line));
  const h = createHarness(source, row, { reactive: true, autoOpenAll: false, connect: false });
  expect(h.errors).toEqual([]);
  h.game.setStartFrom({ file: MAIN_URI, line: row });
  h.game.simulate();
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(row);
  await flushMicrotasks(30);
  expect(h.game.simulation).toBe("success");
  return h;
}

async function steppedBack(source: string, line: string, last: string) {
  const h = await played(source, last);
  for (let beat = 0; beat < 20 && shown(h) !== line; beat += 1) {
    expect(await h.game.rollBack("beat")).toMatchObject({ moved: true });
    await settle(h);
  }
  expect(shown(h)).toBe(line);
  return h;
}

async function loaded(source: string, line: string, last: string) {
  const h = await played(source, line);
  const saved = h.game.saveHere()!.data;
  await playTo(h, last);
  expect(h.game.loadToResume(saved)).toBe(true);
  await h.reconnect();
  h.game.start();
  await settle(h);
  return h;
}

async function resumed(source: string, line: string) {
  const saved = (await played(source, line)).game.saveHere()!.data;
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    beforeConnect: (game) => expect(game.loadToResume(saved)).toBe(true),
  });
  await h.ready;
  h.game.context.system.previewing = undefined;
  h.game.start();
  await settle(h);
  return h;
}

async function everyWay(source: string, line: string, last: string, { stop = line, row = line } = {}) {
  const play = state(await played(source, line));
  const after = state(await played(source, last));
  const back = await steppedBack(source, stop, last);
  expect(state(back)).toEqual(state(await played(source, stop)));
  expect(state(await playTo(back, last))).toEqual(after);
  const load = await loaded(source, line, last);
  expect(state(load)).toEqual(play);
  expect(state(await playTo(load, last))).toEqual(after);
  const resume = await resumed(source, line);
  expect(state(resume)).toEqual(play);
  expect(state(await playTo(resume, last))).toEqual(after);
  expect({ shown: line, ...drawn(await previewed(source, row)) }).toEqual(play);
  expect({ shown: last, ...drawn(await previewed(source, last)) }).toEqual(after);
  return { play, after };
}

describe("`#add` follows a story variable (I-3761)", () => {
  const source = story(
    phone(thread("#add={timing}")),
    `SAM [send]: one >
     MIA [receive]: two >
     timing = nil
     SAM [send]: three >
     timing = "after"
     SAM [send]: four >
     MIA [receive]: five >`,
  );

  test("the entry is added when its line ends while the variable holds `after`, and when its line starts after it changes", async () => {
    const h = await start(source);
    expect(state(h)).toEqual({ shown: "one", entries: [], held: [], waiting: "one" });
    await clickOn(h);
    expect(state(h)).toEqual({ shown: "two", entries: ["one", "two"], held: [], waiting: undefined });
    await clickOn(h);
    expect(state(h)).toEqual({ shown: "three", entries: ["one", "two", "three"], held: [], waiting: undefined });
    await clickOn(h);
    expect(state(h)).toEqual({ shown: "four", entries: ["one", "two", "three"], held: [], waiting: "four" });
    expect(notices(h)).toEqual([]);
  });

  test.each([
    ["one", "two"],
    ["three", "four"],
    ["four", "five"],
  ])("at `%s`, a step back, a load and the preview show what play shows", async (line, last) => {
    await everyWay(source, line, last);
  });

  test("a value written inside quotes sets the prop", async () => {
    const h = await start(story(phone(thread('#add="{timing}"')), "SAM [send]: one >\nMIA [receive]: two"));
    expect(state(h)).toMatchObject({ entries: [], waiting: "one" });
  });

  test("a game started again reads the variable again", async () => {
    const h = await played(source, "three");
    h.game.reset();
    await h.reconnect();
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await tick(h, 0);
    expect(state(h)).toEqual({ shown: "one", entries: [], held: [], waiting: "one" });
  });
});

describe("the lines of a gathered run read `#add` when the run's first line shows (I-3761)", () => {
  const auto = phone(thread("#add={timing}", "#advance=auto"));

  test("a change inside the run applies to the whole run, and one after its last line does not", async () => {
    const source = story(
      auto,
      `SAM [send]: one
       timing = nil
       SAM [send]: two
       MIA [receive]: three >
       timing = "after"
       SAM [send]: four
       MIA [receive]: five >
       MIA [receive]: six >`,
    );
    expect((await everyWay(source, "one", "four", { stop: "three" })).play).toEqual({
      shown: "one",
      entries: ["one"],
      held: ["two", "three"],
      waiting: undefined,
    });
    expect((await everyWay(source, "four", "six", { stop: "five" })).play).toMatchObject({
      entries: ["one", "two", "three"],
      held: ["four", "five"],
      waiting: "four",
    });
  });

  test("a run holds no room for the line it ends on while the variable holds `after`", async () => {
    const lines = "MIA [receive]: one\nSAM [send]: two >\nMIA [receive]: three";
    expect(held(await start(story(auto, lines)))).toEqual([]);
    expect(held(await start(story(auto, `timing = nil\n${lines}`)))).toEqual(["two"]);
  });

  test("a button that changes the variable reaches the lines that have not started", async () => {
    const source = story(
      phone(thread("#add={timing}", "#advance=auto"), `${AROUND}\n  button "Send" @click=send_now`),
      "MIA [receive]: one\nMIA [receive]: two\nSAM [send]: three >\nMIA [receive]: four",
    );
    expect(state(await played(source, "three"))).toMatchObject({ entries: ["one", "two"], waiting: "three" });
    const h = await start(source);
    h.emitEvent("click", h.observedElementIds()[0]!);
    await followsTo(h, "three");
    expect(state(h)).toMatchObject({ entries: ["one", "two", "three"], waiting: undefined });
  });
});

describe("a line that carries on in the same entry keeps when that entry is added (I-3761)", () => {
  test("an entry waiting for its line to end still waits after the variable changes", async () => {
    const source = story(
      phone(thread("#add={timing}")),
      "SAM [send]: on my .. >\ntiming = nil\n.. way >\nMIA [receive]: ok >",
    );
    const h = await start(source);
    await clickOn(h);
    expect(state(h)).toMatchObject({ entries: [], waiting: "on my way" });
    await clickOn(h);
    expect(settled(h)).toEqual(["on my way", "ok"]);
    await everyWay(source, "on my way", "ok", { row: ".. way" });
  });

  test("an entry already added grows in place after the variable changes", async () => {
    const source = story(
      phone(thread("#add={timing} #from={origin}")),
      'timing = nil\nSAM [send]: on my .. >\ntiming = "after"\norigin = "bar"\n.. way >\nMIA [receive]: ok >',
    );
    const h = await start(source);
    await clickOn(h);
    expect(state(h)).toMatchObject({ entries: ["on my way from draft"], waiting: undefined });
    await clickOn(h);
    expect(settled(h)).toEqual(["on my way from draft", "ok"]);
    await everyWay(source, "on my way", "ok", { row: ".. way" });
  });
});

describe("`#from` follows a story variable (I-3761)", () => {
  test("the origin is the element the variable names when the entry is added", async () => {
    const source = story(
      phone(thread("#from={origin}")),
      `SAM [send]: one >
       origin = "bar"
       SAM [send]: two >
       origin = nil
       SAM [send]: three >
       MIA [receive]: four`,
    );
    const h = await moving(source, "one");
    await pressOn(h);
    expect(origins(h)).toEqual(["bar"]);
    await movedTo(h, "two");
    await pressOn(h);
    expect(settled(h)).toEqual(["one from draft", "two from bar", "three"]);
    expect(origins(h)).toEqual([]);
    expect(notices(h)).toEqual([]);
    await everyWay(source, "two", "four");
  });

  test("with `#add=after` it is read when the line ends", async () => {
    const source = story(
      phone(thread("#add=after #from={origin}")),
      'SAM [send]: one >\norigin = "bar"\nMIA [receive]: two >\nMIA [receive]: three',
    );
    const h = await moving(source, "one");
    expect(state(h).waiting).toBe("one");
    await pressOn(h);
    expect(settled(h)).toEqual(["one from bar", "two"]);
    expect(origins(h)).toEqual(["bar"]);
    await everyWay(source, "two", "three");
  });

  describe("among the lines of a gathered run each entry reads its own value", () => {
    const auto = (props: string) => phone(thread(props, "#advance=auto"));

    test("an entry added as the run starts, and those added as it goes on", async () => {
      const source = story(
        auto("#from={origin}"),
        `SAM [send]: one
         origin = "bar"
         SAM [send]: two
         origin = "nowhere"
         MIA [receive]: three >
         MIA [receive]: four >`,
      );
      const h = await start(source);
      expect(settled(h)).toEqual(["one from draft"]);
      await followsTo(h, "three");
      expect(settled(h)).toEqual(["one from draft", "two from bar", "three"]);
      expect(notices(h)).toEqual([]);
      await everyWay(source, "one", "four", { stop: "three" });
    });

    test("an entry of the run before, added as the run starts", async () => {
      const source = story(
        auto("#add=after #from={origin}"),
        `SAM [send]: one >
         origin = "bar"
         MIA [receive]: two
         origin = "ghost"
         MIA [receive]: three >
         MIA [receive]: four >`,
      );
      const { play } = await everyWay(source, "two", "four", { stop: "three" });
      expect(play).toMatchObject({ entries: ["one from bar", "two"], held: ["three"] });
    });
  });

  test("an entry whose room was held travels to it without being drawn again", async () => {
    const source = story(
      phone(thread("#from={origin}", "#advance=auto")),
      "MIA [receive]: one\nSAM [send]: two >\nMIA [receive]: three",
    );
    const h = await moving(source, "one");
    const views = () => (h.game.module.ui.streams as any)._mounted.get("phone/0")[0].entries;
    const before = [...views()];
    expect(held(h)).toEqual(["two"]);
    for (let i = 0; i < 100 && shown(h) !== "two"; i += 1) {
      await tick(h, 50, 20);
    }
    await tick(h, 0, 20);
    expect(origins(h)).toEqual(["draft"]);
    expect(views()[1]).toBe(before[1]);
  });

  test("an entry added as the layout closes, or as the story ends, names the element then", async () => {
    const lines = 'SAM [send]: one >\norigin = "bar"';
    const layouts = phone(thread("#add={timing} #from={origin}"));
    const closed = await moving(story(layouts, `${lines}\n[[close phone]]\nThe phone goes dark. >`), "one");
    await pressOn(closed);
    expect(origins(closed)).toEqual(["bar"]);
    const ended = await start(story(layouts, lines));
    await clickOn(ended);
    expect(settled(ended)).toEqual(["one from bar"]);
    expect(notices(ended)).toEqual([]);
  });
});

test("an entry added as its layout closes among lines another layout gathers keeps what the story said at the close (I-3761)", async () => {
  const layouts = `${phone(thread("#add=after #from={origin}", "#advance=auto"))}
layout log {
  stream.history #advance=auto {
    template #kind=dialogue { text }
    template #kind=action { text }
  }
}
`;
  const lines = `[[open log]]
    SAM [send]: one
    origin = "bar"
    [[close phone]]
    The phone goes dark.
    origin = "ghost"
    Sam looks up. >`;
  const h = await moving(story(layouts, lines), "one");
  expect(h.game.module.interpreter.queuedBeats.length).toBeGreaterThan(1);
  await pressOn(h);
  expect(shown(h)).toBe("The phone goes dark.");
  expect(origins(h)).toEqual(["bar"]);
});

describe("inside a component both props read the component's parameters (I-3761)", () => {
  const layouts = `component messages(when, place) {
  ${thread("#add={when} #from={place}")}
}
${phone("messages(timing, origin)")}`;

  test("in play, after a step back or a load, and in the preview on a later line", async () => {
    const source = story(
      layouts,
      `SAM [send]: one >
       MIA [receive]: two >
       timing = nil
       origin = "bar"
       SAM [send]: three >
       MIA [receive]: four >`,
    );
    const { play, after } = await everyWay(source, "one", "four");
    expect(play).toEqual({ shown: "one", entries: [], held: [], waiting: "one" });
    expect(after.entries).toEqual(["one from draft", "two", "three from bar", "four"]);
    expect((await everyWay(source, "three", "four")).play.entries).toEqual(["one from draft", "two", "three from bar"]);
  });
});

test("a parameter that is nil reads as the prop not written, on the stream and on its template (I-3761)", async () => {
  const layouts = `component messages(mode, when, place) {
  ${thread("#add={when} #from={place}", "#advance={mode}")}
}
${phone("messages(nil, timing, origin)")}`;
  const h = await start(story(layouts, "timing = nil\norigin = nil\nSAM [send]: one\nMIA [receive]: two"));
  expect(coordinator(h)._instructions.auto).toBeFalsy();
  await playTo(h, "two");
  expect(settled(h)).toEqual(["one", "two"]);
  expect(notices(h)).toEqual([]);
});

describe("a live value that is not valid is reported and play goes on (I-3761)", () => {
  const namesNothing = (word: string) =>
    `\`#from\` got \`${word}\`. ${unknownTemplateFrom("phone", word).message.value} This entry arrives as any entry does.`;
  const LINES = "SAM [send]: one >\nSAM [send]: two >\nMIA [receive]: three";

  test.each([
    [
      "add",
      'timing = "later"',
      "{timing}",
      "`#add` got `later`. It should be `after`, where the entry is added when its line ends. This entry is added when its line starts.",
    ],
    [
      "from",
      'origin = "drafts"',
      "{origin}",
      namesNothing("drafts"),
    ],
    [
      "from",
      "origin = 12",
      "{origin}",
      "`#from` got `12`. It names the element the entry starts level with, by its name or one of its classes. This entry arrives as any entry does.",
    ],
    [
      "from",
      'origin = "the draft"',
      "{origin}",
      "`#from` got `the draft`. It names the element the entry starts level with, by its name or one of its classes. This entry arrives as any entry does.",
    ],
  ])("`#%s` after `%s`", async (name, change, value, message) => {
    const source = story(phone(thread(`#${name}=${value}`)), `${change}\n${LINES}`);
    const row = source.split("\n").findIndex((line) => line.includes(`#${name}=`));
    const column = source.split("\n")[row]!.indexOf(value);
    const h = await start(source);
    expect(state(h)).toMatchObject({ entries: ["one"], waiting: undefined });
    await playTo(h, "three");
    const found = notices(h);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ message, type: ErrorType.Warning, state: "running" });
    expect(found[0].location.uri).toBe(MAIN_URI);
    expect(found[0].location.range.start.line).toBe(row);
    expect(found[0].location.range.start.character).toBeGreaterThanOrEqual(column);
    expect(found[0].location.range.start.character).toBeLessThanOrEqual(column + 1);
    expect(settled(h)).toEqual(["one", "two", "three"]);
    expect(origins(h)).toEqual([]);
    const preview = await previewed(source, "three");
    expect(preview.game.routeErrors.map((error) => error.message)).toEqual([message]);
  });

  test("each template and each new value reports its own", async () => {
    const layouts = phone(`stream.thread {
    template.bubble.incoming #kind=dialogue #variant=receive #add={timing} { text }
    ${outgoing("#add={timing}")}
  }`);
    const h = await played(
      story(layouts, `timing = "later"\n${LINES} >\ntiming = "soon"\nSAM [send]: four >\ntiming = "later"\nSAM [send]: five`),
      "five",
    );
    expect(notices(h).map(({ message }) => message.split(".")[0])).toEqual([
      "`#add` got `later`",
      "`#add` got `later`",
      "`#add` got `soon`",
    ]);
  });

  test("a class only the template itself carries names no element", async () => {
    const h = await played(
      story(phone(thread("#from={origin}"), "compose { text }"), `origin = "outgoing"\n${LINES}`),
      "three",
    );
    expect(notices(h).map(({ message }) => message)).toEqual([
      namesNothing("outgoing"),
    ]);
  });

  test("a stream inside a component may name an element of the layout around it", async () => {
    const layouts = `component messages(place) {
  ${thread("#from={place}")}
}
${phone("messages(origin)")}`;
    const h = await start(story(layouts, LINES));
    expect(settled(h)).toEqual(["one from draft"]);
    expect(notices(h)).toEqual([]);
  });

  test.each(['""', "nil"])("%s reads as the props not written, and reports nothing", async (empty) => {
    const h = await played(
      story(phone(thread("#add={timing} #from={origin}")), `timing = ${empty}\norigin = ${empty}\n${LINES}`),
      "three",
    );
    expect(notices(h)).toEqual([]);
    expect(settled(h)).toEqual(["one", "two", "three"]);
  });

  test("a line of another template reports nothing for it, and neither does a written value beside it", async () => {
    const layouts = phone(`stream.thread {
    template.bubble.incoming #kind=dialogue #variant=receive #add=before #from=nowhere { text }
    ${outgoing("#add={timing} #from={origin}")}
  }`);
    const h = createHarness(
      story(layouts, 'timing = "later"\norigin = "drafts"\nMIA [receive]: one >\nMIA [receive]: two'),
      0,
      { autoOpenAll: false },
    );
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await playTo(h, "two");
    expect(settled(h)).toEqual(["one", "two"]);
    expect(notices(h)).toEqual([]);
  });

  test("an expression that raises an error is a run-time error, not a warning", async () => {
    const h = await start(story(phone(thread("#from={raise()}")), LINES));
    const errors = notices(h).filter(({ type }) => type === ErrorType.Error);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].message).toContain("no origin");
    expect(notices(h).filter(({ type }) => type === ErrorType.Warning)).toEqual([]);
  });
});
