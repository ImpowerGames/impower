import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import {
  hasVisiblePairText,
  parsePairParts,
  wrapInnerPair,
} from "../../src/game/modules/interpreter/parse/storyLineTokens";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SCREEN = `layout main {
  action #clear {
    text
  }
}

define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}
`;

async function runFirstBeat(source: string) {
  const harness = createHarness(source);
  if (harness.errors.length > 0) {
    harness.game.destroy();
    throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
  }
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beat = harness.nextBeat()!;
  await harness.display(beat, true);
  await flushMicrotasks();
  harness.game.destroy();
  return beat;
}

describe("inline effect tags in story text (#3242)", () => {
  test("A <wobble>bc</wobble> d gives b and c wobble at 0 and 1, no other letter an effect, and strips the tags", async () => {
    const beat = await runFirstBeat(`${SCREEN}
scene start
  A <wobble>bc</wobble> d
end
`);
    const chars = (beat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(chars.map((e) => e.text).join("")).toBe("A bc d");
    expect(chars[0]!.effects).toBeUndefined();
    expect(chars[1]!.effects).toBeUndefined();
    expect(chars[2]).toMatchObject({ text: "b", effects: [{ name: "wobble", index: 0 }] });
    expect(chars[3]).toMatchObject({ text: "c", effects: [{ name: "wobble", index: 1 }] });
    expect(chars[4]!.effects).toBeUndefined();
    expect(chars[5]!.effects).toBeUndefined();
  });

  test("unclosed tag reaches end of text, nested tags preserve order, ~~ inside tag gives both, and tag in inserted value plays", async () => {
    const openBeat = await runFirstBeat(`${SCREEN}
scene start
  A <wobble>bc
end
`);
    const openChars = (openBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(openChars.map((e) => e.text).join("")).toBe("A bc");
    expect(openChars[2]).toMatchObject({ text: "b", effects: [{ name: "wobble", index: 0 }] });
    expect(openChars[3]).toMatchObject({ text: "c", effects: [{ name: "wobble", index: 1 }] });

    const nestedBeat = await runFirstBeat(`${SCREEN}
scene start
  <wobble><rainbow>x</rainbow></wobble>
end
`);
    const nestedChars = (nestedBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(nestedChars).toHaveLength(1);
    expect(nestedChars[0]).toMatchObject({
      text: "x",
      effects: [
        { name: "wobble", index: 0 },
        { name: "rainbow", index: 0 },
      ],
    });

    const markInsideBeat = await runFirstBeat(`${SCREEN}
scene start
  <wobble>a ~~b~~</wobble>
end
`);
    const markChars = (markInsideBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(markChars.map((e) => e.text).join("")).toBe("a b");
    expect(markChars[0]).toMatchObject({ text: "a", effects: [{ name: "wobble", index: 0 }] });
    expect(markChars[1]).toMatchObject({ text: " ", effects: [{ name: "wobble", index: 1 }] });
    expect(markChars[2]).toMatchObject({
      text: "b",
      effects: [
        { name: "wobble", index: 2 },
        { name: "wavy", index: 0 },
      ],
    });

    const insertedBeat = await runFirstBeat(`${SCREEN}
scene start
  & local msg = @\`<wobble>hi</wobble>\`
  Say {msg}!
end
`);
    const insertedChars = (insertedBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(insertedChars.map((e) => e.text).join("")).toBe("Say hi!");
    expect(insertedChars[4]).toMatchObject({ text: "h", effects: [{ name: "wobble", index: 0 }] });
    expect(insertedChars[5]).toMatchObject({ text: "i", effects: [{ name: "wobble", index: 1 }] });
    expect(insertedChars[6]!.effects).toBeUndefined();
  });

  test("<wobble=2> still plays wobble without the value, and built-in <mark> wins over texteffect mark", async () => {
    const valBeat = await runFirstBeat(`${SCREEN}
scene start
  <wobble=2>hi</wobble>
end
`);
    const valChars = (valBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(valChars.map((e) => e.text).join("")).toBe("hi");
    expect(valChars[0]).toMatchObject({ text: "h", effects: [{ name: "wobble", index: 0 }] });
    expect(valChars[1]).toMatchObject({ text: "i", effects: [{ name: "wobble", index: 1 }] });

    const extraBeat = await runFirstBeat(`${SCREEN}
scene start
  <wobble extra>hi</wobble extra>
end
`);
    const extraChars = (extraBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(extraChars.map((e) => e.text).join("")).toBe("hi");
    expect(extraChars[0]).toMatchObject({ text: "h", effects: [{ name: "wobble", index: 0 }] });
    expect(extraChars[1]).toMatchObject({ text: "i", effects: [{ name: "wobble", index: 1 }] });

    const clashBeat = await runFirstBeat(`${SCREEN}
define texteffect.mark {
  keyframes {
    { rotate = "6deg" }
  }
  timing { duration = 0.5, iterations = "infinite" }
}

scene start
  <mark=#ff0000>hi</mark>
end
`);
    const clashChars = (clashBeat.text?.["action"] ?? []).filter((e) => e.text !== "\n");
    expect(clashChars.map((e) => e.text).join("")).toBe("hi");
    expect(clashChars[0]!.effects).toBeUndefined();
    expect(clashChars[0]!.style?.["background-color"]).toBe("#ff0000");
  });

  test("wrapInnerPair compiles and auto-closes custom effect tags in inner typewriter pairs", () => {
    const effectNames = new Set(["wobble"]);
    const wrapped = wrapInnerPair(
      [{ kind: "text", text: "hi " }],
      { typewriter: "alt", prefix: "<wobble>", suffix: "" },
      effectNames,
    );
    expect(wrapped).toEqual([
      { kind: "tag", tag: { name: "wobble" } },
      { kind: "text", text: "hi" },
      { kind: "tag", tag: { name: "wobble", closes: true } },
      { kind: "text", text: " " },
    ]);
    expect(hasVisiblePairText(parsePairParts("</wobble>", effectNames))).toBe(false);
  });

  test("tag-only custom effect suffix emits no extra closing beat on untaken extension", async () => {
    const harness = createHarness(`${SCREEN}
define typewriter.action {
  prefix = "<wobble>"
  suffix = "</wobble>"
}

scene start
  First.. >
  Second.
end
`);
    if (harness.errors.length > 0) {
      harness.game.destroy();
      throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
    }
    await harness.ready;
    harness.jumpToFlow("start");
    const first = harness.nextBeat()!;
    const second = harness.nextBeat()!;
    const third = harness.nextBeat();
    harness.game.destroy();
    expect((first.text?.["action"] ?? []).map((e) => e.text).join("")).toBe("First");
    expect((second.text?.["action"] ?? []).map((e) => e.text).join("")).toBe("Second.");
    expect(third).toBeUndefined();
  });

  test("screenplay printed text omits opening and closing effect tags", () => {
    const spans = new ScreenplayTypesetter().compose(
      new ScreenplayParser().parse("scene start\n  A <wobble>bc</wobble> and <rainbow>hi</rainbow> d.\nend\n"),
    );
    const printed = spans
      .flatMap((span) => ("lines" in span ? span.lines : []))
      .map((line) => line.content.map((run) => run.text).join(""))
      .join("\n");
    expect(printed).toContain("A bc and hi d.");
    expect(printed).not.toContain("<wobble>");
    expect(printed).not.toContain("</wobble>");
    expect(printed).not.toContain("<rainbow>");
    expect(printed).not.toContain("</rainbow>");
  });
});
