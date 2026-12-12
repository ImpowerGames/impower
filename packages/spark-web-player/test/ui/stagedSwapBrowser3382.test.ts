// @vitest-environment node
import type { Page } from "playwright";
import { afterEach, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

const PHONE = (bubble: string) => `define MIA as character with
  name = "MIA"
end

define SAM as character with
  name = "SAM"
end

layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send #add=after { text }
    }
  }
}

stream phone {
  advance = auto
  pause = 0.2s
  clear = run
}

style bubble {
  padding = 4px
  transition-property = opacity
  transition-duration = 0.2s
  @hide { opacity = 0; transition-duration = 0.6s }
${bubble}
}

scene start
  [[open phone]]
  MIA [receive]: one
  MIA [receive]: two
  SAM [send]: reply >
  MIA [receive]: three >
end
`;

interface Staged {
  leaving: (string | null)[];
  lastIsLast: boolean;
  added: string[];
  addedShown: string[];
  addedPseudoPaused: boolean;
}

interface Sample {
  entries: { text: string; visibility: string }[];
}

const { open } = streamStackBrowser();

let page: Page | undefined;

afterEach(async () => {
  await page?.context().close();
  page = undefined;
});

const shownAfter = async (page: Page) => {
  const settled = await call<Sample>(page, "until", "three");
  return settled.entries.filter((entry) => entry.visibility === "visible").map((entry) => entry.text);
};

describe("in Chromium, a send in a `clear = run` stream (I-3382)", () => {
  test("writes the next page into the stream hidden while the leaving bubbles fade, then shows it", async () => {
    page = await open(PHONE(""));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.added).toEqual(["reply", "three"]);
    expect(staged.addedShown).toEqual([]);
    expect(staged.addedPseudoPaused).toBe(true);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("does not write the next page early when an `@last` style would move off the last leaving bubble", async () => {
    page = await open(PHONE("  @last { padding-bottom = 20px }"));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("does not write the next page early when an `@last` style reaches into the last leaving bubble", async () => {
    page = await open(PHONE("  @last { > text { color = rgb(255, 0, 0) } }"));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("does not write the next page early when a style for the last bubble while it leaves would stop matching", async () => {
    page = await open(
      PHONE("").replace(
        "  @hide { opacity = 0; transition-duration = 0.6s }",
        "  @hide {\n    opacity = 0\n    transition-duration = 0.6s\n    @last { color = rgb(255, 0, 0) }\n  }",
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("does not write the next page early when a style for the last bubble before it leaves would stop matching", async () => {
    page = await open(PHONE("  @not(@hide) { @last { color = rgb(255, 0, 0) } }"));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);
});
