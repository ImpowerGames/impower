import { describe, expect, test } from "vitest";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, finishThenPress, tick } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { layoutHeader } from "@impower/sparkdown/test/amendedHeaders";

type Harness = ReturnType<typeof createHarness>;

const RECEIVED = `
MIA [receive]: one
MIA [receive]: two
MIA [receive]: three
`;

const stream = (label: string) => `stream.lines {
    template.bubble #kind=dialogue #variant=${label} { text }
  }`;

const thread = (label: string) => `component thread(which) {
  ${stream(label)}
}
`;

const THREAD = thread("{which}");

const script = (layouts: string, lines = RECEIVED, opening = "[[open phone]]\n") => `define character.MIA {
  name = "MIA"
}

store side = "receive"
store sides = {"receive", "send"}
store only = {"receive"}
store person = { side = "receive" }
store hides = false
store shows = true
store other = "SAM"
store presses = 0

function press()
  presses += 1
end

function switch_side()
  side = "send"
end

function pick(name)
  if name == "send" then
    error("no such side")
  end
  return name
end

${layouts}

scene start
${`${opening}${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const layout = (body: string, name = "phone") => `${layoutHeader(name)} {
  ${body}
}`;

const textOf = (entry: StreamEntry): string =>
  (entry.text["dialogue"] ?? []).map((event) => event.text).join("");

const held = (h: Harness, name: string): string[] =>
  (h.game.module.ui.streams.entries(name) as StreamEntry[]).map(textOf);

const templatesOf = (h: Harness, name: string): number[] =>
  (h.game.module.ui.streams.entries(name) as StreamEntry[]).map((entry) => entry.template ?? -1);

const castTemplates = (h: Harness): number[] =>
  (h.game.module.ui.casts.entries("main") as CastEntry[]).map((entry) => entry.template ?? -1);

const errorsShown = (h: Harness): string[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params.message);

const shown = (h: Harness): string =>
  (coordinator(h)?._instructions?.text?.dialogue ?? []).map((event: { text?: string }) => event.text).join("");

async function previewLines(source: string, lines: readonly string[]): Promise<Harness> {
  const rows = lines.map((words) => source.split("\n").findIndex((row) => row.endsWith(`: ${words}`)));
  const h = createHarness(source, rows[0], { reactive: true, autoOpenAll: false, connect: false });
  expect(h.errors).toEqual([]);
  for (const [index, line] of rows.entries()) {
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    if (index === 0) {
      await h.reconnect();
      await flushMicrotasks(10);
    }
    await h.preview(line);
    await flushMicrotasks(30);
  }
  return h;
}

async function previewed(source: string, lines: readonly string[] = ["three"], name = "phone"): Promise<string[]> {
  const h = await previewLines(source, lines);
  expect(h.game.simulation).toBe("success");
  expect(errorsShown(h)).toEqual([]);
  return held(h, name);
}

async function playTo(source: string, words: string): Promise<Harness> {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let beat = 0; beat < 10 && shown(h) !== words; beat += 1) {
    if (shown(h)) {
      await finishThenPress(h);
    }
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
  }
  expect(shown(h)).toBe(words);
  return h;
}

async function played(source: string, words = "three", name = "phone"): Promise<string[]> {
  const h = await playTo(source, words);
  expect(errorsShown(h)).toEqual([]);
  return held(h, name);
}

describe("the preview of a stream inside a component that takes a parameter (I-3759)", () => {
  test.each([
    ["a written `#variant`", `${thread("receive")}${layout('thread("receive")')}`],
    ["a story variable", `${thread("{side}")}${layout('thread("receive")')}`],
    ["the component's parameter", `${THREAD}${layout('thread("receive")')}`],
    ["a parameter given a story variable", `${THREAD}${layout("thread(side)")}`],
    ["a parameter given a table", `${thread("{which.side}")}${layout("thread(person)")}`],
    [
      "a parameter passed through a second component",
      `${THREAD}component handset(kind) {
  thread(kind)
}
${layout('handset("receive")')}`,
    ],
    [
      "a loop's value",
      `${THREAD}${layout(`for each in sides do
    thread(each)
  end`)}`,
    ],
    [
      "the branch of a condition that is showing",
      `${THREAD}${layout(`if side == "send" then
    thread("send")
  else
    thread("receive")
  end`)}`,
    ],
    [
      "a slot filled where the component's parameter is in reach",
      `component frame(title) {
  box { slot }
}
component thread(which) {
  frame("send") {
    ${stream("{which}")}
  }
}
${layout('thread("receive")')}`,
    ],
  ])("with %s, the third line holds the entries play holds there", async (_name, layouts) => {
    const source = script(layouts);
    expect(await played(source)).toEqual(["one", "two", "three"]);
    expect(await previewed(source)).toEqual(["one", "two", "three"]);
  });

  test("a cast inside one shows the character in the template play shows", async () => {
    const source = script(
      `component playfield(name) {
  cast {
    template.other { portrait { image } }
    template.mine #speaker={name} { portrait { image } }
  }
}
${layout(
  `playfield(other)
  stream { template #kind=dialogue { text } }`,
  "main",
)}`,
      `
other = "MIA"
[[MIA]]
MIA: one
MIA: two
`,
      "",
    );
    expect(castTemplates(await playTo(source, "two"))).toEqual([1]);
    expect(castTemplates(await previewLines(source, ["two"]))).toEqual([1]);
  });
});

const SWITCHED = `
MIA [receive]: one
side = "send"
MIA [receive]: two
MIA [send]: three
MIA [send]: four
`;

const sending = (condition: string) => `${THREAD}${layout(`if ${condition} then
    thread("send")
  end`)}`;

describe("a line right after a value around a stream changes reads the new value (I-3759)", () => {
  const cases: [string, string, string, string[]][] = [
    ["an argument", script(`${THREAD}${layout("thread(side)")}`, SWITCHED), "four", ["one", "three", "four"]],
    [
      "an argument, with the changed side's line first",
      script(
        `${THREAD}${layout("thread(side)")}`,
        `
MIA [receive]: one
side = "send"
MIA [send]: two
MIA [send]: three
`,
      ),
      "three",
      ["one", "two", "three"],
    ],
    [
      "a loop's value",
      script(
        `${THREAD}${layout(`for each in only do
    thread(each)
  end`)}`,
        SWITCHED.replace('side = "send"', 'only = {"send"}'),
      ),
      "four",
      ["one", "three", "four"],
    ],
    [
      "a condition that turns true",
      script(
        sending("hides"),
        `
MIA [send]: one
hides = true
MIA [send]: two
MIA [send]: three
`,
      ),
      "three",
      ["two", "three"],
    ],
    [
      "a condition that turns false",
      script(
        sending("shows"),
        `
MIA [send]: one
shows = false
MIA [send]: two
`,
      ),
      "two",
      ["one"],
    ],
    [
      "a condition that turns false and then true",
      script(
        sending("shows"),
        `
MIA [send]: one
shows = false
MIA [send]: two
shows = true
MIA [send]: three
`,
      ),
      "three",
      ["one", "three"],
    ],
    [
      "a condition that swaps the call",
      script(
        `${THREAD}${layout(`if shows then
    thread("receive")
  else
    thread("send")
  end`)}`,
        SWITCHED.replace('side = "send"', "shows = false"),
      ),
      "four",
      ["one", "three", "four"],
    ],
  ];

  test.each(cases)("%s, in play", async (_name, source, last, expected) => {
    expect(await played(source, last)).toEqual(expected);
  });

  test.each(cases)("%s, in the preview", async (_name, source, last, expected) => {
    expect(await previewed(source, [last])).toEqual(expected);
  });

  test.each([
    ["two", ["one"]],
    ["one", ["one"]],
  ])("clicking back from the last line to %s holds what play holds there", async (words, expected) => {
    const source = script(`${THREAD}${layout("thread(side)")}`, SWITCHED);
    expect(await played(source, words)).toEqual(expected);
    expect(await previewed(source, ["four", "three", words])).toEqual(expected);
  });

  test("a stream in `layout main` reads an argument that changed before the first line", async () => {
    const source = script(
      `${THREAD}${layout("thread(side)", "main")}`,
      `
side = "send"
MIA [receive]: one
MIA [send]: two
MIA [send]: three
`,
      "",
    );
    expect(await played(source, "three", "main")).toEqual(["two", "three"]);
    expect(await previewed(source, ["three"], "main")).toEqual(["two", "three"]);
  });

  test.each([
    ["shows", ["stage", "main", "curtain", "phone"]],
    ["hides", ["stage", "main", "curtain", "phone", "textbox", "dialogue"]],
  ])("a line on the beat that opens its layout reads the condition `%s` around the stream", async (condition, opened) => {
    const source = script(
      layout(`if ${condition} then
    stream.lines { template.bubble #kind=dialogue { text } }
  end`),
      "MIA: one",
    );
    for (const h of [await playTo(source, "one"), await previewLines(source, ["one"])]) {
      expect(h.game.module.ui.openedLayoutsAfter([])).toEqual(opened);
      expect(held(h, "phone")).toEqual(["one"]);
    }
  });

  test.each([
    ["`layout dialogue`", script(`${THREAD}${layout("thread(side)", "dialogue")}`, RECEIVED, ""), "dialogue", ["one", "two", "three"]],
    [
      "`layout dialogue` whose label is a story variable",
      script(`${thread("{side}")}${layout("thread(side)", "dialogue")}`, RECEIVED, ""),
      "dialogue",
      ["one", "two", "three"],
    ],
    [
      "`layout dialogue`, with the argument changed to what its next line needs",
      script(
        `${THREAD}${layout("thread(side)", "dialogue")}`,
        `
MIA [receive]: one
side = "send"
MIA [send]: two
MIA [send]: three
`,
        "",
      ),
      "dialogue",
      ["one", "two", "three"],
    ],
    [
      "`layout dialogue` whose label is a story variable that changes after its first line",
      script(
        `${thread("{side}")}${layout("thread(side)", "dialogue")}`,
        `
MIA [receive]: one
side = "send"
MIA [send]: two
MIA [send]: three
`,
        "",
      ),
      "dialogue",
      ["one", "two", "three"],
    ],
    [
      "`layout dialogue`, kept open through a line its changed argument does not match,",
      script(
        `${THREAD}${layout("thread(side)", "dialogue")}`,
        `
MIA [receive]: one
side = "send"
MIA [receive]: two
MIA [send]: three
`,
        "",
      ),
      "dialogue",
      ["one", "three"],
    ],
    [
      "`layout dialogue`, with the argument changed before its first line",
      script(
        `${THREAD}${layout("thread(side)", "dialogue")}`,
        `
side = "send"
MIA [send]: one
MIA [send]: two
MIA [send]: three
`,
        "",
      ),
      "dialogue",
      ["one", "two", "three"],
    ],
  ])("%s, opened by the line itself, holds it", async (_name, source, name, expected) => {
    expect(await played(source, "three", name)).toEqual(expected);
    expect(await previewed(source, ["three"], name)).toEqual(expected);
  });

  test.each([
    ["an argument the next line needs", THREAD, "thread(side)", 'side = "send"', "send", true],
    ["an argument the next line does not match", THREAD, "thread(side)", 'side = "send"', "receive", false],
    [
      "a condition that turns false",
      THREAD,
      `if shows then
    thread("receive")
  end`,
      "shows = false",
      "receive",
      false,
    ],
  ])("a stream that goes on by itself judges the next line after %s", async (_name, components, body, change, variant, goesOn) => {
    const source = script(
      `${components.replace("stream.lines", "stream.lines #advance=auto")}${layout(body)}`,
      `
MIA [receive]: one
${change}
MIA [${variant}]: two
MIA [${variant}]: three
`,
    );
    const h = await playTo(source, "one");
    expect(Boolean(coordinator(h)?._instructions?.auto)).toBe(goesOn);
  });

  test.each([
    ["changes nothing around it", "press", ["one", "two", "three"]],
    ["changes the argument", "switch_side", ["one", "two", "three"]],
  ])("lines already read ahead keep what they read when a button %s", async (_name, handler, expected) => {
    const lines =
      handler === "press"
        ? `
MIA [receive]: one
side = "send"
MIA [send]: two
side = "other"
MIA [other]: three
`
        : `
MIA [receive]: one
shows = false
MIA [send]: two
shows = true
MIA [send]: three
`;
    const source = script(
      `${THREAD}${layout(`if shows then
    thread(side)
  else
    thread(side)
  end
  button "Press" @click=${handler}`, "dialogue")}`,
      lines,
      "",
    );
    const h = await playTo(source, "one");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    h.emitEvent("click", h.observedElementIds()[0]!);
    const saved = h.game.save();
    const finish = async () => {
      for (const words of ["two", "three"]) {
        await finishThenPress(h);
        for (let i = 0; i < 5; i += 1) {
          await tick(h, 0);
        }
        expect(shown(h)).toBe(words);
      }
      expect(errorsShown(h)).toEqual([]);
      expect(held(h, "dialogue")).toEqual(expected);
    };
    await finish();
    expect(h.game.load(saved)).toBe(true);
    await h.game.restore();
    await finish();
  });

  test.each([
    ["shows = false", "receive", "shows = true", "receive", ["one", "two", "three"]],
    ["shows = true", "send", "shows = false", "receive", ["one", "two", "three"]],
  ])("a button changes a waiting line only where its own branch reads the value, with `%s`", async (first, two, second, three, expected) => {
    const source = script(
      `${THREAD}${layout(`if shows then
    thread(side)
  else
    thread("receive")
  end
  button "Switch" @click=switch_side`, "dialogue")}`,
      `
${first === "shows = true" ? "shows = false" : ""}
MIA [receive]: one
${first}
MIA [${two}]: two
${second}
MIA [${second === "shows = true" ? "send" : three}]: three
`.replace(/\n\n/g, "\n"),
      "",
    );
    const h = await playTo(source, "one");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    h.emitEvent("click", h.observedElementIds()[0]!);
    for (const words of ["two", "three"]) {
      await finishThenPress(h);
      for (let i = 0; i < 5; i += 1) {
        await tick(h, 0);
      }
      expect(shown(h)).toBe(words);
    }
    expect(errorsShown(h)).toEqual([]);
    expect(held(h, "dialogue")).toEqual(expected);
  });

  test("a label that raised an error on a table reports nothing else when play resumes from a save", async () => {
    const source = script(
      `${thread("{pick(which.side)}")}${layout("thread(person)", "dialogue")}`,
      `
MIA [receive]: one
person.side = "send"
MIA [send]: two
person.side = "receive"
MIA [receive]: three
`,
      "",
    );
    const saved = (await playTo(source, "one")).game.save();
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    h.game.context.system.previewing = undefined;
    expect(h.game.loadToResume(saved)).toBe(true);
    h.game.start();
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
    expect(errorsShown(h).filter((message) => !message.includes("no such side"))).toEqual([]);
  });

  test("a label that raised an error on a waiting line is reported when play resumes from a save", async () => {
    const source = script(
      `${thread("{pick(which)}")}${layout("thread(side)", "dialogue")}`,
      `
MIA [receive]: one
side = "send"
MIA [send]: two
side = "receive"
MIA [receive]: three
`,
      "",
    );
    const saved = (await playTo(source, "one")).game.save();
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    h.game.context.system.previewing = undefined;
    expect(h.game.loadToResume(saved)).toBe(true);
    h.game.start();
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
    expect(errorsShown(h).some((message) => message.includes("no such side"))).toBe(true);
  });

  test("a line already read ahead goes by what a button changes before it starts", async () => {
    const source = script(
      `${THREAD}${layout(`thread(side)
  button "Switch" @click=switch_side`, "dialogue")}`,
      `
MIA [receive]: one
MIA [send]: two
MIA [send]: three
`,
      "",
    );
    const h = await playTo(source, "one");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    h.emitEvent("click", h.observedElementIds()[0]!);
    await finishThenPress(h);
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
    expect(shown(h)).toBe("two");
    expect(errorsShown(h)).toEqual([]);
    expect(held(h, "dialogue")).toEqual(["one", "two", "three"]);
  });

  test.each([
    ["a story variable", "{side}", 'side = ""', 'side = "receive"', [1, 0, 0]],
    ["the component's parameter", "{which}", 'side = ""', 'side = "receive"', [1, 0, 0]],
    ["a story variable that stays empty", "{side}", 'side = ""', 'other = "BO"', [1, 1, 1]],
    ["a parameter that stays empty", "{which}", 'side = ""', 'other = "BO"', [1, 1, 1]],
    ["a parameter with no value yet", "{which}", "side = nil", 'side = "receive"', [1, 0, 0]],
  ])("a label with no text, from %s, leaves a line to the next template", async (_name, label, before, change, expected) => {
    const source = script(
      `${thread(label).replace("{ text }", "{ text }\n    template.plain #kind=dialogue { text }")}${layout("thread(side)", "dialogue")}`,
      `
${before}
MIA [receive]: one
${change}
MIA [receive]: two
MIA [receive]: three
`,
      "",
    );
    for (const h of [await playTo(source, "three"), await previewLines(source, ["three"])]) {
      expect(errorsShown(h)).toEqual([]);
      expect(templatesOf(h, "dialogue")).toEqual(expected);
    }
  });

  test.each([
    ["the argument", "thread(side)", 'side = "send"', "send"],
    [
      "the condition",
      `if shows then
    thread("receive")
  end`,
      "shows = false",
      "receive",
    ],
  ])("loading a save reads %s as it was saved", async (_name, body, change, variant) => {
    const source = script(
      `${THREAD}${layout(body)}`,
      `
MIA [receive]: one
MIA [receive]: two
${change}
MIA [${variant}]: three
`,
    );
    const h = await playTo(source, "one");
    const saved = h.game.save();
    const next = async () => {
      await finishThenPress(h);
      for (let i = 0; i < 5; i += 1) {
        await tick(h, 0);
      }
    };
    await next();
    await next();
    expect(shown(h)).toBe("three");
    expect(h.game.load(saved)).toBe(true);
    await h.game.restore();
    await next();
    expect(shown(h)).toBe("two");
    expect(held(h, "phone")).toEqual(["one", "two"]);
  });

  test.each([
    ["`layout dialogue`", "dialogue", "", "{which}"],
    ["`layout dialogue` whose label is a story variable", "dialogue", "", "{side}"],
    ["a stream that goes on by itself", "phone", " #advance=auto", "{which}"],
  ])("a save taken while lines wait keeps what they read, in %s", async (_name, name, settings, label) => {
    const source = script(
      `${thread(label).replace("stream.lines", `stream.lines${settings}`)}${layout("thread(side)", name)}`,
      `
MIA [receive]: one
MIA [receive]: two
side = "send"
MIA [send]: three
side = "other"
MIA [other]: four
`,
      name === "phone" ? "[[open phone]]\n" : "",
    );
    const saved = (await playTo(source, "one")).game.save();
    const h = await playTo(source, "one");
    expect(h.game.load(saved)).toBe(true);
    await h.game.restore();
    for (let beat = 0; beat < 6 && shown(h) !== "four"; beat += 1) {
      await finishThenPress(h);
      for (let i = 0; i < 5; i += 1) {
        await tick(h, 0);
      }
    }
    expect(errorsShown(h)).toEqual([]);
    expect(held(h, name)).toEqual(["one", "two", "three", "four"]);
  });

  test.each(["{which}", "{side}"])("going back in `layout dialogue` keeps the lines a label of %s took", async (label) => {
    const source = script(
      `${thread(label)}${layout("thread(side)", "dialogue")}`,
      `
MIA [receive]: one
MIA [receive]: two
side = "send"
MIA [send]: three
`,
      "",
    );
    const h = await playTo(source, "three");
    for (const words of ["two", "one"]) {
      expect((await h.game.rollBack("beat")).moved).toBe(true);
      await flushMicrotasks(10);
      expect(shown(h)).toBe(words);
      expect(held(h, "dialogue")).toEqual(["one", "two", "three"]);
    }
    for (const words of ["two", "three"]) {
      await finishThenPress(h);
      for (let i = 0; i < 5; i += 1) {
        await tick(h, 0);
      }
      expect(shown(h)).toBe(words);
      expect(held(h, "dialogue")).toEqual(["one", "two", "three"]);
    }
    expect(errorsShown(h)).toEqual([]);
  });

  test("an argument that raises an error reports it once, in play and in the preview", async () => {
    const source = script(`${THREAD}${layout("thread(pick(side))")}`, SWITCHED);
    for (const h of [await playTo(source, "two"), await previewLines(source, ["four"])]) {
      expect(errorsShown(h)).toHaveLength(1);
      expect(errorsShown(h)[0]).toContain("no such side");
    }
  });

  test("the preview's replay sends nothing to the player", async () => {
    const source = script(`${THREAD}${layout("thread(side)")}`, SWITCHED);
    const h = await previewLines(source, ["one"]);
    const sent = h.messages.length;
    h.game.setStartFrom({ file: MAIN_URI, line: source.split("\n").findIndex((row) => row.endsWith(": four")) });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    expect(h.messages.slice(sent)).toEqual([]);
  });
});
