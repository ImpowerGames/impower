import { describe, expect, test } from "vitest";
import { ContentRestorer } from "../../src/game/modules/ui/channels/ContentRestorer";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { elementParts } from "./harness/elementParts";

function restorerOf(state: UIState = {}) {
  const { tree, root, add, names } = elementParts();
  const now = { plan: new Map<string, Element[]>(), simulating: false };
  const contents = new Map<Element, Set<string>>();
  const did: unknown[][] = [];
  const all = () => {
    const found: Element[] = [];
    const visit = (el: Element) => {
      found.push(el);
      el.children.forEach(visit);
    };
    visit(root);
    return found;
  };
  const reach = (within?: (el: Element) => boolean) => (within ? names(all().filter(within)) : "everywhere");
  const task =
    (what: string) =>
    async (target: string, within?: (el: Element) => boolean, ...more: unknown[]): Promise<void> => {
      did.push([what, target, reach(within), ...more]);
    };
  const step =
    (what: string) =>
    (): void => {
      did.push([what]);
    };
  const restorer = new ContentRestorer(
    {
      store: { state },
      tree,
      saved: { textRestorePlan: () => now.plan },
      timeline: {
        contentsOf: (el) => {
          const known = contents.get(el) ?? new Set();
          contents.set(el, known);
          return known as never;
        },
      },
      composer: { noteSettledStyle: (el) => void did.push(["settled", el]) },
      styleImages: {
        recordNamedStyleImages: step("named styles"),
        restoreStyleImages: (within) => {
          did.push(["styles", reach(within)]);
          return [Promise.resolve()];
        },
        replayCarriedStylePictures: ((shows: unknown, settled: (el: unknown) => void) => {
          did.push(["carried", shows]);
          settled("styled");
          return [Promise.resolve()];
        }) as never,
        noteRestoredStyleImages: step("styles restored"),
      },
      text: {
        settle: step("settle"),
        restoreOnto: async (target, elements) => void did.push(["text", target, names(elements)]),
      },
      image: { clearedStyleShows: { box: {} }, restore: task("image") },
      style: { restore: task("style") },
      attributes: { restore: task("attributes") as never },
      page: { restore: step("page") },
      streams: {
        restore: step("streams"),
        entryKeys: ((kind: string, target: string) => `${kind} of ${target}`) as never,
        remounted: ((...tests: ((el: Element) => boolean)[]) =>
          did.push(["remounted", ...tests.map((by) => reach(by))])) as never,
        rewriteHeld: ((by: (el: Element) => boolean) => did.push(["held", reach(by)])) as never,
      },
      casts: { restore: step("casts") },
    },
    { simulating: () => now.simulating },
  );
  return { restorer, state, tree, root, add, now, did, contents };
}

const SAVED: UIState = {
  image: { portrait: [] },
  style: { box: {} },
  attributes: { card: {} },
};

describe("restoring what the story saved", () => {
  test("goes over the whole screen in one order: text, pictures, styles, entries, then style pictures", async () => {
    const { restorer, root, add, now, did } = restorerOf({ ...SAVED });
    const box = add(root, "dialogue");
    now.plan = new Map([["dialogue", [box]], ["action", []]]);
    const tasks = restorer.restoreAll();
    expect(tasks).toHaveLength(7);
    await Promise.all(tasks);
    expect(did).toEqual([
      ["settle"],
      ["named styles"],
      ["text", "dialogue", [box.id]],
      ["image", "portrait", "everywhere"],
      ["style", "box", "everywhere"],
      ["attributes", "card", "everywhere"],
      ["page"],
      ["streams"],
      ["casts"],
      ["styles", "everywhere"],
      ["carried", { box: {} }],
      ["settled", "styled"],
      ["styles restored"],
    ]);
  });

  test("for layouts mounted again puts back text, styles and attributes", async () => {
    const { restorer, root, add, now, did } = restorerOf({ ...SAVED });
    const box = add(root, "dialogue");
    now.plan = new Map([["dialogue", [box]]]);
    await Promise.all(restorer.restoreRouted());
    expect(did).toEqual([
      ["text", "dialogue", [box.id]],
      ["style", "box", "everywhere"],
      ["attributes", "card", "everywhere"],
    ]);
  });

  test("inside one layout puts back its pictures and the text a script wrote", async () => {
    const { restorer, state, root, add, now, did } = restorerOf();
    const hud = add(root, "hud");
    const box = add(hud, "dialogue");
    const outside = add(root, "dialogue");
    now.plan = new Map([["dialogue", [box, outside]], ["action", [box]], ["note", [outside]]]);
    expect(restorer.restoreIn(hud)).toEqual([]);
    state.text = { dialogue: [], action: [], note: [] };
    expect(restorer.restoreIn(hud)).toEqual([]);
    state.writtenTexts = { dialogue: true, note: true };
    state.image = { portrait: [] };
    await Promise.all(restorer.restoreIn(hud));
    expect(did).toEqual([
      ["named styles"],
      ["image", "portrait", [hud.id, box.id]],
      ["styles", [hud.id, box.id]],
      ["text", "dialogue", [box.id]],
    ]);
  });
});

describe("rewriting what a refresh mounted again", () => {
  test("puts back the content of the new elements, and of those whose text slots were replaced", () => {
    const { restorer, state, tree, root, add, now, did, contents } = restorerOf({ ...SAVED });
    const panel = add(root, "panel");
    const row = add(panel, "row");
    const said = add(row, "dialogue");
    const stream = add(row, "stream");
    tree.noteStream(stream);
    const entry = add(stream, "entry");
    const partly = add(root, "dialogue");
    add(partly, "text");
    tree.noteSlots(partly);
    add(partly, "stroke");
    const kept = add(root, "dialogue");
    now.plan = new Map([["dialogue", [said, partly, kept]], ["action", [kept]]]);
    state.style = {};
    restorer.rewriteRemounted([row]);
    const rebuilt = [row.id, said.id, stream.id, entry.id];
    expect(did).toEqual([
      ["text", "dialogue", [said.id, partly.id]],
      ["named styles"],
      ["image", "portrait", rebuilt],
      ["styles", rebuilt],
      ["attributes", "card", [row.id, said.id, stream.id]],
      ["attributes", "card", [entry.id], "attributes of card"],
      ["remounted", [...rebuilt, partly.id], rebuilt, [root.id, panel.id, row.id]],
      ["held", [root.id, panel.id, ...rebuilt, partly.id]],
    ]);
    expect([said, partly, kept].map((el) => [...(contents.get(el) ?? [])])).toEqual([["text"], ["text"], []]);
  });

  test("does nothing for no element, or while a route is simulated", () => {
    const { restorer, root, now, did } = restorerOf({ ...SAVED });
    restorer.rewriteRemounted([]);
    now.simulating = true;
    restorer.rewriteRemounted([root]);
    expect(did).toEqual([]);
  });
});
