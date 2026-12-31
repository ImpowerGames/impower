import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import {
  renderedBeat,
  renderedBeats,
  renderedChoiceBeats,
  script,
} from "./harness/displayStyleHarness";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const BOLD = ["bold"];

type Run = { text: string; classes?: string[]; style?: Record<string, unknown> };

const runs = (beat: Instructions, target: string): Run[] => {
  const out: Run[] = [];
  for (const event of beat.text?.[target] ?? []) {
    const classes = event.classes?.length ? event.classes : undefined;
    const style = event.style && Object.keys(event.style).length ? event.style : undefined;
    const previous = out.at(-1);
    if (
      previous &&
      JSON.stringify(previous.classes) === JSON.stringify(classes) &&
      JSON.stringify(previous.style) === JSON.stringify(style)
    ) {
      previous.text += event.text;
    } else {
      out.push({
        text: event.text,
        ...(classes ? { classes } : {}),
        ...(style ? { style } : {}),
      });
    }
  }
  return out;
};

const actionRuns = async (body: string, values?: string) =>
  runs((await renderedBeat(script(body, values))).beat, "action");

const MIA = `define character.mia {
  name = "MIA"
}
`;

async function spokenBeat(line: string): Promise<Instructions> {
  const h = createHarness(`${MIA}\n\nscene start\n  MIA:\n    ${line}\nend\n`, 0);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  h.game.destroy();
  return beat!;
}

const VALUES = 'store whisper = @`<speed=0.6>`\nstore nickname = @`<b>Ace`\nstore x = "plain"\n';

describe("a known look tag styles the text it encloses (#2145, #1491)", () => {
  test("A <b>word</b> here. shows word in bold", async () => {
    expect(await actionRuns("A <b>word</b> here.")).toEqual([
      { text: "A " },
      { text: "word", classes: BOLD },
      { text: " here." },
    ]);
  });

  test("a look tag inside a mark keeps the mark's style and adds its own", async () => {
    expect(await actionRuns("A /a <u>b</u> c/ d")).toEqual([
      { text: "A " },
      { text: "a ", classes: ["italic"] },
      { text: "b", classes: ["italic", "underline"] },
      { text: " c", classes: ["italic"] },
      { text: " d" },
    ]);
  });

  test("a look tag in a choice styles the menu and the echo, and the host's text is plain", async () => {
    const source = script("choose\n    + Go <b>far</b> now\n      Done.\n  end");
    const { menu, echo } = await renderedChoiceBeats(source);
    const menuText = (menu.beat.choices ?? []).length;
    expect(menuText).toBeGreaterThan(0);
    const shown = Object.keys(menu.beat.text ?? {}).flatMap((target) => runs(menu.beat, target));
    expect(shown).toContainEqual({ text: "far", classes: BOLD });
    expect(runs(echo.beat, "action")).toEqual([
      { text: "Go " },
      { text: "far", classes: BOLD },
      { text: " now" },
    ]);
  });
});

describe("a tag before a continuation's parenthetical (#2145)", () => {
  test("the parenthetical keeps its tag and routes to speakerparen when configured", async () => {
    const fallback = `override config.interpreter {\n  fallbacks = { layer = "portrait", channel = "sound", text = "speakerparen" }\n}\noverride typewriter.speakerparen {\n  prefix = "("\n  suffix = ")"\n}\n`;
    const [, second] = await renderedBeats(
      script("HERO:\n    Quiet .. >\n    .. <p=2>(louder)\n    now!", fallback),
      2,
    );
    const written = (second!.beat.writes?.["speakerparen"] ?? []).map((e) => e.text ?? "").join("");
    const text = (target: string) => second!(target).map((cell) => cell.char).join("");
    expect(written).toBe("(louder)");
    expect(text("dialogue")).toBe("Quiet \nnow!");
  });
});

describe("an unknown tag is removed from the player's text (#2145)", () => {
  test("<b2> in a story line is absent", async () => {
    expect(await actionRuns("A <b2>word</b2> here.")).toEqual([{ text: "A word here." }]);
  });

  test("a tag written with an equals sign is an unknown tag", async () => {
    expect(await actionRuns("A <speed=0.5>word here.")).toEqual([{ text: "A word here." }]);
  });
});

describe("a tag inside an inserted story-text value acts where the value lands (#2145, I-3276)", () => {
  test("{whisper}Come closer. with whisper = <speed=0.6> types the line slower to its end", async () => {
    const after = (beat: Instructions) =>
      (beat.text?.["dialogue"] ?? []).map((event) => event.after ?? 0);
    const slowed = after(await spokenBeatWith("{whisper}Come closer"));
    const plain = after(await spokenBeatWith("Come closer"));
    expect(slowed.length).toBe(plain.length);
    expect(plain.at(-1)).toBeGreaterThan(0);
    expect(slowed.at(-1)! / plain.at(-1)!).toBeCloseTo(1 / 0.6);
  });

  test("Everyone calls you {nickname} around here. with nickname = <b>Ace renders Ace around here. in bold", async () => {
    expect(await actionRuns("Everyone calls you {nickname} around here.", VALUES)).toEqual([
      { text: "Everyone calls you " },
      { text: "Ace around here.", classes: BOLD },
    ]);
  });
});

async function spokenBeatWith(line: string): Promise<Instructions> {
  const h = createHarness(`${MIA}\n${VALUES}\nscene start\n  MIA:\n    ${line}\nend\n`, 0);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  h.game.destroy();
  return beat!;
}

describe("a tag's style split inside zero-delay text adds no pause, tone or beep (#2145)", () => {
  const timing = (beat: Instructions) => ({
    end: beat.end,
    audio: beat.audio,
    speech: beat.speech,
  });

  test.each([
    ["a look tag", "<speed=0>Hello <b>there</b> my friend"],
    ["a look tag with a value", "<speed=0>Hello <color=red>there</color> my friend"],
    ["an unknown tag", "<speed=0>Hello <b2>there</b2> my friend"],
  ])("%s on a spoken line shown at once", async (_label, tagged) => {
    expect(timing(await spokenBeat(tagged))).toEqual(
      timing(await spokenBeat("<speed=0>Hello there my friend")),
    );
  });

  test("a look tag on a narration line with no letter pause", async () => {
    const zero = "override typewriter.action {\n  letter_pause = 0\n}\n";
    const beatOf = async (body: string) =>
      (await renderedBeat(script(body, `${zero}store x = "plain"\n`))).beat;
    const tagged = await beatOf("Hello <b>there</b> my <i>good</i> friend");
    const plain = await beatOf("Hello there my good friend");
    expect(timing(tagged)).toEqual(timing(plain));
  }, 60000);
});
