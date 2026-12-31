// @vitest-environment node
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Sample {
  stream: { height: number };
  entries: { text: string; opacity: number }[];
}

interface Across {
  frames: Sample[];
  settled: Sample;
}

const PHONE = (stack: string) => `define character.MIA {
  name = "MIA"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s #carry=1 #clear #stack=${stack} {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> thread) {
    gap = "6px"
  }
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    transition_timing_function = "linear"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}

scene start
  [[open phone]]
  MIA: slight problem
  MIA: doors locked
  The street is empty.
  MIA: still here?
end
`;

const { open } = streamStackBrowser();

describe.each(["top", "bottom"])("in Chromium, a stream marked `#clear` with `#stack=%s` at a line that goes elsewhere (I-3756)", (stack) => {
  let page: Page;
  let emptying: Across;

  beforeAll(async () => {
    page = await open(PHONE(stack));
    await call<Sample>(page, "until", "doors locked");
    emptying = await call<Across>(page, "across", "The street is empty.");
  }, 120_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("every entry leaves by its `@hide` and none is carried", () => {
    expect(emptying.frames[0]!.entries.map((entry) => entry.text)).toEqual(["slight problem", "doors locked"]);
    for (const text of ["slight problem", "doors locked"]) {
      const looks = emptying.frames.flatMap((sample) => sample.entries.filter((entry) => entry.text === text).map((entry) => entry.opacity));
      expect(looks.some((opacity) => opacity > 0 && opacity < 1), `${text}: ${looks.join(", ")}`).toBe(true);
      expect(looks.every((opacity, index) => index === 0 || opacity <= looks[index - 1]!), `${text}: ${looks.join(", ")}`).toBe(true);
    }
    expect(emptying.settled.entries).toEqual([]);
  });

  test("the stream's box changes its size once, as they start to leave", () => {
    const heights = [...emptying.frames, emptying.settled].map((sample) => Math.round(sample.stream.height));
    const sizes = heights.filter((height, index) => index === 0 || height !== heights[index - 1]);
    expect(sizes, heights.join(", ")).toHaveLength(2);
    expect(sizes[1]!).toBeLessThan(sizes[0]!);
    const leaving = emptying.frames.filter((sample) => sample.entries.some(({ opacity }) => opacity < 1));
    expect(leaving.length).toBeGreaterThan(2);
    expect(new Set(leaving.map((sample) => Math.round(sample.stream.height)))).toEqual(new Set([sizes[1]]));
  });

  test("the next line the stream takes is alone in it", async () => {
    const { settled } = await call<Across>(page, "across", "still here?");
    expect(settled.entries.map((entry) => entry.text)).toEqual(["still here?"]);
  });
});
