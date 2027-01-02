import { describe, expect, test } from "vitest";
import type { TextInstruction } from "../../src/game/core/types/Instruction";
import { PageChannel } from "../../src/game/modules/ui/channels/PageChannel";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";
import { PAGE, PAGE_SCROLLER, type PageEntry } from "../../src/game/modules/ui/types/PageState";

const says = (text: string, more: Partial<TextInstruction> = {}): TextInstruction => ({ control: "show", text, ...more }) as TextInstruction;

const action = (text: string): PageEntry => ({ kind: "action", text: [says(text)] });

function pageOf() {
  const store = new UIStateStore();
  const root = new Element(null, "root", "div", "ui");
  const scroller = new Element(root, "scroller", "div", PAGE_SCROLLER);
  const inner = new Element(scroller, "inner", "div", "inner");
  const now = {
    simulating: false,
    ended: false,
    lag: 0,
    column: new Element(inner, "column", "div", PAGE) as Element | undefined,
  };
  const log: string[] = [];
  const written: { id: string; words: string; instant: boolean; time?: number; shown?: number }[] = [];
  const clicks = new Map<string, () => void>();
  const noted: string[] = [];
  let made = 0;
  const page = new PageChannel(
    store,
    {
      page: () => now.column,
      notePageElement: (el) => void noted.push(el.id),
      listen: (_event, id, respond) => clicks.set(id, () => respond({} as never)),
    },
    { resumeTime: ({ time, lag }: { time?: number; lag?: number }, fresh: boolean) => (time == null || fresh ? time : time + 1000 + (lag ?? 0)) } as never,
    { enqueue: (message: any) => log.push(`${message.method} ${message.params.element}`) } as never,
    {
      writeElements: async (_target, els, words, instant, time, shown) => {
        written.push({ id: els[0]!.id, words: words!.map((e) => e.text).join(""), instant, time, shown });
      },
    },
    {
      simulating: () => now.simulating,
      storyEnded: () => now.ended,
      storyLag: () => now.lag,
      createElement: (parent, state) => {
        const el = new Element(parent, `e${(made += 1)}`, state.type ?? "div", state.name ?? "");
        const kind = state.attributes?.["data-kind"];
        log.push(`create ${el.id} ${el.name}${kind ? ` #kind=${kind}` : ""}`);
        return el;
      },
      updateElement: (el, state) => log.push(`update ${el.id} ${JSON.stringify(state.attributes)}`),
      destroyElement: (el) => {
        el.remove();
        log.push(`destroy ${el.id}`);
      },
      markHandler: (el) => log.push(`handler ${el.id}`),
      noteWords: () => {},
    },
  );
  const beat = (key: string, ...entries: PageEntry[]) => {
    page.shown(key);
    page.record(key, false, (before) => ({ keep: before.length, entries }));
  };
  return { page, store, log, written, clicks, noted, now, beat };
}

describe("the text page", () => {
  test("adds each beat's entries below the ones it has, and types only the new ones", () => {
    const t = pageOf();
    t.beat("1", action("One"));
    t.page.show(true);
    t.beat("2", { kind: "rule" }, { kind: "dialogue", name: "MIA", text: [says("Two")], shown: 1 });
    t.page.show(false, 100);
    expect(t.log).toEqual([
      'update scroller {"data-follow":"end"}',
      "create e1 line #kind=action",
      "create e2 text",
      "create e3 rule",
      "create e4 line #kind=dialogue",
      "create e5 name accent",
      "create e6 text",
    ]);
    expect(t.noted).toEqual(["e1", "e2", "e3", "e4", "e5", "e6"]);
    expect(t.written).toEqual([
      { id: "e1", words: "One", instant: true, time: undefined, shown: 0 },
      { id: "e4", words: "Two", instant: false, time: 100, shown: 1 },
    ]);
  });

  test("a choice's buttons answer until one is chosen, and the chosen words take their place", () => {
    const t = pageOf();
    const chosen: number[] = [];
    t.page.onChoose((index) => chosen.push(index));
    t.beat("1", { kind: "options", options: [[says("Go", { after: 1, over: 2 })], [says("Stay")]] });
    t.page.show(true);
    const [go, stay] = t.written.map(({ id }) => id);
    expect(t.log.filter((entry) => /^(handler|ui\/observe)/.test(entry))).toEqual([
      `handler ${go}`,
      `ui/observe ${go}`,
      `handler ${stay}`,
      `ui/observe ${stay}`,
    ]);
    t.clicks.get(stay!)!();
    t.now.ended = true;
    t.clicks.get(go!)!();
    expect(chosen).toEqual([1]);
    t.log.length = 0;
    t.page.focus(1);
    expect(t.log).toEqual([`update ${go} {"data-focused":null}`, `update ${stay} {"data-focused":""}`]);
    t.page.choose(0);
    expect(t.store.state.page!.entries).toEqual([{ kind: "chosen", text: [{ control: "show", text: "Go" }] }]);
    expect(t.written.at(-1)).toMatchObject({ words: "Go", instant: true });
  });

  test("a repeated beat replaces its own entries and puts back those it absorbed", () => {
    const t = pageOf();
    t.beat("1", action("One"));
    t.page.record("2", false, () => ({ keep: 0, entries: [action("Both")] }));
    expect(t.page.state.absorbed).toEqual([action("One")]);
    let before: readonly PageEntry[] = [];
    t.page.record("2", true, (entries) => {
      before = entries;
      return { keep: 1, entries: [action("Again")] };
    });
    expect(before).toEqual([action("One")]);
    expect(t.page.entries).toEqual([action("One"), action("Again")]);
    expect(t.page.state.absorbed).toBeUndefined();
  });

  test("an ending closes the page, and leaves it when the story goes on", () => {
    const t = pageOf();
    t.beat("1", action("One"));
    t.page.show(true);
    t.page.end("error" as never);
    expect(t.log.at(-1)).toBe("create e3 closing alert");
    t.page.end(null);
    expect(t.log.at(-1)).toBe("destroy e3");
    expect(t.page.entries).toEqual([action("One")]);
  });

  test("a page mounted again is written again, and only its last beat is typed, at the time it was moved to", () => {
    const t = pageOf();
    t.beat("1", action("One"));
    t.page.show(true);
    t.beat("2", action("Two"));
    t.page.show(false, 100);
    t.now.lag = 7;
    t.page.retime(100, { line: 300, words: 300 });
    t.now.column = undefined;
    t.page.mounted();
    t.now.column = new Element(null, "again", "div", PAGE);
    t.page.mounted();
    expect(t.written.map(({ words, instant, time }) => [words, instant, time])).toEqual([
      ["One", true, undefined],
      ["Two", false, 100],
      ["One", true, 1307],
      ["Two", false, 1307],
    ]);
    t.written.length = 0;
    t.page.restore();
    expect(t.written.map(({ words, instant }) => [words, instant])).toEqual([
      ["One", true],
      ["Two", true],
    ]);
  });

  test("a loaded page keeps only the entries it knows, and its beat goes on when it is shown again", () => {
    const t = pageOf();
    t.store.state.page = {
      entries: [action("One"), { kind: "gone" } as never, action("Two")],
      current: 2,
      key: "2",
      shown: 4,
      beat: 4,
    };
    t.page.loaded();
    expect(t.store.state.page).toMatchObject({ entries: [action("One"), action("Two")], current: 1 });
    t.page.started();
    t.page.shown("2");
    expect(t.page.holds()).toBe(true);
    t.page.shown("2");
    expect(t.page.holds()).toBe(false);
  });

  test("a simulated page is recorded and not drawn", () => {
    const t = pageOf();
    t.now.simulating = true;
    t.beat("1", action("One"));
    t.page.show(true);
    t.page.focus(0);
    expect(t.log).toEqual([]);
    expect(t.page.entries).toEqual([action("One")]);
  });
});
