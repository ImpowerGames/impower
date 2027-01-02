// @vitest-environment node
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PictureFile } from "./harness/styleBendPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const STEP_MS = 1000 / 60;

const PAGE_URL = "http://player.test/";

const picture = (name: string, fill: string): PictureFile => ({
  name,
  data: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="${fill}"/></svg>`,
});

const PICTURES = [picture("iris", "#a03050"), picture("toby", "#3050a0")];

const STORY = `define character.iris {
  name = "IRIS"
}

define character.toby {
  name = "TOBY"
}

override config.ui {
  layouts_initial = { "stage" }
}

replace layout stage {
  cast {
    template.actor { portrait #clear { image } }
  }
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

override animation.bounce {
  keyframes = { { translate = "0px 0px" }, { translate = "30px 0px" } }
  timing {
    duration = 0.5
    easing = "linear"
    iterations = "infinite"
  }
}

override style.stage {
  (>> actor) {
    position = "absolute"
    top = 0
    left = 0
    width = "100px"
    height = "100px"
  }
  (>> portrait) {
    animation = "bounce"
    (@initial) { animation_state = "paused" }
  }
  (@variant(shout)) { (>> portrait) { animation_state = "paused", letter_spacing = "7px" } }
}

override style.textbox {
  (>> frame) {
    width = "300px"
    height = "100px"
    animation = "bounce"
  }
  (@variant(shout)) { (>> frame) { animation_state = "paused", letter_spacing = "6px" } }
}

scene start
  IRIS:
    [[iris]]
    <speed=0>Follow me.
  TOBY:
    [[toby]]
    <speed=0>Where to?
  TOBY [shout]:
    [[toby]]
    <speed=0>Over the wall!
  TOBY:
    [[toby]]
    <speed=0>Never mind.
end
`;

interface Probe {
  boot(source: string, css: string, pictures: PictureFile[]): Promise<void>;
  rest(): Promise<void>;
  click(): void;
}

interface Seen {
  style: string;
  state: string;
  spacing: string;
  moved: boolean;
}

let browser: Browser;
let playerScript: string;
let classScript: string;
let css: string;

beforeAll(async () => {
  const shared = { bundle: true, write: false, format: "iife", logLevel: "silent" } as const;
  const [player, classes] = await Promise.all([
    build({
      ...shared,
      entryPoints: [resolve(__dirname, "harness/styleBendPage.ts")],
      define: VM_IN_PAGE,
      loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    }),
    build({
      ...shared,
      stdin: {
        contents: `import AnimationHold from "./AnimationHold"; import PresencePlayer from "./PresencePlayer"; Object.assign(window, { AnimationHold, PresencePlayer });`,
        resolveDir: resolve(__dirname, "../../../spark-dom/src/classes"),
        loader: "ts",
      },
    }),
  ]);
  playerScript = player.outputFiles[0]!.text;
  classScript = classes.outputFiles[0]!.text;
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const onPage = async <T,>(html: string, script: string, run: (page: Page) => Promise<T>): Promise<T> => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(PAGE_URL, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><body style="margin:0">${html}</body>` }));
    await page.goto(PAGE_URL);
    await page.addScriptTag({ content: script });
    const result = await run(page);
    expect(errors).toEqual([]);
    return result;
  } finally {
    await context.close();
  }
};

describe("in Chromium, a line's style stops an animation the player has held (I-5022)", () => {
  test("on a portrait a line showed as on a frame no line showed, and lets it go on again", async () => {
    const lines = await onPage("", playerScript, async (page) => {
      await page.waitForFunction(() => "styleBendProbe" in window);
      return page.evaluate(
        async ([source, css, pictures]) => {
          const probe = (window as unknown as { styleBendProbe: Probe }).styleBendProbe;
          const frames = async (count: number) => {
            for (let i = 0; i < count; i += 1) {
              await new Promise((done) => requestAnimationFrame(done));
            }
          };
          const see = async (selector: string): Promise<Seen> => {
            const el = Array.from(document.querySelectorAll<HTMLElement>(`#game-ui ${selector}`)).filter((each) => !each.closest("[data-leaving]")).at(-1)!;
            const bounce = el.getAnimations().find((animation) => (animation as CSSAnimation).animationName?.includes("bounce"))!;
            const from = Number(bounce.currentTime);
            await frames(4);
            const { animationPlayState, letterSpacing } = getComputedStyle(el);
            return { style: animationPlayState, state: bounce.playState, spacing: letterSpacing, moved: Number(bounce.currentTime) !== from };
          };
          await probe.boot(source, css, pictures);
          await probe.rest();
          const lines: { portrait: Seen; frame: Seen }[] = [];
          for (let line = 2; line <= 4; line += 1) {
            probe.click();
            await probe.rest();
            lines.push({ portrait: await see(".portrait"), frame: await see(".frame") });
          }
          return lines;
        },
        [STORY, css, PICTURES] as const,
      );
    });
    const running = { style: "running", state: "running", spacing: "normal", moved: true };
    const paused = { style: "paused", state: "paused", moved: false };
    expect(lines).toEqual([
      { portrait: running, frame: running },
      { portrait: { ...paused, spacing: "7px" }, frame: { ...paused, spacing: "6px" } },
      { portrait: running, frame: running },
    ]);
  }, 60_000);
});

const SHEET = `<style>
@keyframes slide { from { translate: 0px } to { translate: 180px } }
#card { animation: slide 300ms linear both }
#card.endless { animation-iteration-count: infinite }
#card[data-presence="initial"], #card.stop { animation-play-state: paused }
</style><div id="card" data-presence="initial"></div>`;

const onCard = <T,>(run: (page: Page) => Promise<T>): Promise<T> =>
  onPage(SHEET, classScript, async (page) => {
    await page.evaluate(() => {
      const card = document.getElementById("card")!;
      const hold = new (window as any).AnimationHold();
      const player = new (window as any).PresencePlayer(hold);
      const slide = () => card.getAnimations()[0]!;
      const now = () => Number(document.timeline.currentTime);
      const frames = async (count: number) => {
        for (let i = 0; i < count; i += 1) {
          await new Promise((done) => requestAnimationFrame(done));
        }
      };
      const line = (write: () => void) => {
        hold.gate();
        write();
        hold.pose(document.body);
      };
      const arrive = () => {
        let played!: Promise<void>;
        line(() => (played = player.play(card, "show")));
        return played;
      };
      const time = () => Number(slide().currentTime);
      Object.assign(window, { rig: { card, hold, player, slide, now, frames, line, arrive, time } });
    });
    return run(page);
  });

describe("in Chromium, an animation an arrival plays through the hold (I-5022)", () => {
  test("stands until its line starts, then stops and goes on with later lines", async () => {
    const seen = await onCard((page) =>
      page.evaluate(async () => {
        const { card, hold, slide, now, frames, line, arrive, time } = (window as any).rig;
        card.classList.add("endless");
        await frames(2);
        void arrive();
        await frames(1);
        const held = time();
        await frames(4);
        const stood = time();
        hold.open(now(), true);
        await frames(4);
        const ran = time();
        line(() => card.classList.add("stop"));
        hold.open(now(), true);
        await frames(2);
        const stopped = time();
        const state = slide().playState;
        await frames(4);
        const later = time();
        line(() => card.classList.remove("stop"));
        const waits = time();
        await frames(4);
        const waited = time();
        hold.open(now(), true);
        await frames(4);
        return { held, stood, ran, stopped, state, later, waits, waited, moved: time(), rate: slide().playbackRate };
      }),
    );
    expect(seen.stood).toBe(seen.held);
    expect(seen.ran).toBeGreaterThan(seen.stood + STEP_MS);
    expect(seen.state).toBe("paused");
    expect(seen.later).toBe(seen.stopped);
    expect(seen.waited).toBe(seen.waits);
    expect(seen.moved).toBeGreaterThan(seen.waited + STEP_MS);
    expect(seen.rate).toBe(1);
  }, 60_000);

  test("still follows its style after a pause of the game", async () => {
    const seen = await onCard((page) =>
      page.evaluate(async () => {
        const { card, hold, slide, now, frames, arrive, time } = (window as any).rig;
        card.classList.add("endless");
        await frames(2);
        void arrive();
        hold.open(now(), true);
        await frames(3);
        hold.pause(now());
        const paused = time();
        await frames(5);
        const stood = time();
        hold.resume(now());
        await frames(4);
        const ran = time();
        card.classList.add("stop");
        await frames(2);
        const stopped = time();
        await frames(4);
        return { paused, stood, ran, stopped, state: slide().playState, later: time() };
      }),
    );
    expect(seen.stood).toBe(seen.paused);
    expect(seen.ran).toBeGreaterThan(seen.stood + STEP_MS);
    expect(seen.state).toBe("paused");
    expect(seen.later).toBe(seen.stopped);
  }, 60_000);

  test.each([
    ["before its line starts", false],
    ["while the game is paused", true],
  ])("can be ended at once %s", async (_, paused) => {
    const seen = await onCard((page) =>
      page.evaluate(async (paused) => {
        const { card, hold, player, slide, now, frames, arrive } = (window as any).rig;
        await frames(2);
        let ended = false;
        void arrive().then(() => (ended = true));
        if (paused) {
          hold.open(now(), true);
          await frames(3);
          hold.pause(now());
        }
        await frames(2);
        const before = ended;
        player.settle(card);
        await frames(1);
        const state = slide().playState;
        const shown = getComputedStyle(card).translate;
        hold.open(now(), true);
        hold.resume(now());
        await frames(3);
        return { before, ended, state, shown, after: [slide().playState, getComputedStyle(card).translate], mark: card.getAttribute("data-presence") };
      }, paused),
    );
    expect(seen).toEqual({ before: false, ended: true, state: "finished", shown: "180px", after: ["finished", "180px"], mark: null });
  }, 60_000);
});
