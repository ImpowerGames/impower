import { describe, expect, test } from "vitest";
import {
  compileUI,
  createHarness,
  flushMicrotasks,
} from "./harness/uiTestHarness";

const LAYOUT = `replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

const beatText = (beat: any, target: string): string =>
  (beat?.text?.[target] ?? []).map((e: any) => e.text ?? "").join("");

const writtenText = (harness: any, target: string): string => {
  const msg = harness
    .snapshotFiltered("ui/write-text")
    .find((m: any) => m.params?.target === target) as any;
  return (msg?.params?.instructions ?? [])
    .map((i: any) => i.text ?? "")
    .join("");
};

describe("character name in dialogue", () => {
  test("a defined character's `name` renders as the speaker name (not the cue)", async () => {
    const story = `define character.KING {
  name = "King Arthur"
}

${LAYOUT}


scene start
  KING: Hail!
end
`;
    const harness = createHarness(story);
    await harness.ready;
    harness.jumpToFlow("start");
    const beat = harness.nextBeat();

    expect(beatText(beat, "speakername")).toBe("King Arthur");
    expect(beatText(beat, "speakername")).not.toBe("KING");
    expect(beatText(beat, "dialogue")).toBe("Hail!");

    harness.reset();
    await harness.display(beat!, true);
    await flushMicrotasks();
    expect(writtenText(harness, "speakername")).toBe("King Arthur");
  });

  test("falls back to the cue text for an undefined character", async () => {
    const story = `${LAYOUT}


scene start
  GUARD: Halt!
end
`;
    const harness = createHarness(story);
    await harness.ready;
    harness.jumpToFlow("start");
    const beat = harness.nextBeat();

    expect(beatText(beat, "speakername")).toBe("GUARD");
    expect(beatText(beat, "dialogue")).toBe("Halt!");
  });

  test("a defined character with no `name` falls back to the cue (not blank)", async () => {
    const story = `define character.GUARD {
  color = red
}

${LAYOUT}


scene start
  GUARD: Halt!
end
`;
    const harness = createHarness(story);
    await harness.ready;
    harness.jumpToFlow("start");
    const beat = harness.nextBeat();

    expect(beatText(beat, "speakername")).toBe("GUARD");
    expect(beatText(beat, "dialogue")).toBe("Halt!");
  });

  test("recompiling in place (live edit) refreshes the resolved name", async () => {
    const withName = `define character.KING {
  name = "King Arthur"
}

${LAYOUT}


scene start
  KING: Hail!
end
`;
    const withoutName = `define character.KING {
}

${LAYOUT}


scene start
  KING: Hail!
end
`;
    const harness = createHarness(withName);
    await harness.ready;
    harness.jumpToFlow("start");
    expect(beatText(harness.nextBeat(), "speakername")).toBe("King Arthur");

    const { program } = compileUI(withoutName);
    harness.game.updateProgram(program as any);
    harness.jumpToFlow("start");
    expect(beatText(harness.nextBeat(), "speakername")).toBe("KING");
  });
});
