// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest";
import { paintPlace, paintStyles } from "../../src/app/utils/paintOrder";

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
});
