import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { LineTexts } from "../../src/game/modules/ui/channels/LineTexts";
import { UIStateStore, type LineLabels, type LineText, type UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { compileUI } from "./harness/uiTestHarness";

const { sparkle } = compileUI(`store who = "sam"

layout phone {
  incoming #variant=receive { text }
  outgoing #speaker=sam { text }
  note { text }
  bound #speaker={who} { text }
}

layout wall {
  incoming #variant=left { text }
}

scene start
  hello
end
`).program;

function linesOf(state: UIState = {}) {
  const store = new UIStateStore();
  store.state = state;
  const now = {
    system: { composeBeats: true } as { composeBeats?: boolean; simulating?: string },
    replaying: false,
    showings: ["main", "phone"],
    sparkle: sparkle as typeof sparkle,
    marked: [] as string[],
  };
  const asked = { conditions: 0 };
  const lines = new LineTexts(
    {
      store,
      clears: { marksLine: (_, showing) => now.marked.includes(showing) },
      styleImages: {
        noteStyleConditions: () => {
          asked.conditions += 1;
          return [];
        },
      },
    },
    {
      context: () => ({ system: now.system }) as never,
      sparkle: () => now.sparkle,
      replaying: () => now.replaying,
      showings: () => now.showings,
    },
  );
  return { lines, store, now, asked };
}

const said = (text: string, labels: LineLabels = {}): LineText => ({ ...labels, text: [{ text }] as never });

const beat = (fields: object): Instructions => ({ end: 0, ...fields }) as never;

const words = (state: UIState) =>
  Object.fromEntries(Object.entries(state.lineText ?? {}).map(([target, saved]) => [target, saved.map(({ text }) => (text[0] as { text: string }).text)]));

describe("the line that is said", () => {
  test("keeps its variant and its speaker, and a line without either forgets them", () => {
    const { lines, store } = linesOf();
    lines.noteLine(beat({ text: { dialogue: [] }, variant: "left", speaker: { character: "sam" } }));
    expect(store.state.line).toEqual({ variant: "left", speaker: "sam" });
    lines.noteLine(beat({ text: { dialogue: [] }, speaker: { character: "mia" } }));
    expect(store.state.line).toEqual({ speaker: "mia" });
    lines.noteLine(beat({ text: { action: [] }, speaker: { name: "Someone" } }));
    expect(store.state).not.toHaveProperty("line");
  });

  test("stands through a beat that writes nothing but choices", () => {
    const { lines, store } = linesOf({ line: { variant: "left" } });
    lines.noteLine(beat({}));
    lines.noteLine(beat({ text: { "choice.0": [] }, choices: ["choice.0"] }));
    expect(store.state.line).toEqual({ variant: "left" });
    lines.noteLine(beat({ text: { "choice.0": [], action: [] }, choices: ["choice.0"] }));
    expect(store.state).not.toHaveProperty("line");
  });

  test("notes the style conditions unless a composed beat already has them", () => {
    const { lines, store, now, asked } = linesOf({ styleConditions: {} });
    const notes = () => {
      asked.conditions = 0;
      lines.noteLine(beat({}));
      return asked.conditions;
    };
    expect(notes()).toBe(0);
    now.replaying = true;
    expect(notes()).toBe(1);
    now.replaying = false;
    now.system = { composeBeats: true, simulating: "start" };
    expect(notes()).toBe(0);
    now.system = {};
    expect(notes()).toBe(1);
    now.system = { composeBeats: true };
    delete store.state.styleConditions;
    expect(notes()).toBe(1);
    now.system = { composeBeats: true, simulating: "start" };
    expect(notes()).toBe(1);
  });
});

describe("the texts saved for a line", () => {
  test("are held while an open layout limits an element to that line", () => {
    const { lines, now } = linesOf();
    const held = (target: string, labels: LineLabels) => lines.held(target, labels, false);
    expect(held("incoming", { variant: "receive" })).toBe(true);
    expect(held("incoming", { variant: "left" })).toBe(false);
    expect(held("outgoing", { speaker: "sam" })).toBe(true);
    expect(held("outgoing", { speaker: "mia" })).toBe(false);
    expect(held("note", { speaker: "sam" })).toBe(false);
    expect(held("bound", { speaker: "mia" })).toBe(true);
    now.showings = ["main"];
    expect(held("incoming", { variant: "receive" })).toBe(false);
    expect(lines.held("incoming", { variant: "left" }, false, ["wall"])).toBe(true);
  });

  test("are held whatever the layouts say for a target of several words, or without layouts", () => {
    const { lines, now } = linesOf();
    expect(lines.held("phone incoming", {}, false)).toBe(true);
    now.sparkle = undefined as never;
    expect(lines.held("incoming", {}, false)).toBe(true);
  });

  test("are not held by an element that the next line clears, when only unmarked ones count", () => {
    const { lines, now } = linesOf();
    now.marked = ["phone"];
    expect(lines.held("incoming", { variant: "receive" }, true)).toBe(false);
    expect(lines.held("incoming", { variant: "receive" }, false)).toBe(true);
  });

  test("give way to a new line with the same labels, and to one whose element is cleared", () => {
    const receive = { variant: "receive" };
    const { lines, store, now } = linesOf({
      line: receive,
      lineText: { incoming: [said("old", receive), said("Sam's", { ...receive, speaker: "sam" }), said("closed", { variant: "left" })] },
    });
    lines.replace("incoming");
    expect(words(store.state)).toEqual({ incoming: ["Sam's"] });
    now.marked = ["phone"];
    lines.replace("incoming");
    expect(store.state).not.toHaveProperty("lineText");
  });

  test("are dropped when their layout has closed, and kept when no layout could ever hold them", () => {
    const { lines, store, now } = linesOf({
      lineText: {
        incoming: [said("receive", { variant: "receive" }), said("left", { variant: "left" }), said("shout", { variant: "shout" })],
        outgoing: [said("sam", { speaker: "sam" })],
      },
    });
    lines.prune();
    expect(words(store.state)).toEqual({ incoming: ["receive", "shout"], outgoing: ["sam"] });
    now.showings = ["main"];
    lines.prune();
    expect(words(store.state)).toEqual({ incoming: ["shout"] });
  });

  test("of a target named like a member of every object are its own", () => {
    const { lines, store } = linesOf({ lineText: { note: [said("kept")] } });
    lines.keep("constructor", () => false);
    expect(words(store.state)).toEqual({ note: ["kept"] });
    store.state.lineText = JSON.parse('{"__proto__":[{"text":[{"text":"a"}]},{"text":[{"text":"b"}]}]}');
    lines.keep("__proto__", ({ text }) => (text[0] as { text: string }).text === "b");
    expect(Object.keys(store.state.lineText!)).toEqual(["__proto__"]);
    expect(words(store.state)).toEqual({ ["__proto__"]: ["b"] });
    lines.keep("__proto__", () => false);
    expect(store.state).not.toHaveProperty("lineText");
  });
});
