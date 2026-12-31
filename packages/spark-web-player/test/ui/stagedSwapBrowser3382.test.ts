// @vitest-environment node
import type { Page } from "playwright";
import { afterEach, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

const SCENE = `  MIA [receive]: three >`;

const PULSE = `override animation.pulse {
  keyframes {
    (from) { scale = 0.95 }
    (to) { scale = 1.05 }
  }
  timing {
    duration = 5
  }
}
`;

const PHONE = (bubble: string, before = "", scene = SCENE) => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s #replace=run #swap=wait {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
  }
}

${before}
define style.phone {
  (>> bubble) {
    padding = "4px"
    transition_property = "opacity"
    transition_duration = "0.2s"
    (@hide) { opacity = 0, transition_duration = "0.6s" }
  ${bubble}
  }
}

scene start
  [[open phone]]
  MIA [receive]: one
  MIA [receive]: two
  SAM [send]: reply >
${scene}
end
`;

interface Staged {
  leaving: (string | null)[];
  lastIsLast: boolean;
  added: string[];
  addedShown: string[];
  addedPseudoPaused: boolean;
  addedVisible: string[];
  addedTransitions: string[];
  backgroundBefore: string;
  backgroundDuring: string;
}

interface Revealed {
  reveal?: { presence: string | null; transitions: string[] };
  presence: string | null;
  background: string;
  marginTop: string;
  transitions: string[];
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

describe("in Chromium, a send in a `#replace=run #swap=wait` stream (I-3382)", () => {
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
    page = await open(PHONE('  (@last) { padding_bottom = "20px" }'));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("does not write the next page early when an `@last` style reaches into the last leaving bubble", async () => {
    page = await open(PHONE('  (@last) { (> text) { color = "rgb(255, 0, 0)" } }'));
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
        '  (@hide) { opacity = 0, transition_duration = "0.6s" }',
        '  (@hide) {\n    opacity = 0\n    transition_duration = "0.6s"\n    (@last) { color = "rgb(255, 0, 0)" }\n  }',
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
    page = await open(PHONE('  (@not(@hide)) { (@last) { color = "rgb(255, 0, 0)" } }'));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.lastIsLast).toBe(true);
    expect(staged.added).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("hides every part of a written bubble, including a child whose own style makes it visible", async () => {
    page = await open(PHONE('  padding = "20px"\n  (> text) { visibility = "visible" }'));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.added).toEqual(["reply", "three"]);
    expect(staged.addedVisible).toEqual([]);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);

  test("starts no transition on a written bubble that has no @initial while the leaving bubbles fade", async () => {
    page = await open(
      PHONE(
        '  max_height = "200px"\n  transition_property = "opacity, max-height"\n  transition_duration = "0.2s, 0.8s"\n  (@initial) { opacity = 0 }',
        "",
        "  MIA [receive]: three\n  MIA [receive]: four >",
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.added).toContain("four");
    expect(staged.addedTransitions).toEqual([]);
    expect(staged.addedShown).toEqual([]);
  }, 180_000);

  test("gives a written bubble the @initial offset it gains once the leaving bubbles are gone, so it moves in", async () => {
    page = await open(
      PHONE(
        '  transition_property = "opacity, translate"\n  transition_duration = "0.2s, 0.5s"\n  (@initial) { opacity = 0 }\n  (@first) { (@initial) { translate = "0 40px" } }',
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.added).toEqual(["reply", "three"]);
    const revealed = await call<Revealed>(page, "afterReveal", "reply", 0);
    expect(revealed.reveal?.presence).toBe("show");
    expect(revealed.reveal?.transitions).toContain("translate");
  }, 180_000);

  test("does not hold a written bubble's arrival on a base animation it starts once the leaving bubbles are gone", async () => {
    page = await open(
      PHONE(
        '  (@first) { animation = "shimmer" }\n  (@initial) { opacity = 0 }',
        "define animation.shimmer {\n  keyframes {\n    (from) { opacity = 0.5 }\n    (to) { opacity = 1 }\n  }\n  timing {\n    duration = 5\n  }\n}\n",
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.added).toEqual(["reply", "three"]);
    const revealed = await call<Revealed>(page, "afterReveal", "reply", 400);
    expect(revealed.presence).toBeNull();
  }, 180_000);

  test("does not transition styles a written bubble gains only once the leaving bubbles are gone", async () => {
    page = await open(
      PHONE(
        '  transition_property = "opacity, background-color, margin-top"\n  transition_duration = "0.2s, 1.5s, 1.5s"\n  (@first) { background_color = "rgb(255, 0, 0)" }\n  (+ bubble) { margin_top = "20px" }\n  (@initial) { opacity = 0 }',
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.added).toEqual(["reply", "three"]);
    const revealed = await call<Revealed>(page, "afterReveal", "reply", 400);
    expect(revealed.presence).toBeNull();
    expect(revealed.background).toBe("rgb(255, 0, 0)");
    expect(revealed.marginTop).toBe("0px");
    expect(revealed.transitions).toEqual([]);
  }, 180_000);

  test("does not hold a written bubble's arrival on a base animation that only resumes once the leaving bubbles are gone", async () => {
    page = await open(PHONE('  animation = "pulse"\n  (+ bubble) { animation_play_state = "paused" }\n  (@initial) { opacity = 0 }', PULSE));
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.added).toEqual(["reply", "three"]);
    const revealed = await call<Revealed>(page, "afterReveal", "reply", 400);
    expect(revealed.presence).toBeNull();
  }, 180_000);

  test("holds a written bubble's arrival on a base animation that pauses once the leaving bubbles are gone and runs at @show", async () => {
    page = await open(
      PHONE(
        '  animation = "pulse"\n  (@first) { animation_play_state = "paused" }\n  (@show) { animation_play_state = "running" }\n  (@initial) { opacity = 0 }',
        PULSE,
      ),
    );
    await call(page, "until", "reply");
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.added).toEqual(["reply", "three"]);
    const revealed = await call<Revealed>(page, "afterReveal", "reply", 400);
    expect(revealed.presence).toBe("show");
  }, 180_000);

  test("does not write the next page early when a style matching on written text would change the stream while it leaves", async () => {
    page = await open(PHONE(""));
    await call(page, "until", "reply");
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = ".stream:has(.outgoing .text:not(:empty)) { background-color: rgb(255, 0, 0) }";
      document.head.appendChild(style);
    });
    const staged = await call<Staged>(page, "clickStaged");
    expect(staged.leaving.every((presence) => presence === "hide")).toBe(true);
    expect(staged.added).toEqual([]);
    expect(staged.backgroundDuring).toBe(staged.backgroundBefore);
    expect(await shownAfter(page)).toEqual(["reply", "three"]);
  }, 180_000);
});
