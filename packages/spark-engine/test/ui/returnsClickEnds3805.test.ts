import { describe, expect, test } from "vitest";
import { TimedPage, type Motion } from "./harness/timedPage";
import { destroyed, wire } from "./harness/swapStage";

const LONG = "These words are long enough to go on typing for a while.";

const source = (lines: string, swap: string) => `override config.ui {
  layouts_initial = { "main" }
}

replace layout main {
  content #kind=action #clear { text }
}

layout menu {
  page ${swap} {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
}

scene start
${[...lines.split("\n"), "Next."].map((line) => `  ${line}`).join("\n")}
end
`;

const idOf = (page: TimedPage, name: string): string => {
  const found = (page.h.game.module.ui as any).findElements(name);
  expect(found.map(({ id }: any) => id)).toHaveLength(1);
  return found[0].id;
};

const running = ({ motions, now }: TimedPage): Motion[] => motions.filter(({ end, cut }) => Math.min(end, cut ?? Infinity) > now);

const naming = (messages: any[], id: string): string[] =>
  wire(messages)
    .filter((message: any) => message.params?.element === id || message.params?.effects?.some(({ element }: any) => element === id))
    .map(({ method, params }: any) => (params.settle ? "settle" : method));

const LAYOUTS = [
  ["a layout", "menu", "[[open menu]]", "[[close menu using WITH over 5s]]", "[[open menu USING]]", ""],
  ["a layout in a slot", "home", "[[open menu]]", "[[open menu to settings using WITH over 5s]]", "[[open menu to home USING]]", ""],
  ["a layout in a slot that waits", "home", "[[open menu]]", "[[open menu to settings using WITH over 5s]]", "[[open menu to home USING]]", "#swap=wait"],
] as const;

const returning = async (lines: readonly string[], swap: string, name: string) => {
  const page = await TimedPage.open(source(lines.join("\n"), swap));
  await page.runTo(LONG);
  const back = idOf(page, name);
  const [old] = destroyed(page.h.messages).filter((id) => id.includes(name));
  expect(old).toBeDefined();
  expect(old).not.toBe(back);
  return { page, back, old: old! };
};

const expectWhole = (page: TimedPage, name: string, back: string, old: string) => {
  expect(running(page)).toEqual([]);
  expect(idOf(page, name)).toBe(back);
  const gone = destroyed(page.h.messages);
  expect(gone).not.toContain(back);
  expect(gone.filter((id) => id === old)).toHaveLength(1);
  expect(new Set(gone).size).toBe(gone.length);
};

describe("a click after something came back while it was leaving (#3805, #4874)", () => {
  test.each(LAYOUTS)("%s that still comes in with a `using` is whole after one click, and so is the screen that both pulses play on", async (_, name, opens, leaves, returns, swap) => {
    const { page, back, old } = await returning([opens, leaves.replace("WITH", "screenfade"), `${returns.replace("USING", "using screenfade over 4s")} ${LONG}`], swap, name);
    await page.run(200);
    const screen = idOf(page, "screen");
    const pulses = page.motions.filter(({ elements }) => elements.includes(screen));
    expect(pulses.length).toBeGreaterThan(1);
    expect(pulses.every(({ ended }) => ended === undefined)).toBe(true);
    const from = page.h.messages.length;
    await page.click();
    expect(pulses.every(({ ended }) => ended?.includes(screen))).toBe(true);
    expect(naming(page.h.messages.slice(from), old)).toEqual([]);
    expectWhole(page, name, back, old);
    const clicked = page.h.messages.length;
    await page.run(6000);
    expect(naming(page.h.messages.slice(clicked), old)).toEqual([]);
    expect(naming(page.h.messages.slice(clicked), screen)).toEqual([]);
    expectWhole(page, name, back, old);
  });

  test.each(LAYOUTS)("%s whose old one had effects of its own: the click ends nothing a second time", async (_, name, opens, leaves, returns, swap) => {
    const { page, back, old } = await returning([opens, leaves.replace("WITH", "fade"), `${returns.replace(" USING", "")} ${LONG}`], swap, name);
    expect(page.motions.some(({ elements }) => elements.includes(old))).toBe(true);
    const from = page.h.messages.length;
    await page.click();
    expect(naming(page.h.messages.slice(from), old)).toEqual([]);
    expectWhole(page, name, back, old);
    await page.run(6000);
    expect(naming(page.h.messages.slice(from), old)).toEqual([]);
    expectWhole(page, name, back, old);
  });
});
