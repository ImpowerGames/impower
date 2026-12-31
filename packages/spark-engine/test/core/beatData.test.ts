import { describe, expect, it } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { compileSrc } from "../harness/startingValuesGame";
import { gameUnderTest } from "../harness/gameUnderTest";

const SOURCE = `define character.HERO {
  name = "Hero"
}

replace layout main {
  content #kind=title #clear {
    text
  }
  content #kind=heading #clear {
    text
  }
  content #kind=transitional #clear {
    text
  }
  content #kind=action #clear {
    text
  }
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
  choice.0 #clear {
    text
  }
  choice.1 #clear {
    text
  }
  choice.2 #clear {
    text
  }
}

-> start

scene start
  ^: The Long Night
  $: INT. HALL - NIGHT
  The hall is quiet.
  HERO (softly): Who goes there?
  %: CUT TO:
  choose
    + label a
      A friend
      Welcome.
      -> DONE
    + label b
      A stranger
      Leave.
      -> DONE
    + label c
      Nobody
      Pass.
      -> DONE
  end
end
`;

const LINES = SOURCE.split("\n");

const lineOf = (text: string): number => {
  const line = LINES.findIndex((l) => l.includes(text));
  expect(line).toBeGreaterThan(0);
  return line;
};

const playedBeats = (source = SOURCE): Instructions[] => {
  const { program } = compileSrc(source);
  const game = gameUnderTest({
    program: program as any,
    now: () => 0,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any) as any;
  const beats: Instructions[] = [];
  const flush = game.module.interpreter.flush.bind(game.module.interpreter);
  game.module.interpreter.flush = () => {
    const beat = flush();
    if (beat) beats.push(beat);
    return beat;
  };
  game.start();
  for (let i = 0; i < 6; i += 1) {
    game.clickedToContinue();
  }
  return beats;
};

const describedBy = (beat: Instructions | undefined) => ({
  kind: beat?.kind,
  speaker: beat?.speaker,
  options: beat?.options,
  line: beat?.source?.[1],
});

describe("the beat as data (#1988)", () => {
  const beats = playedBeats();
  const beatWith = (target: string) =>
    beats.find((beat) => beat.text?.[target]);

  it("plays one beat per line of the fixture", () => {
    expect(beats.map((beat) => Object.keys(beat.text ?? {}))).toEqual([
      ["title"],
      ["heading"],
      ["action"],
      ["dialogue", "speakerparen", "speakername"],
      ["transitional"],
      ["choice 0", "choice 1", "choice 2"],
    ]);
  });

  it("describes a narration line", () => {
    expect(describedBy(beatWith("action"))).toEqual({
      kind: "action",
      speaker: undefined,
      options: undefined,
      line: lineOf("The hall is quiet."),
    });
  });

  it("describes a dialogue line with a parenthetical, naming its speaker", () => {
    expect(describedBy(beatWith("dialogue"))).toEqual({
      kind: "dialogue",
      speaker: { name: "Hero", parenthetical: "softly", character: "HERO" },
      options: undefined,
      line: lineOf("Who goes there?"),
    });
  });

  it("describes a title", () => {
    expect(describedBy(beatWith("title"))).toEqual({
      kind: "title",
      speaker: undefined,
      options: undefined,
      line: lineOf("The Long Night"),
    });
  });

  it("describes a heading", () => {
    expect(describedBy(beatWith("heading"))).toEqual({
      kind: "heading",
      speaker: undefined,
      options: undefined,
      line: lineOf("INT. HALL - NIGHT"),
    });
  });

  it("describes a transition", () => {
    expect(describedBy(beatWith("transitional"))).toEqual({
      kind: "transition",
      speaker: undefined,
      options: undefined,
      line: lineOf("CUT TO:"),
    });
  });

  it("describes a choice menu of three options, in order beside their targets", () => {
    const menu = beatWith("choice 0");
    expect(describedBy(menu)).toEqual({
      kind: "choice",
      speaker: undefined,
      options: ["A friend", "A stranger", "Nobody"],
      line: lineOf("choose"),
    });
    expect(menu?.choices).toEqual(["choice 0", "choice 1", "choice 2"]);
  });

  it("gives a beat the script location of the line's body", () => {
    const line = lineOf("Who goes there?");
    const text = LINES[line]!;
    expect(beatWith("dialogue")?.source).toEqual([
      0,
      line,
      text.indexOf(": ") + 1,
      line,
      text.length,
    ]);
  });
});

const MENU_AFTER_PICTURE = `define image.BG {
  src = "https://example.com/bg.png"
}

replace layout stage {
  backdrop #clear {
    image
  }
}
replace layout main {
  choice.0 #clear {
    text
  }
  choice.1 #clear {
    text
  }
}

-> start

scene start
  [[show backdrop BG]]
  choose
    + label a
      Stay
      -> DONE
    + label b
      Go
      -> DONE
  end
end
`;

describe("a choice menu after a line with only a picture (#1988)", () => {
  it("is a choice beat located at the menu, since it has no line of its own", () => {
    const lines = MENU_AFTER_PICTURE.split("\n");
    const menu = playedBeats(MENU_AFTER_PICTURE).find((beat) => beat.choices);
    expect(menu?.image?.["backdrop"]).toBeDefined();
    expect(menu?.kind).toBe("choice");
    expect(menu?.speaker).toBeUndefined();
    expect(menu?.options).toEqual(["Stay", "Go"]);
    expect(menu?.source?.[1]).toBe(lines.indexOf("  choose"));
  });
});
