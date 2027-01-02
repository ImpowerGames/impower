import { describe, expect, test } from "vitest";
import { TargetVisibility } from "../../src/game/modules/ui/channels/TargetVisibility";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { elementParts } from "./harness/elementParts";

function visibilityOf() {
  const { tree, root, add, names } = elementParts();
  const now = {
    simulating: false,
    canMove: false,
    moving: false,
    waits: true,
    roots: new Set<Element>(),
    style: {} as Record<string, unknown>,
    context: true,
    ownPaths: { text: new Set<string>(), image: new Set<string>() },
  };
  const log: unknown[][] = [];
  const sent: (() => void)[] = [];
  const set = (kind: string) => (el: Element, state: object = {}) => void log.push([kind, el.id, state]);
  const visibility = new TargetVisibility(
    {
      store: { saveTargetState: (...args) => void log.push(["save", ...args]) },
      catalog: {
        get ownPaths() {
          return now.ownPaths;
        },
      } as never,
      tree,
      elements: { updateElement: set("update"), updateElementUncounted: set("uncounted") },
      showing: { noteDisplay: () => {}, noteHidden: (el, hidden) => void log.push(["hidden", el.id, hidden]) },
      timeline: {
        isRoot: (el: Element) => now.roots.has(el),
        canMove: () => now.canMove,
        moving: () => now.moving,
        playPresence: (elements: Element[], presence: string) => {
          log.push(["play", presence, ...names(elements)]);
          return Promise.resolve();
        },
      } as never,
      composer: {
        withLine: (work: () => void) => {
          log.push(["with line"]);
          work();
        },
        afterSent: (work: () => void) => void sent.push(work),
        sendAlone: (work: () => void) => work(),
      } as never,
      text: { change: (reason: string, targets: string[]) => void log.push(["text", reason, targets]) } as never,
      image: { clearAll: (targets: string[]) => void log.push(["image", targets]) } as never,
      streams: {
        saveEntryStyle: (...args) => void log.push(["entry style", ...args]),
        saveEntryAttributes: (...args) => void log.push(["entry attributes", ...args]),
        waits: () => now.waits,
      },
    },
    { context: () => (now.context ? ({ system: { simulating: now.simulating }, style: now.style } as never) : undefined) },
  );
  const taken = () => log.splice(0);
  const afterLine = () => sent.splice(0).forEach((work) => work());
  return { visibility, tree, root, add, now, taken, afterLine };
}

const display = (value: string | null) => ({ style: { display: value } });

describe("showing and hiding targets", () => {
  test("shows every element of the target, a layout by taking its display off and the rest as flex", () => {
    const { visibility, root, add, now, taken } = visibilityOf();
    const [layout, box] = [add(root, "hud"), add(root, "hud")];
    now.roots.add(layout);
    visibility.show("hud");
    expect(taken()).toEqual([
      ["hidden", layout.id, false],
      ["update", layout.id, display(null)],
      ["hidden", box.id, false],
      ["update", box.id, display("flex")],
    ]);
  });

  test("hides every element of the target", () => {
    const { visibility, root, add, taken } = visibilityOf();
    const box = add(root, "box");
    visibility.hide("box");
    visibility.hide("nothing");
    expect(taken()).toEqual([
      ["hidden", box.id, true],
      ["update", box.id, display("none")],
    ]);
  });

  test("takes several targets in the order they are given", () => {
    const { visibility, root, add, taken } = visibilityOf();
    const [a, b] = [add(root, "a"), add(root, "b")];
    visibility.hideAll(["b", "a"]);
    visibility.showAll(["a", "b"]);
    expect(taken().filter(([kind]) => kind === "hidden")).toEqual([
      ["hidden", b.id, true],
      ["hidden", a.id, true],
      ["hidden", a.id, false],
      ["hidden", b.id, false],
    ]);
  });
});

describe("clearing the choices", () => {
  test("empties and hides them, and counts the edit only for one the layout itself fills", () => {
    const { visibility, tree, root, add, now, taken } = visibilityOf();
    const slot = add(root, "choice");
    const own = add(root, "choice");
    const pictured = add(root, "choice");
    const written = add(root, "choice");
    const paths = ["/slot", "/text/slot", "/image/slot", "/written"];
    [slot, own, pictured, written].forEach((el, i) => tree.notePath(el, { path: paths[i] } as never, "main"));
    now.ownPaths = { text: new Set(["main/text/slot"]), image: new Set(["main/image/slot"]) };
    visibility.clearChoices("choose", ["choice"]);
    expect(taken()).toEqual([
      ["text", "choose", ["choice"]],
      ["image", ["choice"]],
      ["hidden", slot.id, true],
      ["uncounted", slot.id, display("none")],
      ["hidden", own.id, true],
      ["update", own.id, display("none")],
      ["hidden", pictured.id, true],
      ["update", pictured.id, display("none")],
      ["hidden", written.id, true],
      ["update", written.id, display("none")],
    ]);
  });
});

describe("the focused choice", () => {
  test("is marked, and the others lose the mark", () => {
    const { visibility, root, add, now, taken } = visibilityOf();
    const [one, two] = [add(root, "choice 0"), add(root, "choice 1")];
    const focused = (value: string | null) => ({ attributes: { "data-focused": value } });
    visibility.markFocused(["choice 0", "choice 1"], 1);
    expect(taken()).toEqual([
      ["update", one.id, focused(null)],
      ["update", two.id, focused("")],
    ]);
    visibility.markFocused(["choice 1"], null);
    expect(taken()).toEqual([["update", two.id, focused(null)]]);
    now.simulating = true;
    visibility.markFocused(["choice 1"], 0);
    expect(taken()).toEqual([]);
  });
});

describe("the mark that waits for the player", () => {
  const indicator = () => {
    const parts = visibilityOf();
    return { ...parts, mark: parts.add(parts.root, "continuemark") };
  };

  test("is saved for the target and for the entry that waits, and drawn on the elements that wait", () => {
    const { visibility, mark, now, taken } = indicator();
    visibility.setWaitingIndicator("continuemark", "hidden");
    const attributes = { "data-presence": "initial" };
    expect(taken()).toEqual([
      ["save", "style", "continuemark", { display: "none" }],
      ["save", "attributes", "continuemark", attributes],
      ["entry style", "continuemark", { display: "none" }, true],
      ["entry attributes", "continuemark", attributes, true],
      ["uncounted", mark.id, { ...display("none"), attributes }],
    ]);
    now.waits = false;
    visibility.setWaitingIndicator("continuemark", "hidden");
    expect(taken().filter(([kind]) => kind === "uncounted")).toEqual([]);
    visibility.setWaitingIndicator("continuemark", "hidden", true);
    const all = taken();
    expect(all[2]).toEqual(["entry style", "continuemark", { display: "none" }, false]);
    expect(all.at(-1)![0]).toBe("uncounted");
  });

  test("is only saved while the story is simulated", () => {
    const { visibility, now, taken } = indicator();
    now.simulating = true;
    visibility.setWaitingIndicator("continuemark", "settled");
    expect(taken().map(([kind]) => kind)).toEqual(["save", "save", "entry style", "entry attributes"]);
    now.context = false;
    visibility.setWaitingIndicator("continuemark", "settled");
    expect(taken().at(-1)![0]).toBe("uncounted");
  });

  test("moves in after the line when the screen moves, and out with the line when a style hides it over time", async () => {
    const { visibility, mark, now, taken, afterLine } = indicator();
    now.moving = true;
    visibility.setWaitingIndicator("continuemark", "show");
    taken();
    afterLine();
    expect(taken()).toEqual([["play", "show", mark.id]]);
    now.moving = false;
    now.canMove = true;
    now.style = { continuemark: { transition: "opacity 0.3s", "@hide": { opacity: "0" } } };
    visibility.setWaitingIndicator("continuemark", "initial", false, true);
    expect(taken().slice(-3)).toEqual([
      ["uncounted", mark.id, display(null)],
      ["with line"],
      ["play", "hide", mark.id],
    ]);
    await Promise.resolve();
    expect(taken()).toEqual([["uncounted", mark.id, { attributes: { "data-presence": "initial" } }]]);
    visibility.setWaitingIndicator("continuemark", "show", false, true);
    taken();
    afterLine();
    expect(taken()).toEqual([["play", "show", mark.id]]);
    visibility.setWaitingIndicator("continuemark", "initial");
    expect(taken().map(([kind]) => kind)).not.toContain("play");
  });

  test("is hidden again when it comes back after leaving the screen part way through its motion", async () => {
    const { visibility, root, mark, now, taken } = indicator();
    now.moving = true;
    now.style = { continuemark: { transition: "opacity 0.3s", "@hide": { opacity: "0" } } };
    visibility.setWaitingIndicator("continuemark", "settled");
    visibility.setWaitingIndicator("continuemark", "hidden");
    mark.remove();
    taken();
    await Promise.resolve();
    expect(taken()).toEqual([]);
    root.appendChild(mark);
    visibility.setWaitingIndicator("continuemark", "hidden");
    expect(taken().at(-1)).toEqual(["uncounted", mark.id, { ...display("none"), attributes: { "data-presence": "initial" } }]);
  });

  test("does not play for an element that left the screen before the line was sent", () => {
    const { visibility, mark, now, taken, afterLine } = indicator();
    now.moving = true;
    visibility.setWaitingIndicator("continuemark", "show");
    taken();
    mark.remove();
    afterLine();
    expect(taken()).toEqual([]);
  });
});
