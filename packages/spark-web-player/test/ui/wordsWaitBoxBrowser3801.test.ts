// @vitest-environment node
import { describe, expect, test } from "vitest";
import {
  advance,
  BEFORE,
  boot,
  changed,
  fadedAt,
  FADES,
  LAYOUTS,
  lineAt,
  LONG,
  onPage,
  openWordsPage,
  play,
  PORTRAIT,
  resizedAt,
  SHORT,
  SOURCE,
  tell,
  typedAt,
  wholeOf,
} from "./harness/wordsWaitBrowser";
import type { Fault, Followed, Place } from "./harness/wordsWaitPage";

openWordsPage();

const longest = (seen: readonly { at: number }[], from: number, to: number) => seen[to]!.at - seen[from - 1]!.at;

const shortest = (seen: readonly { at: number; ran: number }[], from: number, to: number) => seen[to]!.at - seen[from]!.ran;

describe("in Chromium, whose box a line's words wait for (I-3801)", () => {
  const BESIDE = `layout page {
  margin { slot { main } }
}

replace layout stage {
  portrait #clear { image }
}
replace layout main {
  box {
    speakername #clear { text }
    content.said #kind=dialogue #clear { text }
  }
}

layout notes {
  sheet {
    if lines > 1 then
      extra { text "More" }
    end
  }
}`;

  const SHEET = `store lines = 1

define style.notes {
  (>> sheet) {
    position = "absolute"
    top = "300px"
    left = "0"
    padding = "4px"
    transition = "layout 0.6s linear"
  }
  (>> extra) {
    position = "static"
    height = "60px"
  }
}

override style.stage {
  ${PORTRAIT("0.6s")}
}
`;

  test.each([
    [0, 0],
    [0, 80],
    [70, 130],
  ])("another layout that resizes for longer holds nothing (the page is busy for %i ms as it shows the line and %i ms after)", async (before, after) => {
    const played = await onPage(async (page) => {
      const source = SOURCE({ layouts: BESIDE, extra: SHEET, line: `& lines = 2\n  ${FADES}${LONG}` }).replace("SAM: [[sam]]", "SAM: [[open notes]] [[sam]]");
      await boot(page, source, 0, { gap: { before, after } });
      return advance(page, 1500);
    });
    const told = tell(played);
    expect(resizedAt(played), told).toBeGreaterThan(changed(played));
    expect(typedAt(played) - resizedAt(played), told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - resizedAt(played), told).toBeLessThanOrEqual(2);
  }, 120_000);

  test("a layout shown in two places types in both at once, after the last of its two boxes has settled", async () => {
    const twice = `override config.ui {
  layouts_initial = { }
}

define character.sam {
  name = "SAM"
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
    width = "600px"
    transition = "layout 0.2s linear"
  }
}

define style.tablet {
  (>> sheet) {
    position = "absolute"
    left = "700px"
    width = "300px"
    transition = "layout 0.5s linear"
  }
}

define style.box {
  position = "static"
  display = "block"
}

define style.talk {
  (>> said) {
    position = "static"
  }
}

scene start
  [[open phone to talk]] [[open tablet to talk]] SAM: ${BEFORE}
  SAM: ${LONG} ${LONG}
end
`;
    const { seen: frames } = await follow(twice, 0, undefined, undefined, ".handset, .sheet");
    const seen = frames.map(({ places }) => places);
    const told = seen.map((places, i) => `${i}: ${places.map(({ words, height }) => `${words}@${height.toFixed(1)}`).join(" ")}`).join("\n");
    expect(seen[0], told).toHaveLength(2);
    const cleared = seen.findIndex((places) => places.every(({ words }) => words === 0));
    const settled = [0, 1].map((place) => seen.findLastIndex((places, i) => i > 0 && Math.abs(places[place]!.height - seen[i - 1]![place]!.height) > 0.05));
    const typed = [0, 1].map((place) => seen.findIndex((places, i) => i > cleared && places[place]!.words > 0));
    expect(cleared, told).toBeGreaterThan(0);
    expect(longest(frames, settled[0]!, settled[1]!), told).toBeGreaterThan(220);
    expect(typed[0], told).toBe(typed[1]);
    expect(typed[0]! - settled[1]!, told).toBeGreaterThanOrEqual(0);
    expect(typed[0]! - settled[1]!, told).toBeLessThanOrEqual(2);
  }, 120_000);

  test.each([
    ["it has stopped sliding", 'start_after = "motion"', 'translate = "-40px 0"', "left"],
    ["it has its size", "", 'width = "60px"', "width"],
    ["the stream has its size, while it still slides", "", 'translate = "-40px 0"', undefined],
  ] as const)("an entry that joins a stream types once %s", async (_, typewriter, initial, changes) => {
    const thread = `override config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  ${typewriter}
}

layout phone {
  stream.thread {
    template.bubble.said #kind=dialogue { text }
  }
}

define style.phone {
  (>> thread) {
    position = "absolute"
    left = "100px"
    top = "0"
    width = "300px"
    transition = "layout 0.2s linear"
  }
  (>> bubble) {
    position = "static"
    width = "300px"
    height = "40px"
    transition = "translate 0.5s linear, width 0.5s linear"
    (@initial) { ${initial} }
  }
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT}
end
`;
    const { seen: frames } = await follow(thread, 0);
    const seen = frames.map(({ places }) => places);
    const told = seen.map((places, i) => `${i}: ${places.map(({ words, left, width }) => `${words}@${left.toFixed(1)}+${width.toFixed(1)}`).join(" ")}`).join(" | ");
    const last = (places: Place[]) => places[1];
    const came = seen.findIndex((places) => last(places) !== undefined);
    const typed = seen.findIndex((places) => (last(places)?.words ?? 0) > 0);
    expect(came, told).toBeGreaterThan(0);
    expect(typed, told).toBeGreaterThan(0);
    const settled = seen.findLastIndex((places, i) => i > came && (["left", "width"] as const).some((side) => Math.abs(last(places)![side] - last(seen[i - 1]!)![side]) > 0.05));
    expect(longest(frames, came, settled), told).toBeGreaterThan(420);
    if (changes) {
      expect(typed - settled, told).toBeGreaterThanOrEqual(0);
      expect(typed - settled, told).toBeLessThanOrEqual(2);
    } else {
      expect(shortest(frames, came, typed - 1), told).toBeLessThan(280);
      expect(longest(frames, typed, settled), told).toBeGreaterThan(230);
    }
  }, 120_000);

  const TOGETHER_MS = 28;

  const PHONE = ({ stream = "", thread = "", bubble = "", line = `SAM: ${SHORT}` }) => `override config.ui {
  layouts_initial = { "phone" }
}

define image.mia {
  src = "https://example.com/mia.png"
}

layout phone {
  backdrop { image }
  stream.thread${stream} {
    template.bubble.said #kind=dialogue { text }
  }
}

define style.phone {
  (>> backdrop) {
    position = "absolute"
    left = "0"
    top = "200px"
    width = "100px"
    height = "100px"
  }
  (>> thread) {
    position = "absolute"
    left = "100px"
    top = "0"
    width = "300px"
    ${thread}
  }
  (>> bubble) {
    position = "static"
    width = "300px"
    height = "40px"
    opacity = 1
    ${bubble}
  }
}

scene start
  SAM: ${BEFORE}
  ${line}
end
`;

  interface Pause {
    at: number;
    ms: number;
  }

  const follow = (source: string, latency: number, pause?: Pause, fault?: Fault, places = ".bubble", drawings: Record<string, string> = {}) =>
    onPage(async (page) => {
      await boot(page, source, latency, fault, drawings);
      return page.evaluate(([places, pause]) => (window as any).wordsProbe.follow(places, 5000, pause), [places, pause] as const) as Promise<Followed>;
    });

  const read = (followed: Followed, latency: number) => {
    const { seen } = followed;
    const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, left, width, shown }) => `${words}@${left.toFixed(1)}+${width.toFixed(1)}*${shown.toFixed(2)}`).join(" ")}`).join(" | ");
    const last = (i: number) => seen[i]?.places.at(-1);
    const old = wholeOf(BEFORE);
    const typed = seen.findIndex((_, i) => i > 0 && (last(i)?.words ?? old) < old && last(i)!.words > 0);
    const moves = seen.flatMap(({ places }, i) => (i > 0 && last(i) && places.length === seen[i - 1]!.places.length && last(i)!.words < old && (["left", "width"] as const).some((side) => Math.abs(last(i)![side] - last(i - 1)![side]) > 0.05) ? [i] : []));
    const sounds = followed.told.filter(({ method, params }) => method === "audio/batch" && params.updates.some((update: any) => update.control === "start"));
    expect(sounds, told).toHaveLength(1);
    const appears = seen.findIndex(({ places }) => places.length === 1 && places[0]!.words < old && places[0]!.shown > 0);
    const heard = followed.heard[0]! + latency;
    const busy = Math.max(0, seen.findLast(({ at }) => at <= heard)!.ran - heard);
    const moved = moves.reduce((ms, i) => ms + longest(seen, i, i), 0);
    return { seen, told, typed, moves, moved, appears, heard, busy, at: (i: number) => seen[i]!.at };
  };

  const SLIDES = {
    bubble: 'transition = "translate 0.5s linear"\n  (@initial) { translate = "-40px 0" }',
    lasts: 500,
    done: (now: Place, end: Place) => 1 - (end.left - now.left) / (40 * (end.width / 300)),
  };

  const GROWS = {
    bubble: 'transition = "width 0.15s linear"\n  (@initial) { width = "60px" }',
    lasts: 150,
    done: (now: Place, end: Place) => (now.width / end.width - 60 / 300) / (1 - 60 / 300),
  };

  const FRAME_MS = 17;

  test.each([
    ["slides in", SLIDES, {}],
    ["grows for less than the sound takes to come out", GROWS, {}],
    ["slides in while the page is busy", SLIDES, { gap: { before: 0, after: 200 } }],
    ["grows while the page is busy", GROWS, { gap: { before: 0, after: 200 } }],
    ["is still growing after the page was busy", GROWS, { gap: { before: 70, after: 130 } }],
    ["is still growing after the page was busy in the frame before it starts", GROWS, { gap: { before: 70, after: 130, inFrame: true } }],
  ])("a new entry that %s waits for the sound's delay once", async (_, { bubble, lasts, done }, fault) => {
    const { seen, told, typed, moves, moved, heard, at } = read(await follow(PHONE({ thread: 'transition = "layout 0.2s linear"', bubble }), 250, undefined, fault), 250);
    const came = seen.findIndex(({ places }) => places.length > 1);
    const played = (i: number) => lasts * done(seen[i]!.places[1]!, seen.at(-1)!.places[1]!);
    const unseen = moves.reduce((ms, i) => ms + Math.max(0, played(i) - played(i - 1) - longest(seen, i, i)), 0);
    const starts = moves[0] ?? came;
    expect(played(came), told).toBeLessThan(longest(seen, came, came) + FRAME_MS);
    expect(unseen, told).toBeLessThan(FRAME_MS);
    expect(moved, told).toBeGreaterThan(lasts - played(came) - unseen - 50);
    expect(typed, told).toBeGreaterThan(starts);
    expect(shortest(seen, starts, typed - 1), told).toBeLessThan(250 + 50);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    ["fades in", 'transition = "opacity 0.3s linear"\n  (@initial) { opacity = 0 }\n  (@hide) { opacity = 0 }'],
    ["grows for less than the sound takes to come out", 'transition = "opacity 0.3s linear, width 0.15s linear"\n  (@initial) { width = "60px" }\n  (@hide) { opacity = 0 }'],
  ])("an entry that %s once the last ones of a `#swap=wait` stream are gone waits for the sound's delay once", async (_, bubble) => {
    const source = PHONE({ stream: " #swap=wait", thread: 'transition = "layout 0.2s linear"', bubble, line: `[[clear phone]] SAM: ${SHORT}` });
    const { seen, told, typed, moves, appears, heard, at } = read(await follow(source, 250), 250);
    expect(appears, told).toBeGreaterThan(0);
    expect(typed, told).toBeGreaterThan(Math.max(appears, ...moves));
    expect(shortest(seen, appears, typed - 1), told).toBeLessThan(250 + 50);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([0, 250])("a pause while a line's cleared stream leaves keeps the letters with their sounds (%i ms of sound delay)", async (latency) => {
    const bubble = 'transition = "opacity 0.5s linear, width 0.2s linear"\n  (@hide) { opacity = 0 }';
    const line = `[[clear phone]] [[show backdrop mia over 0.9s wait]] SAM: ${SHORT}`;
    const pause = { at: 120, ms: 500 };
    const { told, typed, heard, at } = read(await follow(PHONE({ bubble, line }), latency, pause), latency);
    expect(typed, told).toBeGreaterThan(0);
    expect(at(typed), told).toBeGreaterThan(latency + 900 + 500 - 34);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    ["the others move beside it", 400],
    ["the entry grows", 650],
  ])("a pause while %s keeps the letters of a new entry with their sounds", async (_, from) => {
    const bubble = 'transition = "width 0.8s linear"\n  (@initial) { width = "60px" }';
    const pause = { at: from, ms: 500 };
    const source = PHONE({ thread: 'transition = "layout 0.2s linear"', bubble });
    const { told, typed, moves, moved, heard, at } = read(await follow(source, 250, pause), 250);
    expect(moved, told).toBeGreaterThan(420);
    expect(typed, told).toBeGreaterThan(0);
    expect(Math.abs(at(typed) - at(moves.filter((move) => move < typed).at(-1)!)), told).toBeLessThan(51);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test("a new entry keeps its letters while the game is paused, and types once it has its size", async () => {
    const bubble = 'transition = "width 0.5s linear"\n  (@initial) { width = "60px" }';
    const source = PHONE({ thread: 'transition = "layout 0.2s linear"', bubble });
    const { told, typed, moves, moved, heard, at } = read(await follow(source, 0, undefined, { pause: 500 }), 0);
    expect(at(moves[0]!), told).toBeGreaterThan(500);
    expect(moved, told).toBeGreaterThan(420);
    expect(typed - moves.at(-1)!, told).toBeGreaterThanOrEqual(0);
    expect(typed - moves.at(-1)!, told).toBeLessThanOrEqual(2);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    ["with no pause", undefined],
    ["after a pause before the line shows", { at: 100, ms: 500 }],
  ])("a picture a line shows after its words comes after them, where the page told their start ahead, %s", async (_, pause) => {
    const source = `define image.mia {
  src = "https://example.com/mia.png"
}

override typewriter.dialogue {
  letter_pause = 0.05
}

override config.ui {
  layouts_initial = { "desk" }
}

layout desk {
  box { content.said #kind=dialogue #clear { text } }
  backdrop { image }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "100px"
  transition = "layout 0.2s linear"
}

define style.desk {
  (>> said) {
    position = "static"
    width = "280px"
    height = "40px"
  }
  (>> backdrop) {
    position = "absolute"
    left = "0"
    top = "300px"
    width = "100px"
    height = "100px"
  }
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT} [[show backdrop mia]]
end
`;
    const { seen, told: messages } = await follow(source, 250, pause, undefined, ".said, .backdrop .instance");
    const told = seen.map(({ at, places }, i) => `${i}: ${Math.round(at)} ${places.map(({ words, shown }) => `${words}*${shown.toFixed(1)}`).join(" ")}`).join(" | ");
    expect(messages.filter(({ method }) => method === "answer").map(({ params }) => params.own), told).toEqual([undefined]);
    const words = seen.map(({ places }) => Math.max(...places.filter(({ shown }) => shown > 0).map(({ words }) => words)));
    const typed = words.findIndex((count) => count > 0 && count < wholeOf(SHORT));
    const whole = words.findIndex((count, i) => i > typed && count === wholeOf(SHORT));
    const pictured = seen.findIndex(({ places }) => places.at(-1)!.shown > 0 && places.length > 1);
    expect(typed, told).toBeGreaterThan(0);
    expect(seen[typed]!.at, told).toBeGreaterThan(250 + (pause?.ms ?? 0));
    expect(pictured, told).toBeGreaterThanOrEqual(whole);
    expect(seen[pictured]!.at - seen[whole]!.at, told).toBeLessThan(200);
  }, 120_000);

  const BOX = ({ box = "", shape = "", shapeAtDialogue = "", words = "", main = "" }) => `override config.ui {
  layouts_initial = { }
}

define image.sam {
  src = "https://example.com/sam.png"
}

define image.mia {
  src = "https://example.com/mia.png"
}

define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
  }
}

replace layout main {
  ${main}
}

replace layout textbox {
  box {
    shape { image }
    slot { dialogue | action }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

define style.box {
  position = "absolute"
  left = "0"
  top = "0"
  width = "300px"
  height = "80px"
  opacity = 1
  ${box}
}

override style.textbox {
  (>> shape) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "100px"
    height = "80px"
    ${shape}
  }
  (@showing(dialogue)) { (>> shape) { ${shapeAtDialogue} } }
}

override style.dialogue {
  (> content) {
    position = "static"
    width = "280px"
    height = "40px"
    opacity = 1
    ${words}
  }
}

scene start
  ${BEFORE}
  SAM: ${SHORT}
end
`;

  const UI_BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${[
    ["speech default", "M0,0 L100,0 L100,100 L0,100Z"],
    ["action", "M30,0 L70,0 L70,100 L30,100Z"],
  ]
    .map(([name, d]) => `<g data-name="shape.${name}"><path data-name="shape" d="${d}" fill="#204060"/></g>`)
    .join("")}</svg>`;

  const BENDS = { shape: 'image = "ui_box:shape.speech"', shapeAtDialogue: 'image = "ui_box:shape.action"' };

  const FADES_IN = 'transition = "opacity 0.5s linear"\n  (@initial) { opacity = 0 }';

  const GROWS_IN = 'transition = "width 0.5s linear"\n  (@initial) { width = "60px" }';

  const OPENED = "content #kind=action { text }";

  const MOVES_LATER = 'transition = "layout 0.2s linear"';

  const SWAPS_LATER = { shape: 'image = "sam"', shapeAtDialogue: 'image = "mia"' };

  describe.each([0, 250])("with %i ms of sound delay", (latency) => {
    test.each([
      ["opens its own box", { main: OPENED }, ".box"],
      ["opens its own box, which fades in,", { main: OPENED, box: FADES_IN }, ".box"],
      ["opens its own box, which moves on later lines,", { main: OPENED, box: MOVES_LATER }, ".box"],
      ["opens its own box, whose picture is another on later lines,", { main: OPENED, box: MOVES_LATER, ...SWAPS_LATER }, ".box"],
      ["turns the text box's slot", {}, ".dialogue > .content"],
      ["turns the text box's slot and swaps the box's picture for another", { box: MOVES_LATER, ...SWAPS_LATER }, ".dialogue > .content"],
      ["turns the text box's slot to a layout that moves on later lines", { words: MOVES_LATER }, ".dialogue > .content"],
      ["turns the text box's slot to a layout that fades in", { words: FADES_IN }, ".dialogue > .content"],
    ])("a line that %s types from its first frame", async (_, look, places) => {
      const { told, typed, appears, moves, heard, busy, at } = read(await follow(BOX(look), latency, undefined, undefined, places), latency);
      expect(moves, told).toEqual([]);
      expect(appears, told).toBeGreaterThan(0);
      expect(typed, told).toBeGreaterThanOrEqual(appears);
      expect(typed - appears, told).toBeLessThanOrEqual(2);
      expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
      expect(at(typed - 1), told).toBeLessThan(heard + busy + TOGETHER_MS);
    }, 120_000);
  });

  test("a line that types from its first frame, due while a frame runs on until 80 ms after its sound, types once the page is free", async () => {
    const followed = await follow(BOX({}), 250, undefined, { behind: 80 }, ".dialogue > .content");
    const { told, typed, appears, heard, busy, at } = read(followed, 250);
    expect(followed.framesBehind, told).toBe(1);
    expect(busy, told).toBeGreaterThan(TOGETHER_MS);
    expect(typed, told).toBeGreaterThanOrEqual(appears);
    expect(typed - appears, told).toBeLessThanOrEqual(2);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + busy + TOGETHER_MS);
  }, 120_000);

  describe.each([
    ["with no pause", 0, undefined],
    ["with 250 ms of sound delay", 250, undefined],
    ["with a pause", 0, { at: 200, ms: 500 }],
    ["with a pause and 250 ms of sound delay", 250, { at: 400, ms: 500 }],
  ])("%s", (_, latency, pause) => {
    test.each([
      ["opens its own box, which grows as it arrives,", { main: OPENED, box: GROWS_IN }, ".box"],
      ["turns the text box's slot to a layout that grows as it arrives", { words: GROWS_IN }, ".dialogue > .content"],
    ])("a line that %s types once that has its size", async (_, look, places) => {
      const { told, typed, moves, moved, heard, at } = read(await follow(BOX(look), latency, pause, undefined, places), latency);
      expect(moved, told).toBeGreaterThan(420);
      expect(typed - moves.at(-1)!, told).toBeGreaterThanOrEqual(0);
      expect(typed - moves.at(-1)!, told).toBeLessThanOrEqual(2);
      expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
      expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
    }, 120_000);
  });

  test.each([
    [0, 0, 0],
    [250, 0, 0],
    [0, 0, 40],
    [250, 0, 40],
    [250, 70, 130],
  ])("a line that turns the text box's slot and bends the box's picture types once that has its shape (%i ms of sound delay, the page busy for %i ms as it shows the line and %i ms after)", async (latency, before, after) => {
    const { seen, told, typed, appears, heard, at } = read(await follow(BOX(BENDS), latency, undefined, { gap: { before, after } }, ".dialogue > .content", { ui_box: UI_BOX }), latency);
    expect(appears, told).toBeGreaterThan(0);
    expect(longest(seen, appears, typed), told).toBeGreaterThan(290 - FRAME_MS);
    expect(shortest(seen, appears, typed - 1), told).toBeLessThan(360);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  const BENDS_AND_GROWS = {
    ...BENDS,
    words: `transition = "width 0.2s linear"
  (@initial) { width = "60px" }`,
  };

  test.each([
    [0, 0],
    [1200, 0],
    [1200, 250],
  ])("a line that turns the text box's slot to a layout that grows, and bends the box's picture, bends it in step and types after both where the page was busy for %i ms just before (%i ms of sound delay)", async (stall, latency) => {
    const followed = await follow(BOX(BENDS_AND_GROWS), latency, undefined, { stall }, ".dialogue > .content", { ui_box: UI_BOX });
    const { seen, told, typed, appears, moves, heard, at } = read(followed, latency);
    const whole = followed.seen.at(-1)!.places[0]!.width;
    const resizing = moves.slice(1, -1).map((i) => followed.seen[i]!);
    const apart = resizing.map(({ places, bends }) => Math.round(bends - (200 * (whole - places[0]!.width)) / (whole * (1 - 60 / 280))));
    expect(apart.length, told).toBeGreaterThan(0);
    expect(Math.min(...apart), JSON.stringify(apart) + told).toBeGreaterThan(80);
    expect(Math.max(...apart), JSON.stringify(apart) + told).toBeLessThan(160);
    expect(at(appears), told).toBeGreaterThan(lineAt(followed, latency) - 17);
    expect(at(appears), told).toBeLessThan(lineAt(followed, latency) + 600);
    expect(longest(seen, moves.at(-1)!, typed), told).toBeGreaterThan(80);
    expect(shortest(seen, moves.at(-1)!, typed - 1), told).toBeLessThan(160);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    ["a box that resizes", LONG, 0, 80, 0],
    ["a box that resizes", LONG, 70, 130, 0],
    ["a box that resizes", LONG, 0, 80, 250],
    ["a box that resizes", LONG, 70, 130, 250],
    ["a box that keeps its size", SHORT, 0, 80, 0],
    ["a box that keeps its size", SHORT, 70, 130, 0],
  ])("a line that bends the picture of %s types once that has its shape (%s) where the page is busy for %i ms as it shows the line and %i ms after (%i ms of sound delay)", async (_, text, before, after, latency) => {
    const layouts = `${LAYOUTS.replace("box {", "box {\n    shape { image }")}
layout notes {
  sheet { extra { text "More" } }
}`;
    const extra = `define morph.box_shape {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.3
  }
}

define style.notes {
  (>> sheet) {
    position = "absolute"
    top = "300px"
  }
}

override style.main {
  (>> shape) {
    position = "absolute"
    width = "100px"
    height = "80px"
    image = "ui_box:shape.speech"
  }
  (@showing(notes)) { (>> shape) { image = "ui_box:shape.action" } }
}`;
    const source = SOURCE({ box: 'transition = "layout 0.1s linear"', layouts, extra, line: `MIA: [[open notes]] ${text}` });
    const { seen } = await follow(source, latency, undefined, { gap: { before, after } }, ".box .said", { ui_box: UI_BOX });
    const told = seen.map(({ at, places, bends }, i) => `${i}: ${Math.round(at)} ${places[0]?.words} bends=${bends.toFixed(1)}`).join(" | ");
    const bending = seen.findLastIndex(({ bends }) => bends > 1);
    const typed = seen.findIndex(({ places }, i) => i > 0 && places[0]!.words > 0 && places[0]!.words < wholeOf(BEFORE));
    expect(bending, told).toBeGreaterThan(0);
    expect(typed - bending, told).toBeGreaterThanOrEqual(0);
    expect(typed - bending, told).toBeLessThanOrEqual(3);
  }, 120_000);

  test.each([0, 250])("letters that waited for their box come with their sounds where a frame before them runs on until 80 ms after the sound (%i ms of sound delay)", async (latency) => {
    const followed = await follow(BOX(BENDS_AND_GROWS), latency, undefined, { behind: 80 }, ".dialogue > .content", { ui_box: UI_BOX });
    const { told, typed, heard, at } = read(followed, latency);
    expect(followed.framesBehind, told).toBe(1);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    [400, 0, 0],
    [1200, 0, 0],
    [400, 250, 0],
    [1200, 250, 0],
    [400, 0, 200],
    [400, 250, 200],
  ])("a line that was due before the page was busy for %i ms, and bends the box's picture, types with its sounds once that has its shape (%i ms of sound delay, busy for %i ms more once it shows)", async (overdue, latency, after) => {
    const followed = await follow(BOX(BENDS_AND_GROWS), latency, undefined, { overdue, gap: { before: 0, after } }, ".dialogue > .content", { ui_box: UI_BOX });
    const { told, typed, appears, heard, at } = read(followed, latency);
    expect(appears, told).toBeGreaterThan(0);
    expect(Math.max(...followed.seen.map(({ bends }) => bends)), told).toBeGreaterThan(200 - after);
    expect(followed.seen[typed]!.bends, told).toBeLessThan(120);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + TOGETHER_MS);
  }, 120_000);

  test.each([
    [0, 0],
    [250, 0],
    [250, 60],
  ])("an entry that travels from another element types with its sounds while it still travels (%i ms of sound delay, the page busy for %i ms before the line comes)", async (latency, stall) => {
    const source = `override config.ui {
  layouts_initial = { "phone" }
}

layout phone {
  stream.thread {
    template.bubble #kind=dialogue #from=draft { text }
  }
  draft
}

define style.phone {
  (>> thread) {
    position = "absolute"
    left = "0"
    top = "0"
    width = "300px"
    display = "flex"
    flex_direction = "row"
  }
  (>> draft) {
    position = "absolute"
    left = "400px"
    top = "0"
    width = "60px"
    height = "40px"
  }
  (>> bubble) {
    position = "static"
    width = "100px"
    flex_shrink = "0"
    height = "40px"
    transition = "layout 0.5s linear"
  }
}

scene start
  SAM: ${BEFORE}
  SAM: ${SHORT}
end
`;
    const followed = await follow(source, latency, undefined, stall > 0 ? { stall } : undefined, ".bubble:last-child");
    const { told, typed, appears, heard, busy, at } = read(followed, latency);
    const left = (i: number) => followed.seen[i]!.places[0]!.left;
    const answered = followed.told.find(({ method }) => method === "answer")!.at - followed.start;
    const late = followed.seen.reduce((ms, { at: shown }, i) => ms + (i > 0 && at(i - 1) < answered ? Math.max(0, shown - at(i - 1) - FRAME_MS) : 0), 0);
    expect(appears, told).toBeGreaterThan(0);
    expect(typed, told).toBeGreaterThan(0);
    expect(left(typed) - left(followed.seen.length - 1), told).toBeGreaterThan(30);
    expect(at(typed - 1), told).toBeLessThan(latency + late + busy + 70);
    expect(at(typed), told).toBeGreaterThan(heard - TOGETHER_MS);
    expect(at(typed - 1), told).toBeLessThan(heard + busy + TOGETHER_MS);
  }, 120_000);

  test.each([
    ["before it starts", 1, 0.2, 0.3, 0, 1.3],
    ["before it starts to fade in", 1, 0.2, 0.3, 0.05, 1.3],
    ["over the time it was to start", 0.5, 0.2, 0.5, 0, 1],
    ["over the time it was to fade in", 0.5, 0.2, 0.5, 0.05, 1],
    ["once it plays", 0.2, 0.25, 0.5, 0, 0.2],
  ])("a sound the game pauses %s starts with the letters", async (_, when, at, ms, fade, starts) => {
    const heard: { starts: number; levels: number[] } = await onPage((page) =>
      page.evaluate(([when, at, ms, fade]) => (window as any).wordsProbe.soundsFrom(when, { at, ms }, fade), [when, at, ms, fade] as const),
    );
    expect(heard.starts).toBeCloseTo(starts, 2);
    expect(heard.levels[0]).toBeCloseTo(fade > 0 ? 0 : 1, 1);
    expect(heard.levels[1]).toBeCloseTo(1, 1);
  }, 120_000);

  test("a question about words on its own leaves a box that is still growing to finish", async () => {
    const played = await onPage(async (page) => {
      await boot(page, SOURCE({ line: FADES + LONG }));
      const playing = advance(page, 1000);
      await page.evaluate((before) => (window as any).wordsProbe.askAloneWhileGrowing(before), BEFORE);
      return playing;
    });
    const told = tell(played);
    expect(played.told.some(({ method, params }) => method === "answer" && params.own && Object.keys(params.own).length === 0), told).toBe(true);
    expect(longest(played.seen, changed(played), resizedAt(played)), told).toBeGreaterThan(220);
  }, 120_000);

  test("a text outside a stream types once, and what the line writes there after its words comes once they have typed", async () => {
    const opening = "Opening words.";
    const thread = `override config.ui {
  layouts_initial = { "phone" }
}

override typewriter.dialogue {
  letter_pause = 0.02
}

define typewriter.note {
  letter_pause = 0.02
}

layout phone {
  panel { note { text } }
  stream.thread {
    template.bubble #kind=dialogue { text }
  }
}

define style.phone {
  (>> panel) {
    position = "absolute"
    left = "0"
    top = "300px"
    width = "300px"
    padding = "4px"
    transition = "layout 0.1s linear"
  }
  (>> note) {
    position = "static"
  }
  (>> thread) {
    position = "absolute"
    left = "100px"
    top = "0"
    width = "300px"
    transition = "layout 0.5s linear"
  }
  (>> bubble) {
    position = "static"
    width = "300px"
    height = "40px"
    transition = "width 0.3s linear"
    (@initial) { width = "60px" }
  }
}

scene start
  SAM: ${BEFORE}
  (write note ${opening}) SAM: ${SHORT} (write note End.)
end
`;
    const seen = await onPage(async (page) => {
      await boot(page, thread);
      return page.evaluate(() => (window as any).wordsProbe.compare(".note, .bubble", 2000)) as Promise<Place[][]>;
    });
    const told = seen.map((places, i) => `${i}: ${places.map(({ words }) => words).join(" ")}`).join(" | ");
    const note = seen.map(([place]) => place!.words);
    const entry = seen.map((places) => places[2]?.words ?? 0);
    const drops = note.flatMap((words, i) => (i > 0 && words < note[i - 1]! ? [i] : []));
    const whole = note.indexOf(wholeOf(opening));
    const spoken = entry.indexOf(wholeOf(SHORT));
    expect(whole, told).toBeGreaterThan(0);
    expect(entry.findIndex((words) => words > 0), told).toBeGreaterThan(whole);
    expect(drops, told).toHaveLength(1);
    expect(spoken, told).toBeGreaterThan(0);
    expect(drops[0]! - spoken, told).toBeGreaterThanOrEqual(-1);
    expect(note.at(-1), told).toBe(wholeOf("End."));
  }, 120_000);

  test("a picture before the words that says `wait` and lasts longer than the box holds them", async () => {
    const played = await play({ line: `MIA: [[show portrait mia over 0.6s wait]] ${LONG}` });
    const told = tell(played);
    const faded = fadedAt(played);
    expect(played.seen[faded]!.at, told).toBeGreaterThan(played.seen[resizedAt(played)]!.at + 200);
    expect(typedAt(played) - faded, told).toBeGreaterThanOrEqual(-2);
    expect(typedAt(played) - faded, told).toBeLessThanOrEqual(4);
  }, 120_000);

  test("a picture before the words that says `wait` and ends before the box holds them no longer than the box", async () => {
    const played = await play({ line: `MIA: [[show portrait mia over 0.1s wait]] ${LONG}` });
    const told = tell(played);
    const settled = resizedAt(played);
    expect(played.seen[fadedAt(played)]!.at, told).toBeLessThan(played.seen[settled]!.at - 100);
    expect(typedAt(played) - settled, told).toBeGreaterThanOrEqual(0);
    expect(typedAt(played) - settled, told).toBeLessThanOrEqual(2);
  }, 120_000);
});
