import { describe, expect, test } from "vitest";
import { ErrorType } from "../../src/game/core/enums/ErrorType";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { coordinator, finishThenPress, tick, typed } from "./harness/reactiveDrivers";
import { createHarness, flattenMessages, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { layoutHeader } from "@impower/sparkdown/test/amendedHeaders";

type Harness = ReturnType<typeof createHarness>;

const STORES = `store mode = "auto"
store gap = "0.6s"
store page = ""
store keep = 0
store side = "top"
store gaps = { slow = "2s" }

function raise()
  error("no setting")
end

function slow_down()
  gap = "3s"
end

function keep_two()
  keep = 2
end

define character.MIA {
  name = "MIA"
}
`;

const TEMPLATE = "template.bubble #kind=dialogue { text }";

const phone = (props: string, name = "phone") => `${layoutHeader(name)} {
  stream.thread ${props} {
    ${TEMPLATE}
  }
}
`;

const story = (layouts: string, lines: string, opening = "[[open phone]]\n") => `${STORES}
${layouts}
scene start
${`${opening}${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const wordsOf = (text: Record<string, { text?: string }[]> | undefined): string =>
  (text?.["dialogue"] ?? text?.["action"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => wordsOf(coordinator(h)?._instructions?.text);

const entries = (h: Harness, name = "phone"): string[] =>
  (h.game.module.ui.streams.entries(name) as StreamEntry[]).map((entry) =>
    entry.carried ? `${wordsOf(entry.text)} (carried)` : wordsOf(entry.text),
  );

const pacing = (h: Harness): { auto: boolean; pause?: number } => {
  const { auto, pause } = coordinator(h)._instructions;
  return { auto: Boolean(auto), ...(pause === undefined ? {} : { pause }) };
};

const placeOf = (name: string): string => (name === "dialogue" ? "textbox/dialogue" : name);

const mountOf = (h: Harness, name = "phone"): any =>
  (h.game.module.ui.streams as any)._mounted.get(`${placeOf(name)}/0`)?.find((mount: any) => (h.game.module.ui as any).attached(mount.element));

const stack = (h: Harness, name = "phone"): string => {
  const mount = mountOf(h, name);
  const sent = (flattenMessages(h.messages) as any[])
    .filter((m) => m?.params?.element === mount.element.id && "data-stream-stack" in (m.params.attributes ?? {}))
    .at(-1)?.params.attributes["data-stream-stack"];
  expect(mount.bottom).toBe(sent === "bottom");
  return mount.bottom ? "bottom" : "top";
};

const reserved = (h: Harness, name = "phone"): boolean[] =>
  mountOf(h, name).entries.map((view: any) =>
    collectNodes(view.group)
      .some((root: any) => root.attributes?.["data-stream-reserved"] != null ||
        (flattenMessages(h.messages) as any[])
          .filter((m) => m?.params?.element === root.id && "data-stream-reserved" in (m.params.attributes ?? {}))
          .at(-1)?.params.attributes["data-stream-reserved"] != null),
  );

const drawn = (h: Harness, name = "phone") => ({
  entries: entries(h, name),
  current: h.game.module.ui.state.streams?.[`${placeOf(name)}/0`]?.current,
  stack: stack(h, name),
});

const state = (h: Harness, name = "phone") => ({ shown: shown(h), ...drawn(h, name) });

const notices = (h: Harness): any[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params);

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

async function followsTo(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
  await settle(h);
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

const played = async (source: string, line: string) => playTo(await start(source), line);

async function previewed(source: string, ...words: string[]) {
  const rows = words.map((line) =>
    source.split("\n").findIndex((row) => row.includes(`: ${line}`) || row.trim().startsWith(line)),
  );
  const h = createHarness(source, rows[0], { reactive: true, autoOpenAll: false, connect: false });
  expect(h.errors).toEqual([]);
  for (const [index, row] of rows.entries()) {
    h.game.setStartFrom({ file: MAIN_URI, line: row });
    h.game.simulate();
    if (index === 0) {
      await h.reconnect();
      await flushMicrotasks(10);
    }
    await h.preview(row);
    await flushMicrotasks(30);
  }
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

async function everyWay(source: string, line: string, last: string, stop = line) {
  const play = state(await played(source, line));
  const ended = await played(source, last);
  expect(notices(ended)).toEqual([]);
  const after = state(ended);
  const back = await steppedBack(source, stop, last);
  expect(state(back)).toEqual(state(await played(source, stop)));
  expect(state(await playTo(back, last))).toEqual(after);
  const load = await loaded(source, line, last);
  expect(state(load)).toEqual(play);
  expect(state(await playTo(load, last))).toEqual(after);
  const resume = await resumed(source, line);
  expect(state(resume)).toEqual(play);
  expect(state(await playTo(resume, last))).toEqual(after);
  expect({ shown: line, ...drawn(await previewed(source, line)) }).toEqual(play);
  expect({ shown: last, ...drawn(await previewed(source, last)) }).toEqual(after);
  expect({ shown: line, ...drawn(await previewed(source, last, line)) }).toEqual(play);
  return { play, after };
}

describe("a stream's props follow a story variable from the next line on (I-3760)", () => {
  test("`#pause`: the line after a `>` waits as long as the variable then says", async () => {
    const h = await start(
      story(phone("#advance={mode} #pause={gap}"), 'MIA: one\nMIA: two >\ngap = "1.5s"\nMIA: three\nMIA: four'),
    );
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    await followsTo(h, "two");
    expect(pacing(h)).toEqual({ auto: false });
    await clickOn(h);
    expect(shown(h)).toBe("three");
    expect(pacing(h)).toEqual({ auto: true, pause: 1.5 });
    await typed(h);
    await tick(h, 1450);
    expect(shown(h)).toBe("three");
    await tick(h, 100);
    expect(shown(h)).toBe("four");
  });

  test("`#advance`: the line after a `>` waits for a click, or follows on, as the variable then says", async () => {
    const h = await start(
      story(phone("#advance={mode}"), 'MIA: one\nMIA: two >\nmode = "click"\nMIA: three\nmode = "auto"\nMIA: four\nMIA: five'),
    );
    expect(pacing(h).auto).toBe(true);
    await followsTo(h, "two");
    await clickOn(h);
    expect(shown(h)).toBe("three");
    expect(pacing(h)).toEqual({ auto: false });
    await clickOn(h);
    expect(shown(h)).toBe("four");
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
  });

  test("`#replace`: the next run turns the page or adds to it", async () => {
    const source = story(
      phone("#advance={mode} #replace={page}"),
      'MIA: one\nMIA: two >\npage = "run"\nMIA: three\nMIA: four >\npage = nil\nMIA: five\nMIA: six >',
    );
    expect(entries(await played(source, "three"))).toEqual(["three", "four"]);
    expect(entries(await played(source, "five"))).toEqual(["three", "four", "five", "six"]);
    await everyWay(source, "four", "five");
  });

  test("`#carry`: the next page turn keeps as many entries as the variable then says", async () => {
    const source = story(
      phone("#advance={mode} #replace=run #carry={keep}"),
      "MIA: one\nMIA: two >\nMIA: three\nMIA: four >\nkeep = 1\nMIA: five >\nkeep = 2\nMIA: six >",
    );
    expect(entries(await played(source, "three"))).toEqual(["three", "four"]);
    expect(entries(await played(source, "five"))).toEqual(["four (carried)", "five"]);
    expect(entries(await played(source, "six"))).toEqual(["four (carried)", "five (carried)", "six"]);
    await everyWay(source, "three", "six", "four");
  });

  test.each([
    ["the line it is on", 'keep = 1\n[[clear phone]]\nMIA: three >'],
    ["the count when it runs, whatever a later line sets", 'keep = 1\n[[clear phone]]\nkeep = 0\nMIA: three >'],
  ])("`#carry`: `[[clear NAME]]` keeps %s", async (_name, lines) => {
    const source = story(phone("#advance={mode} #carry={keep}"), `MIA: one\nMIA: two >\n${lines}\nMIA: four`);
    expect((await everyWay(source, "three", "four")).play.entries).toEqual(["two (carried)", "three"]);
  });

  test("`#carry`: a clear in the middle of lines that go on by themselves reads the count when it runs", async () => {
    const source = story(
      phone("#advance={mode} #carry={keep}"),
      "MIA: one\nMIA: two\nkeep = 1\n[[clear phone]]\nkeep = 0\nMIA: three >\nMIA: four",
    );
    expect((await everyWay(source, "three", "four")).play.entries).toEqual(["two (carried)", "three"]);
  });

  test("`#stack`: the next line stacks the new way", async () => {
    const source = story(
      phone("#advance={mode} #stack={side}"),
      'MIA: one\nMIA: two >\nside = "bottom"\nMIA: three\nMIA: four\nMIA: five >\nside = "top"\nMIA: six\nMIA: seven >',
    );
    const h = await played(source, "two");
    expect(stack(h)).toBe("top");
    await clickOn(h);
    expect(shown(h)).toBe("three");
    expect(stack(h)).toBe("bottom");
    expect(reserved(h)).toEqual([false, false, false, true, true]);
    await playTo(h, "six");
    expect(stack(h)).toBe("top");
    expect(reserved(h)).toEqual([false, false, false, false, false, false, false]);
    await everyWay(source, "three", "six", "five");
  });
});

describe("a change made between the lines of a gathered run applies to the whole run (I-3760)", () => {
  test("`#pause` paces the run's first line by it", async () => {
    const h = await start(story(phone("#advance=auto #pause={gap}"), 'MIA: one\ngap = "1.5s"\nMIA: two\nMIA: three >'));
    expect(pacing(h)).toEqual({ auto: true, pause: 1.5 });
  });

  test("`#advance` set to `click` makes the run's first line wait", async () => {
    const source = story(phone("#advance={mode}"), 'MIA: one\nmode = "click"\nMIA: two\nMIA: three');
    const h = await start(source);
    expect(pacing(h)).toEqual({ auto: false });
    await everyWay(source, "one", "three");
  });

  test("`#replace` and `#carry` turn the page at the run's first line", async () => {
    const source = story(
      phone("#advance=auto #replace={page} #carry={keep}"),
      'MIA: one\nMIA: two >\nMIA: three\npage = "run"\nMIA: four\nkeep = 1\nMIA: five >\nMIA: six >',
    );
    const { play } = await everyWay(source, "three", "six", "five");
    expect(play.entries).toEqual(["two (carried)", "three", "four", "five"]);
    await everyWay(source, "five", "six");
  });

  test("`#stack` stacks the run's first line by it", async () => {
    const source = story(
      phone("#advance=auto #stack={side}"),
      'MIA: one >\nMIA: two\nside = "bottom"\nMIA: three >\nMIA: four',
    );
    expect((await everyWay(source, "two", "four", "three")).play.stack).toBe("bottom");
  });
});

describe("a change made after a run's last line leaves that run as it was (I-3760)", () => {
  test.each([
    ["[[clear phone]]", "MIA: three >"],
    ["[[close phone]]", "The phone goes dark. >"],
    ["The door creaks. >", "MIA: three >"],
  ])("before `%s`", async (after, last) => {
    const lines = `MIA: one\nMIA: two\nmode = "click"\ngap = "soon"\nside = "bottom"\n${after}\n${last}`;
    const h = await start(story(phone("#advance={mode} #pause={gap} #stack={side}"), lines));
    expect(shown(h)).toBe("one");
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    expect(stack(h)).toBe("top");
    expect(notices(h)).toEqual([]);
    await followsTo(h, "two");
    expect(pacing(h).auto).toBe(false);
  });
});

describe("a stream keeps the way it stacks through a line it does not take (I-3760)", () => {
  const source = story(
    phone("#stack={side}"),
    'side = "bottom"\nMIA: one >\nside = "top"\nThe door creaks. >\nMIA: two >',
  );
  const line = "The door creaks.";

  test("in play, after a step back or a load, and in the preview", async () => {
    const { play, after } = await everyWay(source, line, "two");
    expect(play.stack).toBe("bottom");
    expect(after.stack).toBe("top");
  });

  test("a game started again reads the variable again", async () => {
    const again = story(phone("#stack={side}"), 'The door creaks. >\nside = "bottom"\nMIA: one >');
    const h = await played(again, line);
    expect(stack(h)).toBe("top");
    await playTo(h, "one");
    expect(stack(h)).toBe("bottom");
    h.game.reset();
    await h.reconnect();
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await tick(h, 0);
    expect(shown(h)).toBe(line);
    expect(stack(h)).toBe("top");
  });
});

describe("a layout that opened by itself reads lines past a wait (I-3760)", () => {
  const inDialogue = (props: string, lines: string) => story(phone(props, "dialogue"), lines, "");

  test("each run keeps the settings the story had at its own last line", async () => {
    const source = inDialogue(
      "#advance=auto #pause={gap} #stack={side}",
      'MIA: one\nMIA: two >\ngap = "1.5s"\nside = "bottom"\nMIA: three\nMIA: four >\ngap = "2s"\nMIA: five\nMIA: six >\nMIA: seven\n[[clear dialogue]]\nMIA: eight',
    );
    for (const [line, stop, pause, stacked] of [
      ["one", "two", 0.6, "top"],
      ["three", "four", 1.5, "bottom"],
      ["five", "six", 2, "bottom"],
    ] as const) {
      const h = await played(source, line);
      expect(pacing(h)).toEqual({ auto: true, pause });
      expect(notices(h)).toEqual([]);
      expect(stack(h, "dialogue")).toBe(stacked);
      const held = { ...state(h, "dialogue"), stack: stacked };
      expect({ shown: line, ...drawn(await previewed(source, line), "dialogue") }).toEqual(held);
      expect(state(await loaded(source, line, "seven"), "dialogue")).toEqual(held);
      expect(state(await resumed(source, line), "dialogue")).toEqual(held);
      const back = drawn(await steppedBack(source, stop, "seven"), "dialogue");
      expect(back).toEqual({ ...drawn(await played(source, stop), "dialogue"), stack: stacked });
    }
  });

  test("the lines past a page turn hold no room on the page before it", async () => {
    const source = inDialogue(
      "#advance=auto #replace={page}",
      'MIA: one\nMIA: two >\npage = "run"\nMIA: three\nMIA: four >',
    );
    expect(entries(await played(source, "one"), "dialogue")).toEqual(["one", "two"]);
    expect(entries(await played(source, "three"), "dialogue")).toEqual(["three", "four"]);
  });
});

describe("a stream inside a component reads a prop from the component's parameter (I-3760)", () => {
  const layouts = `component thread(speed, turn) {
  stream #advance=auto #pause={speed} #replace={turn} { ${TEMPLATE} }
}
layout phone {
  thread(gap, page)
}
`;

  test("in play, after a step back or a load, and in the preview on a later line", async () => {
    const source = story(layouts, 'MIA: one\nMIA: two >\ngap = "1.5s"\npage = "run"\nMIA: three\nMIA: four >\nMIA: five');
    const h = await start(source);
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    await playTo(h, "three");
    expect(pacing(h)).toEqual({ auto: true, pause: 1.5 });
    const { play } = await everyWay(source, "three", "five", "four");
    expect(play.entries).toEqual(["three", "four"]);
  });

  test("a button that changes the argument changes the lines that have not started", async () => {
    const source = story(
      layouts.replace("thread(gap, page)", 'thread(gap, page)\n  button "Slow" @click=slow_down'),
      "MIA: one\nMIA: two\nMIA: three",
    );
    const h = await start(source);
    expect(pacing(h)).toEqual({ auto: true, pause: 0.6 });
    h.emitEvent("click", h.observedElementIds()[0]!);
    await followsTo(h, "two");
    expect(pacing(h)).toEqual({ auto: true, pause: 3 });
    expect(notices(h)).toEqual([]);
  });
});

test("a button that changes `#carry` changes a clear that waits behind the line on screen (I-3760)", async () => {
  const layouts = phone("#advance=auto #carry={keep}").replace(/\}\n$/, '  button "Keep" @click=keep_two\n}\n');
  const source = story(layouts, "MIA: one\nMIA: two\nMIA: three\n[[clear phone]]\nMIA: four >");
  expect(entries(await played(source, "four"))).toEqual(["four"]);
  const h = await start(source);
  h.emitEvent("click", h.observedElementIds()[0]!);
  await followsTo(h, "three");
  await playTo(h, "four");
  expect(entries(h)).toEqual(["two (carried)", "three (carried)", "four"]);
});

describe("a live value that is not valid is reported and the stream uses the built-in value (I-3760)", () => {
  const LINES = "MIA: one >\nMIA: two >\nMIA: three";

  test.each([
    [
      "advance",
      'mode = "fast"',
      "{mode}",
      "`#advance` got `fast`. It should be `click`, where each line waits for a click, or `auto`, where each line follows the one before it. This stream waits for a click.",
    ],
    [
      "pause",
      'gap = "soon"',
      "{gap}",
      "`#pause` got `soon`. It should be a time, how long after a line finishes typing the next one starts. This stream pauses for `0.4s`.",
    ],
    [
      "replace",
      'page = "page"',
      "{page}",
      "`#replace` got `page`. It should be `run`, where each new run replaces the entries of the runs before it. This stream adds to what it holds.",
    ],
    [
      "carry",
      "keep = -1",
      "{keep}",
      "`#carry` got `-1`. It should be a count, how many of the newest entries stay through a replace and through `[[clear NAME]]`. This stream carries none.",
    ],
    [
      "stack",
      'side = "up"',
      "{side}",
      "`#stack` got `up`. It should be `top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up. This stream stacks from its top.",
    ],
  ])("`#%s`", async (name, change, value, message) => {
    const source = story(phone(`#${name}=${value}`), `${change}\n${LINES}`);
    const row = source.split("\n").findIndex((line) => line.includes(`#${name}=`));
    const column = source.split("\n")[row]!.indexOf(value);
    const h = await start(source);
    const found = notices(h);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ message, type: ErrorType.Warning, state: "running" });
    expect(found[0].location.uri).toBe(MAIN_URI);
    expect(found[0].location.range.start.line).toBe(row);
    expect(found[0].location.range.start.character).toBeGreaterThanOrEqual(column);
    expect(found[0].location.range.start.character).toBeLessThanOrEqual(column + 1);
    expect(pacing(h)).toEqual({ auto: false });
    await playTo(h, "three");
    expect(notices(h)).toHaveLength(1);
    expect(entries(h)).toEqual(["one", "two", "three"]);
    expect(stack(h)).toBe("top");
  });

  test("a value written inside quotes sets the prop, and is reported there when it is not valid", async () => {
    const source = story(
      phone('#advance="{mode}" #pause="{keep}s"'),
      'keep = 1.5\nMIA: one\nMIA: two >\nkeep = -2\nMIA: three\nMIA: four >',
    );
    const h = await start(source);
    expect(pacing(h)).toEqual({ auto: true, pause: 1.5 });
    expect(notices(h)).toEqual([]);
    await playTo(h, "three");
    expect(pacing(h)).toEqual({ auto: true, pause: 0.4 });
    const found = notices(h);
    expect(found.map(({ message }) => message.split(". ")[0])).toEqual(["`#pause` got `-2s`"]);
    const row = source.split("\n").findIndex((line) => line.includes("#pause="));
    const column = source.split("\n")[row]!.indexOf('"{keep}s"');
    expect(found[0].location.range.start.line).toBe(row);
    expect(found[0].location.range.start.character).toBeGreaterThanOrEqual(column);
    expect(found[0].location.range.start.character).toBeLessThanOrEqual(column + 2);
  });

  test("a preview reports it once for a line before the previewed one", async () => {
    const h = await previewed(story(phone("#advance={mode}"), `mode = "fast"\n${LINES}`), "two", "three");
    expect(h.game.routeErrors.map(({ message }) => message.split(".")[0])).toEqual(["`#advance` got `fast`"]);
  });

  test("each new value, and each stream, reports its own", async () => {
    const h = await start(
      story(
        `layout phone {
  stream #pause={gap} { ${TEMPLATE} }
  stream #pause={gap} { ${TEMPLATE} }
}
`,
        'gap = "soon"\nMIA: one >\ngap = "late"\nMIA: two >\ngap = "soon"\nMIA: three',
      ),
    );
    await playTo(h, "three");
    expect(notices(h).map(({ message }) => message.split(".")[0])).toEqual([
      "`#pause` got `soon`",
      "`#pause` got `soon`",
      "`#pause` got `late`",
      "`#pause` got `late`",
    ]);
  });

  test("a clear reports nothing for a stream beside it whose `#carry` is written", async () => {
    const layouts = `layout phone {
  stream #carry="bad" { ${TEMPLATE} }
  stream #carry={keep} { ${TEMPLATE} }
}
`;
    const h = createHarness(story(layouts, "MIA: one >\nkeep = 1\n[[clear phone]]\nMIA: two >"), 0, { autoOpenAll: false });
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await playTo(h, "two");
    expect(notices(h)).toEqual([]);
    expect([0, 1].map((index) => h.game.module.ui.streams.entries("phone", index).length)).toEqual([1, 2]);
  });

  test("a clear on its own reports the count it reads", async () => {
    const h = await played(story(phone("#carry={keep}"), "MIA: one\nMIA: two\nkeep = 1.5\n[[clear phone]]\nMIA: three"), "three");
    expect(notices(h).map(({ message }) => message.split(". ")[0])).toEqual(["`#carry` got `1.5`"]);
    expect(entries(h)).toEqual(["three"]);
  });

  test.each(['""', "nil"])("%s reads as the props not written, and reports nothing", async (empty) => {
    const change = ["mode", "gap", "page", "keep", "side"].map((name) => `${name} = ${empty}`).join("\n");
    const h = await played(
      story(phone("#advance={mode} #pause={gap} #replace={page} #carry={keep} #stack={side}"), `${change}\n${LINES}`),
      "three",
    );
    expect(notices(h)).toEqual([]);
    expect(pacing(h)).toEqual({ auto: false });
    expect(state(h)).toMatchObject({ shown: "three", entries: ["one", "two", "three"], stack: "top" });
  });

  test("a value of a kind no prop takes is named as the game writes it", async () => {
    const h = await start(story(phone("#advance={gap == gap}"), LINES));
    expect(notices(h).map(({ message }) => message.split(".")[0])).toEqual(["`#advance` got `true`"]);
  });

  test("an expression that raises an error is a run-time error, not a warning", async () => {
    const h = await start(story(phone("#advance={raise()}"), LINES));
    const errors = notices(h).filter(({ type }) => type === ErrorType.Error);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].message).toContain("no setting");
    expect(notices(h).filter(({ type }) => type === ErrorType.Warning)).toEqual([]);
  });
});
