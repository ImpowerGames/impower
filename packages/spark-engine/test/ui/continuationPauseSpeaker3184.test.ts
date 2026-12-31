import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFINITIONS = `define character.ada {
  name = "ADA"
}

replace layout main {
  speakername #clear { text }
  content #kind=dialogue #speaker=ada #clear { text }
}`;

const readText = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("").trim();

const ADA = { name: "ADA", parenthetical: "", character: "ada" };

describe("a continuation's later beat after a pause keeps its speaker in continuous play (#3184)", () => {
  test.each([
    ["a pause", "  ADA [angry]: First. .. >\n  .. again > Later. >"],
    ["a double pause", "  ADA [angry]: First. .. >>\n  .. again > Later. >"],
  ])("after %s the third beat is ADA's", async (_label, body) => {
    const harness = createHarness(`${DEFINITIONS}\n\nscene start\n${body}\nend\n`);
    await harness.ready;
    expect(harness.errors).toEqual([]);
    harness.jumpToFlow("start");
    const beats = Array.from({ length: 3 }, () => harness.nextBeat());
    expect(beats.map((beat) => readText(beat, "dialogue"))).toEqual([
      "First.",
      "First. again",
      "Later.",
    ]);
    expect(readText(beats[2], "action")).toBe("");
    expect(beats.map((beat) => beat?.speaker)).toEqual([ADA, ADA, ADA]);
    expect(beats.map((beat) => beat?.variant)).toEqual(["angry", "angry", "angry"]);
  });

  test.each([
    ["without a pause", "  ADA [angry]: First. -> later"],
    ["after a pause", "  ADA [angry]: First. .. > -> later"],
  ])("a continuation reached by a divert %s keeps ADA on its later beat", async (_label, start) => {
    const harness = createHarness(
      `${DEFINITIONS}\n\nscene start\n${start}\nend\n\nscene later\n  .. again > Later. >\nend\n`,
    );
    await harness.ready;
    expect(harness.errors).toEqual([]);
    harness.jumpToFlow("start");
    const beats = Array.from({ length: 3 }, () => harness.nextBeat());
    const later = beats.find((beat) => readText(beat, "dialogue") === "Later.");
    expect(later?.speaker).toEqual(ADA);
    expect(later?.variant).toBe("angry");
  });
});
