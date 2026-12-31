import { describe, expect, test } from "vitest";
import { paintsBox, stylesPaint } from "../../src/game/core/utils/paintStyles";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { ContentKind } from "../../src/game/modules/ui/compose/Presence";
import { StandingElements } from "../../src/game/modules/ui/compose/StandingElements";

const standingOf = (styles: Record<string, unknown> = {}) => {
  const root = new Element(null, "root", "div", "ui");
  const hall = new Element(root, "hall", "div", "hall");
  const guest = new Element(hall, "guest", "div", "guest");
  const inner = new Element(guest, "inner", "div", "portrait");
  const contents = new Map<Element, Set<ContentKind>>();
  const now = { unseen: new Set<Element>(), holds: new Set<Element>(), created: new Set<Element>(), fades: new Set<Element>(), waits: new Set<Element>() };
  const contentsOf = (el: Element) => {
    if (!contents.has(el)) contents.set(el, new Set());
    return contents.get(el)!;
  };
  const standing = new StandingElements({
    styles: () => styles,
    contentsOf,
    shown: (el) => !now.unseen.has(el),
    holdsContent: (el) => now.holds.has(el),
    created: (el) => now.created.has(el),
    fades: (el) => now.fades.has(el),
    waits: (el) => now.waits.has(el),
  });
  const fills = () => {
    contentsOf(guest).clear();
    standing.fill([guest]);
    return contentsOf(guest).has("image");
  };
  return { now, hall, guest, inner, contentsOf, fills };
};

describe("an element that no line has shown stands on the screen (I-5025)", () => {
  test("when its style paints it, or it or an element inside it holds something", () => {
    expect(standingOf().fills()).toBe(false);
    expect(standingOf({ guest: { background: "red" } }).fills()).toBe(true);
    const own = standingOf();
    own.now.holds.add(own.guest);
    expect(own.fills()).toBe(true);
    const words = standingOf();
    words.contentsOf(words.inner).add("text");
    expect(words.fills()).toBe(true);
  });

  test("unless what is inside it, it or an element around it is hidden", () => {
    const t = standingOf();
    t.now.holds.add(t.inner);
    expect(t.fills()).toBe(true);
    for (const el of [t.inner, t.guest, t.hall]) {
      t.now.unseen.add(el);
      expect(t.fills(), el.id).toBe(false);
      t.now.unseen.delete(el);
    }
  });

  test("unless the line itself has put it there, or it is already on its way", () => {
    const t = standingOf({ guest: { background: "red" } });
    t.now.created.add(t.guest);
    expect(t.fills()).toBe(false);
    t.now.created.clear();
    t.now.waits.add(t.guest);
    expect(t.fills()).toBe(false);
    t.now.waits.clear();
    t.now.fades.add(t.guest);
    expect(t.fills()).toBe(false);
  });

  test("while the element inside it or around it that a hide has taken off still fades", () => {
    const inside = standingOf();
    inside.now.unseen.add(inside.inner);
    inside.now.fades.add(inside.inner);
    expect(inside.fills()).toBe(true);
    const around = standingOf({ guest: { background: "red" } });
    around.now.unseen.add(around.hall);
    around.now.fades.add(around.hall);
    expect(around.fills()).toBe(true);
  });

  test("when the style of an element around it paints it, and not when its style paints only what is inside it", () => {
    expect(standingOf({ hall: { guest: { background: "red" } } }).fills()).toBe(true);
    expect(standingOf({ hall: { badge: { background: "red" } } }).fills()).toBe(false);
    expect(standingOf({ guest: { badge: { background: "red" } } }).fills()).toBe(false);
  });
});

test.each([
  ["a reference to an asset", { guest: { background_image: { $type: "image", $name: "sky" } } }, "guest", true],
  ["a reference in the style around it", { hall: { guest: { background_color: { $type: "color", $name: "red" } } } }, "guest", true],
  ["a reference that paints the element inside it", { guest: { badge: { background_color: { $type: "color", $name: "red" } } } }, "guest", false],
  ["a conditioned rule for an element with the name of a property", { hall: { "(@screen_size(sm))": { content: { opacity: 1 } } } }, "content", false],
  ["a conditioned rule that paints an element with the name of a property", { hall: { "(@screen_size(sm))": { content: { background: "red" } } } }, "content", true],
])("%s: the styles paint the element or not", (_, styles, name, paints) => {
  expect(stylesPaint(styles, [name], ["hall"])).toBe(paints);
  const named = Object.fromEntries(Object.entries(styles).map(([key, style]) => [key, { $type: "style", $name: key, ...style }]));
  expect(stylesPaint(named, [name], ["hall"])).toBe(paints);
});

test.each([
  [{ background: "red" }, true],
  [{ background_color: "rgb(0, 0, 0)" }, true],
  [{ "@before": { content: "'x'" } }, true],
  [{ border: "1px solid red" }, true],
  [{ border_width: 1 }, true],
  [{ border_width_top: "2px" }, true],
  [{ outline_style: "solid" }, true],
  [{ border_color: "red", border_style: "dashed", outline_color: "red", outline_width: "2px" }, false],
  [{ box_shadow: "0 0 4px red" }, true],
  [{ shadow: 2 }, true],
  [{ shadow_inset: "sm" }, true],
  [{ glow: "4px white" }, true],
  [{ ring: "2px red" }, true],
  [{ "bg-color": "red" }, true],
  [{ backgroundColor: "red" }, true],
  [{ background_fit: "contain", background_align: "center", corner: "4px" }, false],
  [{ glow: "none", shadow: 0 }, false],
  [{ background_color: { $type: "color", $name: "red" } }, true],
  [{ background_color: { $type: "color", $name: "transparent" } }, false],
  [{ content: { opacity: 1 }, "background:hover": { opacity: 1 } }, false],
  [{ background: "none", border: "0", outline: null }, false],
  [{ background_size: "cover", border_radius: "4px", outline_offset: "2px" }, false],
  [{ opacity: 1, "(@hide)": { opacity: 0 } }, false],
  [undefined, false],
])("the style %j paints a box: %s", (style, paints) => {
  expect(paintsBox(style)).toBe(paints);
});
