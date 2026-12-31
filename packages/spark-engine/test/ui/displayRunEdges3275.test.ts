import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFINITIONS = `define character.ada_smith {
  name = "ADA SMITH"
}

define image.picture {
  src = "https://example.com/picture.png"
}

replace layout main {
  illustration { image }
  speakername #clear { text }
  speakerparen #clear { text }
  content #kind=dialogue #clear { text }
  content #kind=action #clear { text }
}`;

const text = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("");

const bold = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? [])
    .filter((event) => event.classes?.includes("bold"))
    .map((event) => event.text ?? "")
    .join("");

const styled = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? [])
    .filter((event) => (event.classes?.length ?? 0) > 0 || Object.keys(event.style ?? {}).length > 0)
    .map((event) => event.text ?? "");

async function play(body: string, count = 1) {
  const harness = createHarness(`${DEFINITIONS}\n\n${body}`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return Array.from({ length: count }, () => harness.nextBeat());
}

describe("display runs at the edges of arms, tags, raw spans and cues (I-3275)", () => {
  test.each([
    ["  queue\n  | Hello *world*!\n  | Bye.\n  end", "Hello world!", "world"],
    ["  queue\n  | *Hello* world!\n  | Bye.\n  end", "Hello world!", "Hello"],
  ])("an alternator arm holding a span shows as one beat: %s", async (body, shown, strong) => {
    const [beat] = await play(`scene start\n${body}\nend\n`);
    expect(text(beat, "action")).toBe(shown);
    expect(bold(beat, "action")).toBe(strong);
  });

  test("an alternator arm holding a span and a divert joins the line it goes to", async () => {
    const [beat] = await play(`scene start\n  queue\n  | Hello *world* -> next\n  | Bye.\n  end\nend\n\nscene next\n  now.\nend\n`);
    expect(text(beat, "action")).toBe("Hello world now.");
    expect(bold(beat, "action")).toBe("world");
  });

  test("a glued alternator's arm is shown as written, with its spans and tags and nothing read from it at run time", async () => {
    const [underscores] = await play(`scene start\n  Go .. cycle | a_b_c | other .. done.\nend\n`);
    expect(text(underscores, "action")).toBe("Go a_b_c done.");
    expect(styled(underscores, "action")).toEqual([]);
    const [stars] = await play(`scene start\n  Go .. cycle | 2 * 3 * 4 | other .. done.\nend\n`);
    expect(text(stars, "action")).toBe("Go 2 * 3 * 4 done.");
    expect(styled(stars, "action")).toEqual([]);
    const [span] = await play(`scene start\n  Go .. cycle | *bold* | other .. done.\nend\n`);
    expect(text(span, "action")).toBe("Go bold done.");
    expect(bold(span, "action")).toBe("bold");
    const [tagged] = await play(`scene start\n  Go .. cycle | <b>tagged</b> | other .. done.\nend\n`);
    expect(text(tagged, "action")).toBe("Go tagged done.");
    expect(bold(tagged, "action")).toBe("tagged");
  });

  test("an unknown tag whose written content reads as a known one once unescaped does nothing", async () => {
    const [beat] = await play("scene start\n  A <\\!>hidden\nend\n");
    expect(text(beat, "action")).toBe("A hidden");
  });

  test("a raw span's spaces at a line's edges stay", async () => {
    const [beat] = await play("scene start\n  `  hello  `\nend\n");
    expect(text(beat, "action")).toBe("  hello  ");
  });

  test.each([
    ["ADA (very [[show illustration picture]] softly)", { name: "ADA", parenthetical: "very softly" }, "(very softly)"],
    ["ADA ([[show illustration picture]] softly)", { name: "ADA", parenthetical: "softly" }, "(softly)"],
    ["ADA *[[show illustration picture]] SMITH*", { name: "ADA SMITH", parenthetical: "" }, ""],
  ])("a directive in `%s` leaves the speaker and the shown cue the same on every beat", async (cue, speaker, shownParen) => {
    const beats = await play(`scene start\n  ${cue}: First. > Second. >\nend\n`, 2);
    expect(beats.map((beat) => beat?.speaker)).toEqual([speaker, speaker]);
    expect(beats.map((beat) => [text(beat, "speakername"), text(beat, "speakerparen")])).toEqual([
      [speaker.name, shownParen],
      [speaker.name, shownParen],
    ]);
  });
});
