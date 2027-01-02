// @vitest-environment node
import { describe, expect, test } from "vitest";
import { boot, LONG, onPage, openWordsPage, SHORT, SOURCE } from "./harness/wordsWaitBrowser";
import type { Click, Tried } from "./harness/wordsWaitPage";

openWordsPage();

const NEXT = "The last line.";

const THREAD = `override config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  letter_pause = 0
}

layout phone {
  stream.thread {
    template.bubble.said #kind=dialogue #clear { text }
  }
}

define style.phone {
  (>> bubble) {
    opacity = 1
    transition = "opacity 0.3s linear 0.2s"
    (@initial) { opacity = 0 }
  }
}

scene start
  SAM: Hello there.
  SAM: ${SHORT}
  SAM: ${NEXT}
end
`;

const AUTO = `override config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  letter_pause = 0
}

layout phone {
  stream.thread #advance=auto #pause=0.2s {
    template.bubble.said #kind=dialogue { text }
  }
}

scene start
  Before.
  SAM: One.
  SAM: Two.
  SAM: Three.
end
`;

const TWICE = `override config.ui {
  layouts_initial = { }
}

override typewriter.dialogue {
  letter_pause = 0
  start_after = "resize"
}

layout phone {
  handset { slot { talk } }
}

layout tablet {
  sheet { slot { talk } }
}

layout talk {
  box { content.said #kind=dialogue #clear { text } }
}

define style.phone {
  (>> handset) {
    position = "absolute"
    left = "0"
    width = "300px"
    transition = "layout 0.1s linear"
  }
}

define style.tablet {
  (>> sheet) {
    position = "absolute"
    left = "300px"
    width = "100px"
    transition = "layout 0.3s linear"
  }
}

scene start
  [[open phone to talk]] [[open tablet to talk]] SAM: Hello there.
  SAM: ${LONG}
  SAM: ${NEXT}
end
`;

const line = (typewriter: string, text = LONG) => SOURCE({ typewriter, line: `MIA: [[mia]] ${text}` });

const APPEARS = SOURCE({
  typewriter: "letter_pause = 0",
  box: 'opacity = 1\n  (@speaker(mia)) { animation = "appear" }',
  extra: `define animation.appear {
  keyframes = { { opacity = 0 }, { opacity = 1 } }
  timing {
    delay = 0.2
    duration = 0.3
    easing = "linear"
    fill = "both"
  }
}`,
  line: `MIA: [[mia]] ${SHORT}`,
});

const PULSES = `override animation.pulse {
  keyframes = { { opacity = 0 }, { opacity = 1 } }
  timing {
    duration = 5
    easing = "linear"
    iterations = "infinite"
  }
}`;

const TYPED = line("letter_pause = 0.02", SHORT);

const CLICKS: Omit<Click, "line">[] = [
  { when: "begun" },
  { when: "asked" },
  { when: "asked", later: 1 },
  { when: "asked", later: 2 },
  { when: "painted" },
  { when: "painted", later: 1 },
  { when: "painted", later: 2 },
  { when: "painted", later: 3 },
];

const TYPED_CLICKS: Omit<Click, "line">[] = [{ when: "begun" }, { when: "asked" }, { when: "painted" }, { when: "over" }];

const tryClick = (source: string, frames: number, { busy = 0, selector = ".box .content", next }: { busy?: number; selector?: string; next?: Click } = {}): Promise<Tried> =>
  onPage(async (page) => {
    await boot(page, source);
    return page.evaluate(([selector, frames, busy, next]) => (window as any).wordsProbe.tryClick(selector, frames, busy, next), [selector, frames, busy, next] as const);
  });

const tell = ({ seen }: Tried) => seen.map(({ at, text, whole, asked, finished }, i) => `${i}: ${Math.round(at)} ${whole ? "whole" : "not whole"}${asked ? " asked" : ""}${finished ? " finished" : ""} ${text.slice(0, 20)}`).join("\n");

const paintedAt = ({ seen }: Tried, text: string) => seen.findIndex((frame) => frame.whole && frame.text.includes(text));

describe("in Chromium, a line is over only once its words have been painted (I-4961)", () => {
  test.each([
    ["words that show at once when their box has settled", line('letter_pause = 0 start_after = "resize"'), LONG, 0, ".box .content"],
    ["words that fade in when their box has settled", line('letter_pause = 0 fade_duration = 0.3 start_after = "resize"'), LONG, 0, ".box .content"],
    ["words that fade in with the line", line('letter_pause = 0 fade_duration = 0.3 start_after = "nothing"'), LONG, 0, ".box .content"],
    ["words that fade in when their box has settled, on a busy page", line('letter_pause = 0 fade_duration = 0.3 start_after = "resize"'), LONG, 60, ".box .content"],
    ["words that type", TYPED, SHORT, 0, ".box .content"],
    ["words in an entry that fades in later", THREAD, SHORT, 0, ".bubble"],
    ["words in two boxes", TWICE, LONG, 0, ".said"],
    ["words in a box an animation of its style fades in later", APPEARS, SHORT, 0, ".box .content"],
  ])("a click before %s are painted shows them, and one after moves on", async (_, source, text, busy, selector) => {
    const sides = new Set<string>();
    for (const click of source === TYPED ? TYPED_CLICKS : CLICKS) {
      const tried = await tryClick(source, 40, { busy, selector, next: { line: text, ...click } });
      const at = tried.clicked;
      const told = `click after frame ${at}, ${click.later ?? 0} after ${click.when}\n${tell(tried)}`;
      expect(at, told).toBeGreaterThan(0);
      const ink = paintedAt(tried, text);
      expect(ink, told).toBeGreaterThan(0);
      const begun = tried.seen.findIndex((frame) => frame.asked || frame.text.includes(text));
      expect(tried.seen.slice(begun, Math.min(ink, at) + 1).some(({ finished }) => finished), told).toBe(false);
      const last = tried.seen.at(-1)!;
      if (ink > at) {
        sides.add("before");
        expect(last.text, told).toContain(text);
        expect(last.whole, told).toBe(true);
        expect(paintedAt(tried, NEXT), told).toBe(-1);
      } else if (ink < at && (source !== TYPED || tried.seen[at]!.finished)) {
        sides.add("after");
        expect(last.text, told).toContain(NEXT);
      }
    }
    expect([...sides].sort()).toEqual(["after", "before"]);
  }, 180_000);

  test("each line of a stream that goes on by itself is over without the words of the lines after it", async () => {
    const tried = await tryClick(AUTO, 90, { selector: ".bubble" });
    const painted = ["One.", "Two.", "Three."].map((text) => tried.seen.findIndex((frame) => frame.painted.includes(text)));
    expect(painted[0], tell(tried)).toBeGreaterThan(0);
    expect(painted[1], tell(tried)).toBeGreaterThan(painted[0]!);
    expect(painted[2], tell(tried)).toBeGreaterThan(painted[1]!);
  }, 120_000);

  test("of two clicks with no frame between them, the first shows the line and the second moves on", async () => {
    const source = line('letter_pause = 0 start_after = "resize"');
    const tried = await tryClick(source, 60, { next: { line: LONG, when: "begun", times: 2 } });
    expect(paintedAt(tried, NEXT), tell(tried)).toBeGreaterThan(0);
  }, 120_000);

  test.each([
    ["show at once in a box with no opacity", "letter_pause = 0", "opacity = 0", ""],
    ["fade in in a box with no opacity", "letter_pause = 0 fade_duration = 5", "opacity = 0", ""],
    ["fade in in a box that is not drawn", "letter_pause = 0 fade_duration = 5", 'display = "none"', ""],
    ["fade in in a box that is not visible", "letter_pause = 0 fade_duration = 5", 'visibility = "hidden"', ""],
    ["pulse without end in a box with no opacity", "letter_pause = 0", "opacity = 0", PULSES],
    ["pulse without end in a box that is not visible", "letter_pause = 0", 'visibility = "hidden"', PULSES],
  ])("a line whose words %s is over all the same", async (_, typewriter, box, extra) => {
    const plain = SOURCE({ typewriter, box, extra, line: `MIA: [[mia]] ${SHORT}` });
    const source = extra ? plain.replace('font_size = "16px"', 'font_size = "16px"\n  animation = "pulse"') : plain;
    const tried = await tryClick(source, 30);
    expect(tried.seen.some(({ whole }) => whole), tell(tried)).toBe(false);
    expect(tried.asked).toBe(1);
    expect(tried.seen.at(-1)!.finished, tell(tried)).toBe(true);
  }, 120_000);

  test.each([
    ["hidden", true],
    ["shown but not drawn", false],
  ])("a line on a page that is %s is over without a frame", async (_, hidden) => {
    const over = await onPage(async (page) => {
      await boot(page, line("letter_pause = 0", SHORT));
      return page.evaluate((hidden) => (window as any).wordsProbe.withoutPaint(hidden), hidden);
    });
    expect(over).toBe(true);
  }, 120_000);
});
