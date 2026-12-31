import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { coordinator, finishThenPress, press, tick, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const CHARACTERS = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}
`;

const PLAIN = "template.bubble #kind=dialogue { text }";

const REPLIES = `template.incoming #kind=dialogue #variant=receive { text }
    template.outgoing #kind=dialogue #variant=send #add=after { text }`;

const phone = (props: string, templates = PLAIN, beside = "") => `layout phone {
  stream.thread ${props} {
    ${templates}
  }
  ${beside}
}
`;

const script = (layouts: string, lines: string) => `${CHARACTERS}
${layouts}
scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LINES = `
MIA: slight problem
MIA: doors locked
The street is empty.
MIA: still here?
`;

const wordsOf = (text: Record<string, { text?: string }[]> | undefined): string =>
  ["dialogue", "action"]
    .flatMap((target) => text?.[target] ?? [])
    .map((event) => event.text)
    .join("");

const shown = (h: Harness): string => wordsOf(coordinator(h)?._instructions?.text);

const stateOf = (h: Harness, index = 0): any => (h.game.module.ui as any)._state.streams?.[`phone/${index}`];

const started = (h: Harness, index = 0): string[] => {
  const entries = h.game.module.ui.streams.entries("phone", index) as StreamEntry[];
  return entries
    .slice(0, entries.length - (stateOf(h, index)?.reserved ?? 0))
    .map((entry) => (entry.carried ? `${wordsOf(entry.text)} (carried)` : wordsOf(entry.text)));
};

const mounted = (h: Harness): any[] =>
  (h.game.module.ui.streams as any)._mounted.get("phone/0")?.[0]?.entries ?? [];

async function settle(h: Harness) {
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

async function load(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  return h;
}

async function play(source: string) {
  const h = await load(source);
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  await settle(h);
  return h;
}

async function next(h: Harness, line?: string) {
  await finishThenPress(h);
  if (line !== undefined) {
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
      await tick(h, 50);
    }
    expect(shown(h)).toBe(line);
  }
  await settle(h);
}

async function tickUntil(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
  await settle(h);
}

describe("a stream marked `#clear` (I-3756)", () => {
  test("keeps its entries through the lines it takes, is empty at a line that goes elsewhere, and then holds the next line alone", async () => {
    const h = await play(script(phone("#clear"), LINES));
    await next(h, "doors locked");
    expect(started(h)).toEqual(["slight problem", "doors locked"]);
    const cleared = stateOf(h).cleared ?? 0;
    await next(h, "The street is empty.");
    expect(started(h)).toEqual([]);
    expect(mounted(h)).toEqual([]);
    expect(stateOf(h).restart).toEqual({ carried: 0 });
    expect(stateOf(h).cleared).toBe(cleared + 1);
    await typed(h);
    expect(stateOf(h).cleared).toBe(cleared + 1);
    await next(h, "still here?");
    expect(started(h)).toEqual(["still here?"]);
    expect(stateOf(h).cleared).toBe(cleared + 1);
  });

  test.each([
    ["#clear", []],
    ["#clear=true", []],
    ["#clear=false", ["slight problem", "doors locked"]],
    ["", ["slight problem", "doors locked"]],
  ])("written `%s` leaves %j at the line that goes elsewhere", async (props, kept) => {
    const h = await play(script(phone(props), LINES));
    await next(h, "doors locked");
    await next(h, "The street is empty.");
    expect(started(h)).toEqual(kept);
  });

  test("empties by itself at the line after a run that advances by itself", async () => {
    const h = await play(script(phone("#advance=auto #pause=0.2s #clear"), LINES));
    await tickUntil(h, "doors locked");
    expect(started(h)).toEqual(["slight problem", "doors locked"]);
    await next(h, "The street is empty.");
    expect(started(h)).toEqual([]);
    await next(h, "still here?");
    expect(started(h)).toEqual(["still here?"]);
  });

  test("empties once over several lines that go elsewhere", async () => {
    const h = await play(script(phone("#clear"), "MIA: one\nThe street is empty.\nA door shuts.\nMIA: two"));
    const cleared = stateOf(h).cleared ?? 0;
    await next(h, "The street is empty.");
    await next(h, "A door shuts.");
    expect(started(h)).toEqual([]);
    expect(stateOf(h).cleared).toBe(cleared + 1);
  });

  test.each([
    ["the second wait of `> >`", "MIA: one > >\nMIA: two"],
    ["a picture shown by itself", "MIA: one\n[[show backdrop city]] >\nMIA: two"],
  ])("empties at a beat with no words: %s", async (_, lines) => {
    const h = await play(script(phone("#clear"), lines));
    expect(started(h)).toEqual(["one"]);
    await next(h);
    expect(shown(h)).toBe("");
    expect(started(h)).toEqual([]);
  });

  test("keeps its entries at a line whose `#add=after` entry has not joined, and at the wordless beat where it joins", async () => {
    const h = await play(
      script(
        phone("#clear", REPLIES),
        "MIA [receive]: slight problem\nSAM [send]: Got it. > >\nMIA [receive]: later",
      ),
    );
    await next(h, "Got it.");
    expect(started(h)).toEqual(["slight problem"]);
    await next(h);
    expect(shown(h)).toBe("");
    expect(started(h)).toEqual(["slight problem", "Got it."]);
    await next(h, "later");
    expect(started(h)).toEqual(["slight problem", "Got it.", "later"]);
  });

  test("an `#add=after` entry that joins at a line that goes elsewhere keeps the entries, and the line after that empties them", async () => {
    const h = await play(
      script(
        phone("#clear", REPLIES),
        "MIA [receive]: slight problem\nSAM [send]: Got it.\nThe street is empty.\nA door shuts.",
      ),
    );
    await next(h, "Got it.");
    await next(h, "The street is empty.");
    expect(started(h)).toEqual(["slight problem", "Got it."]);
    await next(h, "A door shuts.");
    expect(started(h)).toEqual([]);
  });

  test("keeps its entries through a line continued in the same box", async () => {
    const h = await play(script(phone("#clear"), "MIA: one\nMIA: on my .. >\nMIA: .. way\nThe street is empty."));
    await next(h, "on my");
    await next(h, "on my way");
    expect(started(h)).toEqual(["one", "on my way"]);
    await next(h, "The street is empty.");
    expect(started(h)).toEqual([]);
  });

  test.each([
    ["keeps its entries at a picture shown while a box waits to be continued", { extended: {} }, ["one", "two"]],
    ["empties at the same picture when no box waits", {}, []],
  ])("%s", async (_, box, kept) => {
    const h = await play(script(phone("#clear"), "MIA: one\nMIA: two"));
    await next(h, "two");
    new Coordinator(h.game, { end: 1, image: { backdrop: [{ control: "show", assets: ["city"] }] }, ...box } as never);
    await flushMicrotasks(20);
    expect(started(h)).toEqual(kept);
  });

  test("keeps its entries at a held beat", async () => {
    const h = await play(script(phone("#clear"), LINES));
    await next(h, "doors locked");
    const cleared = stateOf(h).cleared ?? 0;
    new Coordinator(h.game, { ...coordinator(h)._instructions, hold: true } as never);
    await flushMicrotasks(20);
    expect(started(h)).toEqual(["slight problem", "doors locked"]);
    expect(stateOf(h).cleared ?? 0).toBe(cleared);
  });

  test("a menu shown by itself leaves it as it leaves an element marked `#clear`, unless the menu is in the stream's own layout", async () => {
    const menu = "MIA: which way?\nThe street is empty.\nMIA: well?\nchoose\n  * [left]\n    MIA: left\n  * [right]\n    MIA: right\nend";
    const texts = async (layouts: string) => {
      const h = await play(script(layouts, menu));
      await next(h, "The street is empty.");
      expect(started(h)).toEqual([]);
      await next(h, "well?");
      for (let i = 0; i < 6 && !coordinator(h)._instructions.choices?.length; i += 1) {
        await next(h);
      }
      expect(coordinator(h)._instructions.choices).toHaveLength(2);
      return { shown: shown(h), entries: started(h) };
    };
    expect(await texts(phone("#clear"))).toEqual({ shown: "", entries: ["well?"] });
    expect(await texts(phone("#clear", PLAIN, "options { choice { text } }"))).toEqual({ shown: "", entries: [] });
  });
});

describe("`#clear`, `#replace=run` and `#carry` together (I-3756)", () => {
  test.each([
    ["", { again: ["one", "two"], elsewhere: ["one", "two"], after: ["one", "two", "three"] }],
    ["#replace=run", { again: ["two"], elsewhere: ["two"], after: ["three"] }],
    ["#clear", { again: ["one", "two"], elsewhere: [], after: ["three"] }],
    ["#replace=run #clear", { again: ["two"], elsewhere: [], after: ["three"] }],
  ])("a stream written `%s` over a second run, a line that goes elsewhere and a third run", async (props, expected) => {
    const h = await play(script(phone(props), "MIA: one\nMIA: two\nThe street is empty.\nMIA: three"));
    await next(h, "two");
    const again = started(h);
    await next(h, "The street is empty.");
    const elsewhere = started(h);
    await next(h, "three");
    expect({ again, elsewhere, after: started(h) }).toEqual(expected);
  });

  test("`#carry=1` keeps an entry through a replace and through `[[clear NAME]]`, and none through the emptying", async () => {
    const h = await play(
      script(
        phone("#replace=run #clear #carry=1"),
        "MIA: one\nMIA: two\n[[clear phone]]\nMIA: three\nThe street is empty.\nMIA: four\n[[clear phone]]\nA door shuts.",
      ),
    );
    await next(h, "two");
    expect(started(h)).toEqual(["one (carried)", "two"]);
    await next(h, "three");
    expect(started(h)).toEqual(["two (carried)", "three"]);
    await next(h, "The street is empty.");
    expect(started(h)).toEqual([]);
    await next(h, "four");
    expect(started(h)).toEqual(["four"]);
    await next(h, "A door shuts.");
    expect(started(h)).toEqual([]);
  });

  test("two streams of one layout that take different lines: each marked `#clear` empties at a line only the other takes", async () => {
    const h = await play(
      script(
        `layout phone {
  stream.left #clear #carry=1 { template.bubble #kind=dialogue #speaker=MIA { text } }
  stream.right { template.bubble #kind=dialogue #speaker=SAM { text } }
}
`,
        "MIA: one\nMIA: two\nSAM: three\nMIA: four",
      ),
    );
    await next(h, "two");
    expect([started(h, 0), started(h, 1)]).toEqual([["one", "two"], []]);
    await next(h, "three");
    expect([started(h, 0), started(h, 1)]).toEqual([[], ["three"]]);
    await next(h, "four");
    expect([started(h, 0), started(h, 1)]).toEqual([["four"], ["three"]]);
  });

  test("in a gathered run, the emptied stream keeps the room of its lines still to come", async () => {
    const h = await play(
      script(
        `layout phone {
  stream.left #advance=auto #pause=0.2s #replace=run #clear { template.bubble #kind=dialogue #speaker=MIA { text } }
  stream.right #advance=auto #pause=0.2s { template.bubble #kind=dialogue #speaker=SAM #add=after { text } }
}
`,
        "MIA: zero >\nMIA: one\nSAM: two\nMIA: three",
      ),
    );
    await next(h, "one");
    expect(started(h, 0)).toEqual(["one"]);
    await tickUntil(h, "two");
    expect(started(h, 0)).toEqual([]);
    expect(stateOf(h, 0).reserved).toBe(1);
    await tickUntil(h, "three");
    expect([started(h, 0), started(h, 1)]).toEqual([["three"], ["two"]]);
  });
});

describe("the emptied stream after a step back, a load and in the preview (I-3756)", () => {
  const SOURCE = script(phone("#clear #carry=1"), LINES);

  async function resumed(h: Harness) {
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = await load(SOURCE);
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    await settle(loaded);
    return loaded;
  }

  test("a step back onto the emptying shows it empty, and one more shows the entries it removed", async () => {
    const h = await play(SOURCE);
    await next(h, "doors locked");
    await next(h, "The street is empty.");
    await next(h, "still here?");
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("The street is empty.");
    expect(started(h)).toEqual([]);
    expect(mounted(h)).toEqual([]);
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("doors locked");
    expect(started(h)).toEqual(["slight problem", "doors locked"]);
    expect(mounted(h)).toHaveLength(2);
  });

  test("a save taken at the emptying and one taken on the line after it load as the game had them", async () => {
    const h = await play(SOURCE);
    await next(h, "doors locked");
    await next(h, "The street is empty.");
    const emptied = await resumed(h);
    expect(shown(emptied)).toBe("The street is empty.");
    expect(started(emptied)).toEqual([]);
    expect(mounted(emptied)).toEqual([]);
    await next(emptied, "still here?");
    expect(started(emptied)).toEqual(["still here?"]);
    await next(h, "still here?");
    const after = await resumed(h);
    expect(shown(after)).toBe("still here?");
    expect(started(after)).toEqual(["still here?"]);
  });

  test.each([
    ["MIA: doors locked", ["slight problem", "doors locked"]],
    ["The street is empty.", []],
    ["MIA: still here?", ["still here?"]],
  ])("the preview on `%s` shows %j", async (text, expected) => {
    const line = SOURCE.split("\n").findIndex((row) => row.includes(text));
    const h = createHarness(SOURCE, line, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(line);
    await flushMicrotasks(30);
    expect(started(h)).toEqual(expected);
    expect(mounted(h)).toHaveLength(expected.length);
  });
});

test("a click that shows the whole of the line that emptied the stream leaves it empty (I-3756)", async () => {
  const h = await play(script(phone("#clear"), LINES));
  await next(h, "doors locked");
  await next(h, "The street is empty.");
  expect(coordinator(h)._finishedExecution).toBe(false);
  await press(h);
  expect(coordinator(h)._finishedExecution).toBe(true);
  expect(shown(h)).toBe("The street is empty.");
  expect(started(h)).toEqual([]);
});
