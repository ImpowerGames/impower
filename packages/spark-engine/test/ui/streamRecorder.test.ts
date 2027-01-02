import { layoutStreams, writtenTemplateLabel } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { streamSettings, type StreamLane, type StreamRun } from "../../src/game/core/classes/presenters/streamRuns";
import type { LayoutInstruction, TextInstruction } from "../../src/game/core/types/Instruction";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { PageChannel } from "../../src/game/modules/ui/channels/PageChannel";
import { StreamRecorder } from "../../src/game/modules/ui/channels/StreamRecorder";
import { LayoutCatalog } from "../../src/game/modules/ui/inspect/LayoutCatalog";
import type { UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { LiveClears } from "../../src/game/modules/ui/utils/liveClears";
import { LiveStreamSettings } from "../../src/game/modules/ui/utils/liveStreamSettings";
import { compileProgram } from "../harness/compileProgram";

const says = (text: string): TextInstruction[] => [{ control: "show", text }] as TextInstruction[];

const phone = (props = "", more = "") => `layout phone {
  stream ${props} {
    template.incoming #kind=dialogue #variant=receive { text }
    template.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }
    template.bubble #kind=dialogue { text }
    ${more}
  }
  compose {
    content.draft #kind=dialogue { text }
  }
}
`;

const clear = (carry?: number): LayoutInstruction =>
  ({ control: "clear", name: "phone", ...(carry === undefined ? {} : { carry: [carry] }) }) as unknown as LayoutInstruction;

const close = { control: "close", name: "phone" } as unknown as LayoutInstruction;

function recorderOf(layouts = phone(), clears = false) {
  const store = new UIStateStore();
  const now = {
    sparkle: compileProgram(layouts).sparkle,
    open: ["phone"],
    env: undefined as Record<string, unknown> | undefined,
    ends: false,
    context: {} as UIContext,
  };
  const page = new PageChannel(store, ...([] as unknown as [never, never, never, never, never]));
  const scopes = {
    envOf: (_layout: string, _node: unknown, mounted?: Record<string, unknown>) => mounted ?? {},
    forLine: <T>(_line: unknown, read: () => T) => read(),
    labelOf: (_layout: string, template: never, key: never) => writtenTemplateLabel(template, key),
    apart: <T>(read: () => T) => read(),
    valueOf: (_layout: string, _node: unknown, name: string, envOf: () => Record<string, unknown>) => envOf()[name],
  };
  const settings: LiveStreamSettings = new LiveStreamSettings({
    game: () => ({ program: { sparkle: now.sparkle }, log: () => {}, warn: () => {} }),
    scopes: () => scopes,
    trapped: (read: () => unknown) => ({ value: read() }),
    stackOf: ({ layout, index }: { layout: string; index: number }) => store.state.streams?.[`${layout}/${index}`]?.stack,
    envAt: (node: never, at: never) => recorder.scopeEnv(node, at),
  } as never);
  const recorder: StreamRecorder = new StreamRecorder(
    store,
    page,
    clears
      ? { streamAfter: () => ({ entries: [], emptied: [] }) }
      : new LiveClears({
          game: () => ({ program: { sparkle: now.sparkle } }),
          catalog: () => new LayoutCatalog({ sparkle: () => now.sparkle, context: () => undefined }),
        } as never),
    scopes as never,
    settings,
    {
      sparkle: () => now.sparkle,
      context: () => now.context,
      mountedEnv: () => now.env,
      mountedCaller: () => undefined,
      showingAt: (layout) => layout,
      showingsAfter: () => now.open,
      showingsClosedBy: (events) => new Set(events.flatMap(({ name, control }) => (control === "close" ? [name] : []))),
      endsLinesIn: () => now.ends,
    },
  );
  const node = (layout = "phone") => layoutStreams(now.sparkle, layout)[0]!;
  const line = (words: string, variant = "", more: object = {}): Instructions =>
    ({ text: { dialogue: says(words) }, ...(variant ? { variant } : {}), ...more }) as unknown as Instructions;
  const laneOf = (reads: Instructions, ahead: Instructions[], more: Partial<StreamLane> = {}): StreamRun => ({
    open: false,
    lanes: new Map([
      [
        "phone/0",
        {
          gathering: { settings: streamSettings(node()), refused: [], node: node(), at: { layout: "phone", index: 0 }, opened: false, reads },
          takes: true,
          paces: false,
          ahead,
          aheadReads: ahead,
          follows: false,
          ends: false,
          waits: false,
          ...more,
        },
      ],
    ]),
  });
  let beats = 0;
  const beat = (instructions: Instructions, run?: StreamRun, key = String((beats += 1))) => {
    page.shown(key);
    return recorder.record({ ...instructions, uuid: key } as unknown as Instructions, run);
  };
  const said = (entry: StreamEntry | undefined) => (entry?.text["dialogue"] ?? []).map(({ text }) => text).join("");
  const words = () => recorder.entries("phone").map(said);
  const state = () => recorder.stream("phone/0")!;
  return { store, now, page, recorder, beat, line, laneOf, said, words, state, node };
}

const events = (...layout: LayoutInstruction[]) => ({ layout });

describe("the entries a stream holds", () => {
  test("each line with words adds one entry, numbered in order, and a line with none adds nothing", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.beat({ text: { dialogue: says("  ") } } as unknown as Instructions);
    t.beat({ text: { "choice 0": says("Go.") } } as unknown as Instructions);
    t.beat({ text: { whisper: says("Psst.") } } as unknown as Instructions);
    t.beat(t.line("two", "receive", { speaker: { character: "mia" } }));
    expect(t.recorder.entries("phone")).toEqual([
      { id: 0, template: 2, templateKey: expect.any(String), text: { dialogue: says("one") } },
      { id: 1, template: 0, templateKey: expect.any(String), text: { dialogue: says("two") }, variant: "receive", speaker: "mia" },
    ]);
    expect(t.state()).toMatchObject({ current: 1, next: 2, beat: 5 });
    expect(t.recorder.line).toEqual({ text: { dialogue: says("two") }, variant: "receive", speaker: "mia" });
    expect(t.recorder.entries("elsewhere")).toEqual([]);
  });

  test("a line whose words go on from the last line's replaces that entry and keeps its number", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.beat(t.line("two"));
    t.beat(t.line("two and more", "", { extended: { dialogue: 1 } }));
    expect(t.words()).toEqual(["one", "two and more"]);
    expect(t.state()).toMatchObject({ current: 1, next: 2, entries: [{ id: 0 }, { id: 1, shown: { dialogue: 1 } }], absorbed: [{ id: 1 }] });
    t.beat(t.line("another template", "receive", { extended: { dialogue: 1 } }));
    expect(t.words()).toEqual(["one", "two and more", "another template"]);
  });

  test("the same beat recorded again leaves what the first record left", () => {
    const t = recorderOf(phone("#replace=run #carry=1"));
    t.beat(t.line("one"));
    t.beat(t.line("two"));
    const once = structuredClone(t.store.state);
    t.recorder.record({ ...t.line("two"), uuid: "2" } as unknown as Instructions);
    expect(t.store.state).toEqual(once);
  });

  test("a beat that waits for the player adds its entry as any other", () => {
    const t = recorderOf(phone());
    t.beat(t.line("one"));
    t.beat({ ...t.line("two"), hold: true } as unknown as Instructions);
    expect(t.words()).toEqual(["one", "two"]);
  });

  test("a closed layout's stream leaves the state with the last one that shows it", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.now.open = [];
    t.beat(t.line("two"));
    expect(t.store.state).not.toHaveProperty("streams");
    expect(t.store.state).not.toHaveProperty("streamRuns");
  });
});

describe("when a stream empties", () => {
  test("a clear carries the entries it names and counts itself, and with none named the stream's `#carry` does", () => {
    const t = recorderOf(phone("#carry=1"));
    ["one", "two", "three"].forEach((words) => t.beat(t.line(words)));
    t.beat({ ...t.line("four"), ...events(clear(2)) } as unknown as Instructions);
    expect(t.recorder.entries("phone").map((entry) => [t.said(entry), entry.id, entry.carried])).toEqual([["two", 1, true], ["three", 2, true], ["four", 3, undefined]]);
    expect(t.state()).toMatchObject({ cleared: 1, restart: { carried: 2 }, current: 2 });
    t.beat({ ...t.line("five"), ...events(clear()) } as unknown as Instructions);
    expect(t.words()).toEqual(["four", "five"]);
    expect(t.state().cleared).toBe(2);
  });

  test("a clear carries at least the entry the line goes on from", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.beat(t.line("two"));
    t.beat({ ...t.line("two more", "", { extended: { dialogue: 1 } }), ...events(clear()) } as unknown as Instructions);
    expect(t.recorder.entries("phone").map((entry) => [t.said(entry), entry.id, entry.carried])).toEqual([["two more", 1, true]]);
    expect(t.state().restart).toEqual({ carried: 1 });
  });

  test("a closed layout that opens again on the beat carries nothing", () => {
    const t = recorderOf(phone("#carry=1"));
    t.beat(t.line("one"));
    t.beat({ ...t.line("two"), ...events(close) } as unknown as Instructions);
    expect(t.words()).toEqual(["two"]);
    expect(t.state()).toMatchObject({ cleared: 1, restart: { carried: 0, closed: true } });
  });

  test("a stream marked `#clear` empties on a line it does not take that ends the layout's lines", () => {
    const t = recorderOf(phone(), true);
    t.beat(t.line("one"));
    t.beat({ text: { whisper: says("Psst.") } } as unknown as Instructions);
    expect(t.words()).toEqual(["one"]);
    t.now.ends = true;
    t.beat(t.line("two"));
    expect(t.words()).toEqual(["one", "two"]);
    t.beat({ text: { whisper: says("Psst.") } } as unknown as Instructions);
    expect(t.words()).toEqual([]);
    expect(t.state()).toMatchObject({ cleared: 1, restart: { carried: 0 } });
  });

  test("the look saved for an entry goes with it, and a carried entry keeps its own", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.recorder.saveEntry("styles", "dialogue", { opacity: "0.5" }, true);
    t.beat(t.line("two"));
    t.recorder.saveEntry("styles", "dialogue", { opacity: "0.8" }, true);
    t.beat({ ...t.line("three"), ...events(clear(1)) } as unknown as Instructions);
    expect(t.state().styles).toEqual({ 1: { dialogue: { opacity: "0.8" } } });
  });
});

describe("the lines a run has ahead", () => {
  test("each line ahead holds an entry after the shown ones until its own beat", () => {
    const t = recorderOf();
    const ahead = [t.line("two"), t.line("three", "receive")];
    t.beat(t.line("one"), t.laneOf(t.line("one"), ahead));
    expect(t.words()).toEqual(["one", "two", "three"]);
    expect(t.state()).toMatchObject({ current: 0, next: 1, reserved: 2, entries: [{ id: 0 }, { id: 1 }, { id: 2 }] });
    expect(t.recorder.linesAhead("phone")).toEqual([
      { text: { dialogue: says("two") } },
      { text: { dialogue: says("three") }, variant: "receive" },
    ]);
    t.beat(t.line("two"), t.laneOf(t.line("two"), [ahead[1]!]));
    expect(t.state()).toMatchObject({ current: 1, next: 2, reserved: 1 });
    expect(t.recorder.runLines("phone")).toBe(2);
    t.beat(t.line("three", "receive"), t.laneOf(t.line("three", "receive"), [], { ends: true }));
    expect(t.state()).not.toHaveProperty("reserved");
    expect(t.recorder.runLines("phone")).toBe(0);
    expect(t.recorder.linesAhead("phone")).toEqual([]);
  });

  test("a line ahead that goes on from another holds no entry of its own, and one that joins later holds one unless it is the last", () => {
    const t = recorderOf();
    const more = t.line("two and more", "", { extended: { dialogue: 1 } });
    t.beat(t.line("one"), t.laneOf(t.line("one"), [t.line("two"), more, t.line("reply", "send")]));
    expect(t.words()).toEqual(["one", "two"]);
    t.beat(t.line("one"), t.laneOf(t.line("one"), [t.line("reply", "send"), t.line("three")]));
    expect(t.words()).toEqual(["one", "one", "reply", "three"]);
  });

  test("a line that joins after its own beat holds its own entry while its run has another line", () => {
    const t = recorderOf();
    t.beat(t.line("reply", "send"), t.laneOf(t.line("reply", "send"), [t.line("two")]));
    expect(t.words()).toEqual(["reply", "two"]);
    expect(t.state()).toMatchObject({ reserved: 2 });
  });

  test("a run that waits for a click counts no lines where turns count", () => {
    const t = recorderOf(phone("#replace={mode}"));
    t.now.env = { replace: "run" };
    t.beat(t.line("one"), t.laneOf(t.line("one"), [t.line("two")], { waits: true }));
    expect([t.recorder.runLines("phone"), t.recorder.runLines("phone", 0, true)]).toEqual([1, 0]);
  });

  test("the layout's longest run ahead is the one its rooms are for", () => {
    const t = recorderOf(`layout phone {
  stream { template #kind=dialogue { text } }
  stream { template #kind=dialogue { text } }
}
`);
    t.store.state.streamAhead = { "phone/0": [{ text: {} }], "phone/1": [{ text: {} }, { text: {} }] };
    expect(t.recorder.linesAhead("phone")).toHaveLength(2);
  });
});

describe("a line that joins after its own beat", () => {
  test("waits outside the entries, and joins them on the next beat with the place it comes from", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.beat(t.line("reply", "send"));
    expect(t.words()).toEqual(["one"]);
    expect(t.state()).toMatchObject({ after: { id: 1, variant: "send" }, next: 2 });
    t.beat(t.line("two"));
    expect(t.words()).toEqual(["one", "reply", "two"]);
    expect(t.state()).toMatchObject({ joined: { id: 1 }, current: 2 });
    expect(t.state()).not.toHaveProperty("after");
    const [, joined] = t.state().entries;
    expect(t.recorder.originWord(t.node(), joined!, { layout: "phone", index: 0 })).toBe("draft");
    expect(t.recorder.originWord(t.node(), t.state().entries[0]!, { layout: "phone", index: 0 })).toBeUndefined();
    expect(t.recorder.originWord(t.node(), { ...joined!, from: "elsewhere" }, { layout: "phone", index: 0 })).toBe("elsewhere");
  });

  test("the story's end joins it once, and the ended beat recorded again changes nothing", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    t.beat(t.line("reply", "send"));
    expect(t.recorder.ended).toBe(false);
    expect(t.recorder.end().map(([key]) => key)).toEqual(["phone/0"]);
    expect([t.words(), t.recorder.ended]).toEqual([["one", "reply"], true]);
    expect(t.recorder.end()).toEqual([]);
    const ended = structuredClone(t.state());
    t.recorder.record({ ...t.line("reply", "send"), uuid: "2" } as unknown as Instructions);
    expect(t.state()).toEqual(ended);
    t.beat(t.line("two"));
    expect([t.words(), t.recorder.ended]).toEqual([["one", "reply", "two"], false]);
  });

  test("a layout that closes hands over its stream with the line joined, once and to that layout only", () => {
    const t = recorderOf();
    const closing = () => {
      t.now.open = ["phone"];
      t.beat({ ...t.line("reply", "send"), ...events(clear()) } as unknown as Instructions);
      t.now.open = [];
      t.beat({ ...events(close) } as unknown as Instructions);
    };
    closing();
    expect(t.recorder.takeClosing("note")).toEqual([]);
    const [[key, stream] = []] = t.recorder.takeClosing("phone");
    expect([key, stream!.entries.map(t.said), stream!.ended]).toEqual(["phone/0", ["reply"], true]);
    expect(t.recorder.takeClosing("phone")).toEqual([]);
    closing();
    t.recorder.forgetClosing();
    expect(t.recorder.takeClosing("phone")).toEqual([]);
  });
});

describe("what a save brings back", () => {
  test("a stream saved with no numbers is numbered, its waiting entries and the ones it took in too", () => {
    const t = recorderOf();
    const entry = (words: string) => ({ template: 2, text: { dialogue: says(words) } });
    t.store.state.streams = {
      "phone/0": { entries: [entry("one"), entry("two"), entry("three")], current: 1, reserved: 1, absorbed: [entry("two")] },
      "note/0": { entries: [{ ...entry("one"), id: 4 }], current: 0, next: 5 },
    };
    t.recorder.loaded();
    expect(t.state()).toMatchObject({ entries: [{ id: 0 }, { id: 1 }, { id: 2 }], absorbed: [{ id: 1 }], next: 2 });
    expect(t.recorder.stream("note/0")).toMatchObject({ entries: [{ id: 4 }], next: 5 });
  });

  test("the first beat shown after a load is the saved one again, and a later one is new", () => {
    const t = recorderOf();
    t.beat(t.line("one"), undefined, "a");
    const saved = t.state().key!;
    t.recorder.loaded();
    expect(t.recorder.line).toBeUndefined();
    t.recorder.started();
    t.page.shown("b");
    t.recorder.shown(saved);
    t.recorder.record({ ...t.line("one"), uuid: "a" } as unknown as Instructions);
    expect(t.words()).toEqual(["one"]);
    t.page.shown("c");
    t.recorder.shown(saved);
    t.recorder.record({ ...t.line("one"), uuid: "a" } as unknown as Instructions);
    expect(t.words()).toEqual(["one", "one"]);
  });

  test("a look is saved on the entry that is shown, then changed and taken off by name", () => {
    const t = recorderOf();
    t.beat(t.line("one"));
    const { recorder } = t;
    recorder.saveEntry("attributes", "toString", { open: "", side: null }, true);
    expect(t.state().attributes![0]).toEqual({ toString: { open: "", side: "" } });
    expect(recorder.entryKeys("attributes", "toString")).toEqual(new Set(["open", "side"]));
    expect(recorder.entryKeys("attributes", "constructor")).toEqual(new Set());
    expect(recorder.entryKeys("styles", "toString")).toEqual(new Set());
    recorder.saveEntry("attributes", "constructor", { open: "1" }, false);
    recorder.saveEntry("attributes", "toString", { open: "1" }, false);
    expect(t.state().attributes![0]).toEqual({ toString: { open: "1", side: "" } });
    recorder.saveEntry("attributes", "toString", null, false);
    expect(t.state().attributes![0]).toEqual({});
  });

  test("no look is saved while the stream has no line of its own on the beat", () => {
    const t = recorderOf();
    t.beat({ text: { whisper: says("Psst.") } } as unknown as Instructions, t.laneOf({} as Instructions, [t.line("one")]));
    expect(t.words()).toEqual(["one"]);
    t.recorder.saveEntry("styles", "dialogue", { opacity: "0" }, true);
    expect(t.state()).not.toHaveProperty("styles");
  });
});

describe("what a stream reads", () => {
  test("each stream's stack is handed back, and kept only where a value sets it", () => {
    const written = recorderOf(phone("#stack=bottom"));
    expect(written.beat(written.line("one"))).toEqual([{ key: "phone/0", stack: "bottom" }]);
    expect(written.state()).not.toHaveProperty("stack");
    const live = recorderOf(phone("#stack={side}"));
    live.now.env = { stack: "bottom" };
    expect(live.beat(live.line("one"))).toEqual([{ key: "phone/0", stack: "bottom" }]);
    expect(live.state().stack).toBe("bottom");
  });

  test("an entry finds its template by its key, and by its line once the key is gone", () => {
    const t = recorderOf();
    const at = { layout: "phone", index: 0 };
    t.beat(t.line("one", "receive"));
    const [entry] = t.state().entries;
    const [first, second, third] = t.node().templates;
    const moved = { ...t.node(), templates: [second, third, first] } as never;
    expect(t.recorder.resolvedTemplate(moved, entry!, at)).toBe(first);
    expect(t.recorder.resolvedTemplate(moved, { ...entry!, templateKey: "gone" }, at)).toBe(first);
    expect(t.recorder.resolvedTemplate(moved, { template: 1, text: {} }, at)).toBe(third);
  });

  test("a template's values are those of the drawn stream that holds it", () => {
    const t = recorderOf();
    t.now.env = { who: "mia" };
    expect(t.recorder.envOf("phone", t.node().templates[1]!)).toEqual({ who: "mia" });
    expect(t.recorder.envOf("phone", {} as never)).toEqual({});
  });

  test("an avatar is the picture its speaker names, in either form", () => {
    const t = recorderOf();
    t.now.context = { character: { mia: { avatar: "mia_face" }, sam: { avatar: { $name: "sam_face" } }, kit: { avatar: 3 } } } as unknown as UIContext;
    const of = (speaker?: string) => t.recorder.avatarOf({ template: 0, text: {}, ...(speaker ? { speaker } : {}) });
    expect([of("mia"), of("sam"), of("kit"), of("nobody"), of()]).toEqual(["mia_face", "sam_face", "", "", ""]);
  });
});
