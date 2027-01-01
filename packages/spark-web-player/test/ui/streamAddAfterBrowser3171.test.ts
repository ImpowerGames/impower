// @vitest-environment node
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Entry {
  text: string;
  top: number;
  visibility: string;
  opacity: number;
  translate: string;
  layoutMoving: boolean;
}

interface Sample {
  shown: string;
  entries: Entry[];
}

interface Across {
  frames: Sample[];
  settled: Sample;
}

const PHONE = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.6s #replace=run #stack=bottom {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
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
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
  (>> draft) {
    transition = "opacity 0.2s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

scene start
  [[open phone]]
  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  MIA [receive]: could try picking it
end
`;

const REPLY = "Anything you can do about it?";

const { open } = streamStackBrowser();

const translateY = (translate: string): number => {
  const parts = translate === "none" ? [] : translate.split(" ");
  return parts.length > 1 ? Number.parseFloat(parts[1]!) : 0;
};

const ownTop = (entry: Entry) => entry.top - translateY(entry.translate);

describe("in Chromium, an `#add=after` entry with `layout` in its transition (I-3171)", () => {
  let page: Page;
  let before: Sample;
  let send: Across;

  beforeAll(async () => {
    page = await open(PHONE);
    before = await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  const replyFrames = () =>
    send.frames.flatMap((frame) => {
      const reply = frame.entries.find((entry) => entry.text === REPLY);
      const maybe = frame.entries.find((entry) => entry.text === "maybe");
      const waiting = !maybe || maybe.visibility !== "visible" || maybe.opacity === 0;
      return reply && reply.visibility === "visible" && waiting ? [reply] : [];
    });

  test("the stream has no entry for the reply while it is the current line", () => {
    expect(before.shown).toBe(REPLY);
    expect(before.entries.map((entry) => entry.text)).not.toContain(REPLY);
  });

  test("the entry arrives from its `@initial` look at its own place, with no layout move", () => {
    const frames = replyFrames();
    expect(frames.length).toBeGreaterThan(2);
    expect(frames[0]!.opacity).toBeLessThan(1);
    expect(translateY(frames[0]!.translate)).toBeGreaterThan(0);
    const place = ownTop(frames.at(-1)!);
    for (const frame of frames) {
      expect(frame.layoutMoving).toBe(false);
      expect(Math.abs(ownTop(frame) - place), `top ${frame.top} with translate ${frame.translate}`).toBeLessThan(0.6);
    }
  });

  test("the entry is the new page's first entry once the next line has landed", () => {
    expect(send.settled.shown).toBe("maybe");
    const shown = send.settled.entries.filter((entry) => entry.visibility === "visible").map((entry) => entry.text);
    expect(shown).toEqual([REPLY, "maybe"]);
  });
});
