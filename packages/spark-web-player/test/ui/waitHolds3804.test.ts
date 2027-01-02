import { afterEach, describe, expect, test } from "vitest";
import { WordStarts } from "../../src/app/managers/WordStarts";

const div = (parent: HTMLElement = document.body) => parent.appendChild(document.createElement("div"));

const page = () => {
  const [phone, menu, text] = [div(), div(), div()];
  const spans = { phone: div(phone), menu: div(menu) };
  const elements: Record<string, HTMLElement> = { phone, menu, text };
  const left: [HTMLElement, number][] = [[spans.phone, 600], [spans.menu, 200]];
  const revealed: string[] = [];
  const starts = new WordStarts({
    element: (id) => elements[id],
    now: () => 1000,
    preciseNow: (now) => now,
    outputLatency: () => 0,
    paused: () => false,
    lag: () => 0,
    displayTime: (time) => time,
    clockTime: (shown) => shown,
    waits: () => false,
    restartsAt: () => undefined,
    bendsFrom: () => undefined,
    layersIn: (root) => left.filter(([span]) => root.contains(span)).map(([span, ms]) => ({ span, changeLeft: () => ms, holdsChange: () => false }) as never),
    reveal: (element) => revealed.push(Object.keys(elements).find((id) => elements[id] === element)!),
    held: () => undefined,
    line: () => ({ behind: 0, told: false }),
    keepsSize: () => true,
    answer: () => {},
  });
  return { starts, revealed };
};

describe("what the page answers for a `wait` (#3804)", () => {
  afterEach(() => document.body.replaceChildren());

  test.each([
    [["phone"], 1600],
    [["menu"], 1200],
    [["menu", "phone"], 1600],
    [["gone"], 1016.667],
  ])("a question with no text of its own is answered with the end of the last motion in %j", async (until, end) => {
    const { starts, revealed } = page();
    const answered = starts.ask({ texts: [{ elements: [], waits: "motion", until }] });
    starts.opened(1000 + 1000 / 60, 1000);
    const { motion, own } = await answered;
    expect(motion).toBeCloseTo(end, 0);
    expect(own).toEqual({});
    expect(revealed).toEqual([]);
  });

  test("a text the line starts itself is told its time and left hidden", async () => {
    const { starts, revealed } = page();
    const answered = starts.ask({
      texts: [
        { elements: ["text"], waits: "resize", until: ["text"], told: true },
        { elements: ["menu"], waits: "resize", until: ["menu"] },
      ],
      line: 1000,
    });
    starts.opened();
    expect(Object.keys((await answered).own!)).toEqual(["text", "menu"]);
    expect(revealed).toEqual(["menu"]);
  });
});
