// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { PresenceElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { LeavingElements } from "../../src/app/managers/LeavingElements";
import { covers, hides, paintPlace, paintStyles } from "../../src/app/utils/paintOrder";

const box = (style: Partial<CSSStyleDeclaration>, ...children: HTMLElement[]): HTMLElement => {
  const el = document.createElement("div");
  Object.assign(el.style, { position: "static", ...style });
  el.append(...children);
  return el;
};

const layout = (zIndex: string, position = "absolute"): HTMLElement => box({}, box({}), box({ position, zIndex }));

afterEach(() => document.body.replaceChildren());

describe("an element that paints nothing itself has the place of what it holds (I-4958)", () => {
  test("something empty beside placed content does not change the content's `z_index`", () => {
    const holder = layout("3");
    document.body.append(holder);
    expect(paintPlace(holder)).toMatchObject({ positioned: true, z: 3 });
  });

  test("what arrives before the layout that leaves is drawn over the box between them", () => {
    const back = box({ position: "absolute", zIndex: "2", backgroundColor: "rgb(0, 0, 200)" });
    const arriving = layout("3", "relative");
    const leaving = layout("3");
    const frame = box({ position: "absolute" }, back, arriving, leaving);
    document.body.append(frame);
    const styles = paintStyles(frame, [
      { el: back, place: paintPlace(back) },
      { el: arriving, place: paintPlace(arriving) },
      { el: leaving, place: paintPlace(leaving), pinned: true, under: (el) => el === arriving },
    ]);
    expect(styles.has(back)).toBe(false);
    expect(Number(styles.get(arriving)?.["z-index"] ?? 3)).toBeGreaterThan(2);
  });

  test("a background or words of its own keep an element below what is placed", () => {
    const painted = layout("3");
    painted.style.backgroundColor = "rgb(90, 90, 90)";
    const worded = layout("3");
    worded.append("words");
    document.body.append(painted, worded);
    expect(paintPlace(painted)).toMatchObject({ positioned: false, z: 0 });
    expect(paintPlace(worded)).toMatchObject({ positioned: false, z: 0 });
  });

  test("something behind the page beside placed content keeps an element's own place", () => {
    const mixed = box({}, box({ position: "absolute", zIndex: "-1" }), box({ position: "absolute" }));
    document.body.append(mixed);
    expect(paintPlace(mixed)).toMatchObject({ positioned: false, z: 0 });
  });
});

describe("what is drawn around an element (I-4958)", () => {
  const AREA = { left: 0, top: 0, right: 300, bottom: 200 } as DOMRect;

  const filled = (style: Partial<CSSStyleDeclaration> = {}): HTMLElement => {
    const el = box({ position: "absolute", backgroundColor: "rgb(0, 0, 200)", ...style });
    el.getBoundingClientRect = () => AREA;
    return el;
  };

  const both = (el: HTMLElement) => {
    document.body.append(el);
    return { covers: covers(el, AREA), hides: hides(el, AREA) };
  };

  test("a filled box covers and hides it, also from a wrapper with no size", () => {
    expect(both(filled())).toEqual({ covers: true, hides: true });
    expect(both(box({}, filled()))).toEqual({ covers: true, hides: true });
  });

  test("a box that may show it, or that it is drawn over, covers it and does not hide it", () => {
    for (const style of [
      { backgroundColor: "rgba(0, 0, 200, 0.5)" },
      { opacity: "0.5" },
      { backgroundColor: "transparent", backgroundImage: "url(box.png)" },
      { position: "static" },
    ]) {
      expect(both(filled(style)), JSON.stringify(style)).toEqual({ covers: true, hides: false });
    }
  });

  test("a border, a shadow, a backdrop behind it and something that is leaving do neither", () => {
    const leaving = filled();
    leaving.setAttribute("data-leaving", "");
    for (const el of [
      filled({ backgroundColor: "transparent", border: "2px solid rgb(255, 215, 0)", boxShadow: "inset 0 0 20px black" }),
      box({}, filled({ zIndex: "-1" }), box({ position: "absolute", zIndex: "1" })),
      box({}, leaving),
    ]) {
      expect(both(el), el.outerHTML).toEqual({ covers: false, hides: false });
    }
  });

  test("a layout whose background is hidden gets back every colour it was given when it returns", () => {
    const back = filled();
    const thread = box({ backgroundColor: "rgb(90, 90, 90)", borderTopColor: "rgb(255, 0, 0)" }, box({ position: "absolute" }));
    thread.getBoundingClientRect = () => AREA;
    for (const el of [back, thread]) {
      el.getClientRects = () => [AREA] as unknown as DOMRectList;
    }
    const overlay = box({ position: "absolute" }, back, thread);
    document.body.append(overlay);
    const leaving = new LeavingElements({
      overlay: () => overlay,
      element: () => thread,
      motion: { leave: () => {}, scaleAround: () => undefined },
    });
    leaving.take([PresenceElementsMessage.type.request({ effects: [{ element: "thread", presence: "hide", lifts: true }] })]);
    leaving.pin();
    expect([thread.style.backgroundColor, thread.style.borderTopColor]).toEqual(["transparent", "transparent"]);
    leaving.restore(thread);
    expect([thread.style.backgroundColor, thread.style.borderTopColor]).toEqual(["rgb(90, 90, 90)", "rgb(255, 0, 0)"]);
  });
});
