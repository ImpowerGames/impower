// @vitest-environment node
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { call, streamStackBrowser } from "./harness/streamStackBrowser";

interface Rect {
  top: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

interface Entry extends Rect {
  text: string;
  visibility: string;
  opacity: number;
  translate: string;
  reserved: boolean;
  layoutMoving: boolean;
}

interface Sample {
  shown: string;
  marks: Record<string, Rect[]>;
  entries: Entry[];
}

interface Across {
  frames: Sample[];
  moves: Sample[][];
  settled: Sample;
}

interface Line {
  moves: Sample[][];
  settled: Sample;
}

const CHARACTERS = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}
`;

const phone = (options: {
  outgoing?: string;
  above?: string;
  below?: string;
  settings?: string;
  styles?: string;
  transition?: string;
  settledOutgoing?: boolean;
  script: string;
}) => `${CHARACTERS}
layout phone {
  handset {
    ${options.above ?? ""}
    stream.thread #advance=auto #pause=0.6s ${options.settings ?? "#replace=run #stack=bottom"} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send ${options.outgoing ?? "#add=after #from=draft"} { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
    ${options.below ?? ""}
  }
}

define style.phone {
  (>> thread) {
    gap = "6px"
  }
  (>> bubble) {
    transition_property = "${options.transition ?? "opacity, translate, layout"}"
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
  (>> spot) {
    height = "24px"
  }
}

${options.settledOutgoing === false ? "" : "override style.phone {\n  (>> outgoing) {\n    (@initial) { opacity = 1, translate = \"0 0\" }\n  }\n}"}

${options.styles ?? ""}

scene start
  [[open phone]]
${options.script}
end
`;

const EXAMPLE_SCRIPT = `  MIA [receive]: slight problem
  MIA [receive]: doors locked
  SAM [send]: Anything you can do about it? >
  MIA [receive]: maybe
  MIA [receive]: could try picking it`;

const REPLY = "Anything you can do about it?";

const { open } = streamStackBrowser();

const centre = (rect: Rect) => rect.top + rect.height / 2;

const translateY = (translate: string): number => {
  const parts = translate === "none" ? [] : translate.split(" ");
  return parts.length > 1 ? Number.parseFloat(parts[1]!) : 0;
};

const travelOf = (moves: Sample[][], text: string) => {
  const move = moves.find((frames) => frames[0]!.entries.some((entry) => entry.text === text && entry.layoutMoving));
  return move?.map((frame) => ({ frame, entry: frame.entries.find((entry) => entry.text === text)! }));
};

describe("in Chromium, an `#add=after` entry with `#from` and `layout` in its transition (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(phone({ script: EXAMPLE_SCRIPT }));
    await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("starts with its centre level with the draft's centre before the click, at its own horizontal place and final size", () => {
    const draft = send.frames[0]!.marks["draft"]![0]!;
    const travel = travelOf(send.moves, REPLY);
    expect(travel, "no layout move was recorded for the reply").toBeDefined();
    const start = travel![0]!.entry;
    const end = travel!.at(-1)!.entry;
    const settled = send.settled.entries.find((entry) => entry.text === REPLY)!;
    expect(Math.abs(centre(start) - centre(draft))).toBeLessThan(1);
    expect(Math.abs(start.left - settled.left)).toBeLessThan(0.6);
    expect(Math.abs(start.width - settled.width)).toBeLessThan(0.6);
    expect(Math.abs(start.height - settled.height)).toBeLessThan(0.6);
    expect(Math.abs(end.top - settled.top)).toBeLessThan(0.6);
  });

  test("once the entry has travelled, the player holds no kept place for the draft", async () => {
    expect(await call<boolean | null>(page, "originHeld", ".draft")).toBe(false);
  });

  test("travels while the old entries leave and before the next line arrives", () => {
    const travel = travelOf(send.moves, REPLY);
    expect(travel, "no layout move was recorded for the reply").toBeDefined();
    const [start] = travel!;
    const shown = start!.frame.entries.filter((entry) => entry.visibility === "visible" && entry.opacity > 0).map((entry) => entry.text);
    expect(shown).toEqual(expect.arrayContaining(["slight problem", "doors locked"]));
    for (const { frame } of travel!) {
      const maybe = frame.entries.find((entry) => entry.text === "maybe");
      expect(!maybe || maybe.visibility !== "visible" || maybe.opacity === 0).toBe(true);
    }
  });
});

describe("in Chromium, `#from` without `layout` in the transition (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(phone({ script: EXAMPLE_SCRIPT, transition: "opacity, translate" }));
    await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry is at its own place at once", () => {
    const settled = send.settled.entries.find((entry) => entry.text === REPLY)!;
    expect(travelOf(send.moves, REPLY)).toBeUndefined();
    let checked = 0;
    for (const frame of send.frames) {
      const reply = frame.entries.find((entry) => entry.text === REPLY && entry.visibility === "visible");
      if (reply) {
        checked += 1;
        expect(reply.layoutMoving).toBe(false);
        expect(Math.abs(reply.top - translateY(reply.translate) - settled.top)).toBeLessThan(0.6);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("in Chromium, a `#from` entry whose `@initial` is not its settled look (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(phone({ script: EXAMPLE_SCRIPT, settings: "#stack=bottom", settledOutgoing: false }));
    await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry fades in from its `@initial` look while it moves", () => {
    expect(travelOf(send.moves, REPLY), "no layout move was recorded for the reply").toBeDefined();
    const moving = send.frames.flatMap((frame) =>
      frame.entries.filter((entry) => entry.text === REPLY && entry.visibility === "visible" && entry.layoutMoving),
    );
    expect(moving.length).toBeGreaterThan(1);
    expect(moving.some((entry) => entry.opacity > 0 && entry.opacity < 1)).toBe(true);
  });
});

describe("in Chromium, `#from` naming an element inside a scaled strip (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(
      phone({
        script: EXAMPLE_SCRIPT,
        styles: "override style.phone {\n  (>> compose) {\n    scale = 0.5\n    transform_origin = \"top left\"\n  }\n}",
      }),
    );
    await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry starts with its centre level with the draft's drawn centre", () => {
    const draft = send.frames[0]!.marks["draft"]![0]!;
    const travel = travelOf(send.moves, REPLY);
    expect(travel, "no layout move was recorded for the reply").toBeDefined();
    expect(Math.abs(centre(travel![0]!.entry) - centre(draft))).toBeLessThan(1);
  });
});

describe("in Chromium, `#from` naming a word two elements carry (I-3197)", () => {
  let page: Page;
  let send: Across;
  let before: Sample;

  beforeAll(async () => {
    page = await open(
      phone({
        outgoing: "#add=after #from=spot",
        above: "header.spot { }",
        below: "footer.spot { }",
        settings: "#stack=bottom",
        script: EXAMPLE_SCRIPT,
      }),
    );
    before = await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry starts level with the first of them in layout order", () => {
    const [first, last] = before.marks["spot"]!;
    expect(first!.top).toBeLessThan(last!.top);
    const travel = travelOf(send.moves, REPLY);
    expect(travel, "no layout move was recorded for the reply").toBeDefined();
    expect(Math.abs(centre(travel![0]!.entry) - centre(first!))).toBeLessThan(1);
  });
});

describe("in Chromium, `#from` naming an element that is not on screen (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(
      phone({
        outgoing: "#add=after #from=ghost",
        below: "ghost { }",
        styles: "override style.phone {\n  (>> ghost) {\n    display = \"none\"\n  }\n}",
        script: EXAMPLE_SCRIPT,
      }),
    );
    await call<Sample>(page, "until", REPLY);
    send = await call<Across>(page, "across", "maybe");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry arrives as any entry does, with no layout move", () => {
    expect(travelOf(send.moves, REPLY)).toBeUndefined();
    const shown = send.settled.entries.filter((entry) => entry.visibility === "visible").map((entry) => entry.text);
    expect(shown).toEqual([REPLY, "maybe"]);
  });
});

describe("in Chromium, `#from` on a template without `#add=after` in a gathered run (I-3197)", () => {
  let page: Page;
  let before: Sample;
  let sent: Line;

  beforeAll(async () => {
    page = await open(
      phone({
        outgoing: "#from=draft",
        settings: "",
        script: `  MIA [receive]: slight problem
  SAM [send]: on my way
  MIA [receive]: thanks`,
      }),
    );
    before = await call<Sample>(page, "until", "slight problem");
    sent = await call<Line>(page, "line", "on my way");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry starts level with the draft when its line starts and ends in the room kept for it", () => {
    const draft = before.marks["draft"]![0]!;
    const room = before.entries[1]!;
    expect(room.reserved || room.visibility === "hidden").toBe(true);
    const travel = travelOf(sent.moves, "on my way");
    expect(travel, "no layout move was recorded for the entry").toBeDefined();
    expect(Math.abs(centre(travel![0]!.entry) - centre(draft))).toBeLessThan(1);
    expect(Math.abs(travel!.at(-1)!.entry.top - room.top)).toBeLessThan(0.6);
    const earlier = before.entries.find((entry) => entry.text === "slight problem")!;
    for (const { frame } of travel!) {
      const kept = frame.entries.find((entry) => entry.text === "slight problem")!;
      expect(Math.abs(kept.top - earlier.top)).toBeLessThan(0.6);
    }
  });
});

describe("in Chromium, a `#from` reply followed by a close of its layout (I-3197)", () => {
  let page: Page;
  let send: Across;

  beforeAll(async () => {
    page = await open(
      phone({
        script: `  MIA [receive]: slight problem
  SAM [send]: Got it. >
  [[close phone]]
  MIA: later`,
      }),
    );
    await call<Sample>(page, "until", "Got it.");
    send = await call<Across>(page, "across", "later");
  }, 180_000);

  afterAll(async () => {
    await page?.context().close();
  });

  test("the entry travels from the draft while the layout is still open, and the layout closes after", () => {
    const draft = send.frames[0]!.marks["draft"]![0]!;
    const travel = travelOf(send.moves, "Got it.");
    expect(travel, "no layout move was recorded for the reply").toBeDefined();
    expect(Math.abs(centre(travel![0]!.entry) - centre(draft))).toBeLessThan(1);
    expect(send.settled.entries).toEqual([]);
  });
});
