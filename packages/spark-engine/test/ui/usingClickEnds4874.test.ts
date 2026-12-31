import { describe, expect, test } from "vitest";
import { TimedPage } from "./harness/timedPage";

const source = (lines: string, swap = "") => `override config.ui {
  layouts_initial = { "main" }
}

replace layout main {
  content #kind=action #clear { text }
  screen { animation }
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
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LONG = "These words are long enough to go on typing for a while.";

const pulsed = ({ motions }: TimedPage) => motions.filter(({ names }) => names.includes("blackpulse"));

const screenOf = (page: TimedPage): string => {
  const [screen] = (page.h.game.module.ui as any).findElements("screen");
  expect(screen).toBeDefined();
  return screen!.id;
};

describe("a click while a line types ends what `using` plays on an element that stays (#4874)", () => {
  test.each([
    ["an open", "[[open menu using screenfade over 2s]]", ""],
    ["a close", "[[open menu]]\n[[close menu using screenfade over 2s]]", ""],
    ["an open inside another layout", "[[open menu]]\n[[open menu to settings using screenfade over 2s]]", ""],
    ["an open inside a layout whose pages take turns", "[[open menu]]\n[[open menu to settings using screenfade over 2s]]", "#swap=wait"],
  ])("%s", async (_, lines, swap) => {
    const page = await TimedPage.open(source(`${lines} ${LONG}`, swap));
    await page.runTo(LONG);
    for (let waited = 0; pulsed(page).length === 0 && waited < 1000; waited += 10) {
      await page.run(10);
    }
    await page.run(200);
    const [pulse] = pulsed(page);
    expect(pulse!.cut).toBeUndefined();
    await page.click();
    expect(pulse!.ended).toContain(screenOf(page));
    expect(pulsed(page)).toHaveLength(1);
  });

  test.each([
    ["an open", "[[open menu using screenfade over 5s]]"],
    ["a close", "[[open menu]]\n[[close menu using screenfade over 5s]]"],
  ])("%s on a line that moves on by itself goes on pulsing, and a click on the next line ends it", async (_, lines) => {
    const page = await TimedPage.open(source(`${lines}\n${LONG}`));
    await page.runTo(LONG);
    await page.run(200);
    const [pulse] = pulsed(page);
    expect(pulse!.ended).toBeUndefined();
    await page.click();
    expect(pulse!.ended).toContain(screenOf(page));
  });
});
