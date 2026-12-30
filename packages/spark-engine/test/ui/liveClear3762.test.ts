import { describe, expect, test } from "vitest";
import { ErrorType } from "../../src/game/core/enums/ErrorType";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import type { StreamState } from "../../src/game/modules/ui/types/StreamState";
import { drawnElements } from "./harness/drawnElements";
import { finishThenPress } from "./harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "./harness/storyWays";
import { MAIN_URI } from "./harness/uiTestHarness";

const PICTURES = ["mia@happy", "sam@calm", "sky", "sea"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const { started, playTo, played, previewed, everyWay } = storyWays({ assets: PICTURES as never });

const HEAD = `store flag = true
store other = false
store list = {1, 2, 3}
store cards = {}
store card = nil

function let_go()
  flag = true
end

function raise()
  error("no flag")
end

store mute = setmetatable({}, { __tostring = raise })

function break_it()
  other = true
end

function fix()
  other = false
end

define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}
`;

const story = (layouts: string, lines: string) => `${HEAD}
${layouts}
scene start
${`[[open stage_ui]]\n${lines.trim()}`
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const drawn =
  (...targets: string[]) =>
  (h: Harness) => {
    const read = drawnElements(h);
    return Object.fromEntries(targets.map((target) => [target, read(target)]));
  };

const notices = (h: Harness): any[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => message.params);

const entries = (h: Harness): string[] =>
  ((h.game.module.ui.state.streams?.["stage_ui/0"] as StreamState | undefined)?.entries ?? []).map((entry) =>
    (entry.text?.["dialogue"] ?? []).map(({ text }) => text).join(""),
  );

const castPictures = (h: Harness): Record<string, string[]> =>
  Object.fromEntries(
    ((h.game.module.ui.casts as any).entries("stage_ui") as CastEntry[]).map((entry) => {
      const last = (entry.image?.["portrait"] ?? []).at(-1);
      const gone = entry.emptied?.includes("image|portrait") || (entry as any).places?.["image|portrait"]?.length > 0;
      return [entry.speaker, !gone && last?.control === "show" ? (last.assets ?? []) : []];
    }),
  );

async function follow(h: Harness, line: string) {
  for (let i = 0; i < 400 && shownLine(h) !== line; i += 1) {
    h.game.update({ deltaMS: 50 } as never);
    await settle(h);
  }
  expect(shownLine(h)).toBe(line);
  await settle(h);
}

describe("`#clear={…}` on an element follows a story variable (I-3762)", () => {
  const TEXT = `layout stage_ui {
  content #kind=action #clear={flag} { text }
  content #kind=dialogue #clear { text }
}
`;

  test("an action's text is gone at the next line while the variable is true, and stays once it is false", async () => {
    const h = await started(
      story(
        TEXT,
        `Rain falls.
         MIA: One.
         flag = false
         The wind rises.
         MIA: Two.
         flag = true
         MIA: Three.
         flag = nil
         The storm ends.
         MIA: Four.`,
      ),
    );
    const read = drawn("action", "dialogue");
    expect(read(h)).toEqual({ action: ["Rain falls."], dialogue: [""] });
    expect(read(await playTo(h, "One."))).toEqual({ action: [""], dialogue: ["One."] });
    expect(read(await playTo(h, "The wind rises."))).toEqual({ action: ["The wind rises."], dialogue: [""] });
    expect(read(await playTo(h, "Two."))).toEqual({ action: ["The wind rises."], dialogue: ["Two."] });
    expect(read(await playTo(h, "Three."))).toEqual({ action: [""], dialogue: ["Three."] });
    await playTo(h, "The storm ends.");
    expect(read(await playTo(h, "Four."))).toEqual({ action: ["The storm ends."], dialogue: ["Four."] });
    expect(notices(h)).toEqual([]);
  });

  const PICTURE = `layout stage_ui {
  photo #clear={flag} { image }
  content #kind=dialogue #clear { text }
}
`;

  test("a picture follows it the same way", async () => {
    const h = await started(
      story(
        PICTURE,
        `[[show photo sky]]
         MIA: One.
         MIA: Two.
         flag = false
         [[show photo sea]]
         MIA: Three.
         MIA: Four.
         flag = true
         MIA: Five.`,
      ),
    );
    const read = drawn("photo");
    expect(read(h)).toEqual({ photo: ["sky"] });
    expect(read(await playTo(h, "Two."))).toEqual({ photo: [""] });
    expect(read(await playTo(h, "Three."))).toEqual({ photo: ["sea"] });
    expect(read(await playTo(h, "Four."))).toEqual({ photo: ["sea"] });
    expect(read(await playTo(h, "Five."))).toEqual({ photo: [""] });
  });

  test("content already emptied stays emptied when the variable changes", async () => {
    const source = story(TEXT, "Rain falls.\nMIA: One.\nflag = false\nMIA: Two.\nMIA: Three.");
    const read = drawn("action", "dialogue");
    expect((await everyWay(source, "Two.", "Three.", read)).play).toEqual({ action: [""], dialogue: ["Two."] });
  });

  test.each([
    ["Two.", "Three.", ["The wind rises."], [""]],
    ["Three.", "Four.", [""], [""]],
  ])("at `%s` a step back, a load and the preview show what play shows, for text", async (line, last, at, on) => {
    const source = story(
      TEXT,
      `flag = false
       The wind rises.
       MIA: One.
       MIA: Two.
       flag = true
       MIA: Three.
       flag = false
       MIA: Four.`,
    );
    const { play, after } = await everyWay(source, line, last, drawn("action", "dialogue"));
    expect(play).toEqual({ action: at, dialogue: [line] });
    expect(after).toEqual({ action: on, dialogue: [last] });
  });

  test.each([
    ["Two.", "Three.", ["sky"], [""]],
    ["Three.", "Four.", [""], [""]],
  ])("at `%s` a step back, a load and the preview show what play shows, for a picture", async (line, last, at, on) => {
    const source = story(
      PICTURE,
      `flag = false
       [[show photo sky]]
       MIA: One.
       MIA: Two.
       flag = true
       MIA: Three.
       flag = false
       MIA: Four.`,
    );
    const { play, after } = await everyWay(source, line, last, drawn("photo"));
    expect(play).toEqual({ photo: at });
    expect(after).toEqual({ photo: on });
  });

  test("a value written inside quotes sets the prop", async () => {
    const source = story(TEXT.replace("{flag}", '"{flag}"'), "Rain falls.\nMIA: One.\nflag = false\nWind.\nMIA: Two.");
    const h = await played(source, "One.");
    expect(drawn("action")(h)).toEqual({ action: [""] });
    expect(drawn("action")(await playTo(h, "Two."))).toEqual({ action: ["Wind."] });
    expect(notices(h)).toEqual([]);
  });

  test("a game started again reads the variable again", async () => {
    const h = await played(story(TEXT, "Rain falls.\nMIA: One.\nflag = false\nWind.\nMIA: Two."), "Two.");
    h.game.reset();
    await h.reconnect();
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    expect(drawn("action")(await playTo(h, "One."))).toEqual({ action: [""] });
  });
});

describe("elements of one name each follow their own value (I-3762)", () => {
  const layouts = (tag: string, body: string, kind = "") => `layout stage_ui {
  ${tag}.left${kind} #clear={flag} ${body}
  ${tag}.right${kind} #clear={other} ${body}
  ${tag}.fixed${kind} ${body}
  ${tag}.brief${kind} #clear ${body}
  content #kind=dialogue #clear { text }
}
`;

  const LINES = `MIA: Two.
    MIA: Three.
    flag = false
    other = true
    MIA: Four.
    MIA: Five.`;

  test.each([
    ["Two.", "Three.", ["", "Rain.", "Rain.", ""], ["", "Rain.", "Rain.", ""]],
    ["Three.", "Four.", ["", "Rain.", "Rain.", ""], ["", "", "Rain.", ""]],
    ["Four.", "Five.", ["", "", "Rain.", ""], ["", "", "Rain.", ""]],
  ])("text at `%s`", async (line, last, at, on) => {
    const source = story(layouts("content", "{ text }", " #kind=action"), `Rain.\n${LINES}`);
    const { play, after } = await everyWay(source, line, last, drawn("action"));
    expect([play, after]).toEqual([{ action: at }, { action: on }]);
  });

  test.each([
    ["Two.", "Three.", ["", "sky", "sky", ""], ["", "sky", "sky", ""]],
    ["Three.", "Four.", ["", "sky", "sky", ""], ["", "", "sky", ""]],
    ["Four.", "Five.", ["", "", "sky", ""], ["", "", "sky", ""]],
  ])("a picture at `%s`", async (line, last, at, on) => {
    const source = story(layouts("photo", "{ image }"), `[[show photo sky]]\nMIA: One.\n${LINES}`);
    const { play, after } = await everyWay(source, line, last, drawn("photo"));
    expect([play, after]).toEqual([{ photo: at }, { photo: on }]);
  });
});

describe("a value that never changes gives what the written mark gives (I-3762)", () => {
  const WRITTEN = { true: "#clear", false: "" };

  const LIMITED = (clear: string) => `layout stage_ui {
  content.left #kind=dialogue #speaker=MIA ${clear} { text }
  content.right #kind=dialogue #speaker=SAM ${clear} { text }
  content #kind=action #clear { text }
}
`;

  const MIXED = (clear: string) => `layout stage_ui {
  photo ${clear} { image }
  talkbox {
    speakername ${clear} { text }
    content #kind=action ${clear} { text }
    content #kind=dialogue ${clear} { text }
  }
}
`;

  const BESIDE = (clear: string) => `layout stage_ui {
  photo.brief ${clear} { image }
  photo.kept { image }
  content.brief #kind=action ${clear} { text }
  content.kept #kind=action { text }
  content #kind=dialogue ${clear} { text }
}
`;

  const CARRIED = `Rain falls.
    [[show photo sky]]
    MIA: One.
    SAM: Two.
    [[animate photo with shake]]
    MIA: Three.
    SAM:
      Four. >
      Five.
    MIA: Six.`;

  const LINES = `Rain falls.
    [[show photo sky]]
    MIA: One.
    SAM: Two.
    The wind rises.
    MIA:
      [[show photo sea]]
      Three.
    SAM: Four.
    SAM: Five.`;

  test.each([
    ["limited to a speaker", LIMITED, LINES, ["dialogue", "action"], [["Two.", "The wind rises."], ["Four.", "Five."]]],
    ["in a text box", MIXED, LINES, ["photo", "speakername", "action", "dialogue"], [["Two.", "The wind rises."], ["Three.", "Four."]]],
    ["beside unmarked ones, across an animation and a break", BESIDE, CARRIED, ["photo", "action", "dialogue"], [["Two.", "Three."], ["Three.", "Four."], ["Five.", "Six."]]],
  ] as const)("on elements %s", async (_name, layouts, lines, targets, pairs) => {
    for (const value of ["true", "false"] as const) {
      const live = story(layouts(`#clear={flag}`), `flag = ${value}\n${lines}`);
      const written = story(layouts(WRITTEN[value]), `flag = ${value}\n${lines}`);
      const read = drawn(...targets);
      for (const [line, last] of pairs) {
        expect(await everyWay(live, line, last, read)).toEqual(await everyWay(written, line, last, read));
      }
    }
  });
});

describe("a picture that was emptied while its value was true (I-3762)", () => {
  test("stays empty when a later line only animates it, once the value is false", async () => {
    const source = story(
      `layout stage_ui {
  photo.brief #clear={flag} { image }
  photo.kept { image }
  photo.line #clear { image }
  content #kind=dialogue #clear { text }
}
`,
      `[[show photo sky]]
       MIA: One.
       MIA: Two.
       flag = false
       [[animate photo with shake]]
       MIA: Three.
       MIA: Four.`,
    );
    const read = (h: Harness) => drawn("photo")(h)["photo"]!.slice(0, 2);
    expect(await everyWay(source, "Three.", "Four.", read)).toEqual({ play: ["", "sky"], after: ["", "sky"] });
  });
});

describe("an element limited to a speaker follows its value (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  content.left #kind=dialogue #speaker=MIA #clear={flag} { text }
  content.right #kind=dialogue #speaker=SAM { text }
  content #kind=action #clear { text }
}
`;

  test("a speaker's line stays while the variable is false, and an emptied one does not come back", async () => {
    const source = story(
      LAYOUTS,
      `flag = false
       MIA: One.
       SAM: Two.
       flag = true
       SAM: Three.
       flag = false
       SAM: Four.
       SAM: Five.`,
    );
    const read = drawn("dialogue");
    const at = async (line: string, last: string) => (await everyWay(source, line, last, read)).play;
    expect(await at("Two.", "Three.")).toEqual({ dialogue: ["One.", "Two."] });
    expect(await at("Three.", "Four.")).toEqual({ dialogue: ["", "Three."] });
    expect(await at("Four.", "Five.")).toEqual({ dialogue: ["", "Four."] });
  });
});

describe("a stream with `#clear={…}` (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  stream #clear={flag} {
    template #kind=dialogue { text }
  }
  content #kind=action #clear { text }
}
`;

  const source = story(
    LAYOUTS,
    `flag = false
     MIA: One.
     SAM: Two.
     Rain falls.
     flag = true
     MIA: Three.
     The wind rises.
     flag = false
     The storm ends.`,
  );

  test("keeps its entries, or empties, at a line that goes elsewhere as the variable says at that line", async () => {
    const h = await played(source, "Two.");
    expect(entries(h)).toEqual(["One.", "Two."]);
    expect(entries(await playTo(h, "Rain falls."))).toEqual(["One.", "Two."]);
    expect(entries(await playTo(h, "Three."))).toEqual(["One.", "Two.", "Three."]);
    expect(entries(await playTo(h, "The wind rises."))).toEqual([]);
    expect(entries(await playTo(h, "The storm ends."))).toEqual([]);
    expect(notices(h)).toEqual([]);
  });

  test("shows the same after a step back, a load and in the preview", async () => {
    expect((await everyWay(source, "Rain falls.", "The wind rises.", entries)).play).toEqual(["One.", "Two."]);
    expect((await everyWay(source, "The wind rises.", "The storm ends.", entries)).play).toEqual([]);
  });
});

describe("a picture in a cast's template with `#clear={…}` (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  playfield {
    cast {
      template.actor {
        portrait #clear={flag} { image }
      }
    }
  }
  content #kind=dialogue #clear { text }
  content #kind=action #clear { text }
}
`;

  const source = story(
    LAYOUTS,
    `flag = false
     [[mia@happy]]
     MIA: One.
     [[sam@calm]]
     SAM: Two.
     The room is quiet.
     flag = true
     The clock ticks.
     flag = false
     [[mia@happy]]
     MIA: Three.
     Nobody speaks.`,
  );

  test("stays while the variable is false and leaves at the next line while it is true", async () => {
    const h = await played(source, "The room is quiet.");
    expect(castPictures(h)).toEqual({ mia: ["mia@happy"], sam: ["sam@calm"] });
    expect(Object.values(castPictures(await playTo(h, "The clock ticks."))).flat()).toEqual([]);
    expect(Object.values(castPictures(await playTo(h, "Nobody speaks."))).flat()).toEqual(["mia@happy"]);
    expect(notices(h)).toEqual([]);
  });

  test("shows the same after a step back, a load and in the preview", async () => {
    const pictures = (h: Harness) => Object.values(castPictures(h)).flat();
    expect((await everyWay(source, "The room is quiet.", "The clock ticks.", pictures)).play).toEqual([
      "mia@happy",
      "sam@calm",
    ]);
    expect((await everyWay(source, "The clock ticks.", "Nobody speaks.", pictures)).play).toEqual([]);
  });
});

describe("the value is read where the element stands (I-3762)", () => {
  const LINES = `Rain falls.
    MIA: One.
    flag = false
    The wind rises.
    MIA: Two.
    flag = true
    MIA: Three.`;

  test("inside a component it reads the component's parameter, in play and in the preview", async () => {
    const layouts = `component note(brief) {
  content #kind=action #clear={brief} { text }
}
layout stage_ui {
  note(flag)
  content #kind=dialogue #clear { text }
}
`;
    const source = story(layouts, LINES);
    expect(await everyWay(source, "One.", "The wind rises.", drawn("action"))).toEqual({
      play: { action: [""] },
      after: { action: ["The wind rises."] },
    });
    expect(await everyWay(source, "Two.", "Three.", drawn("action"))).toEqual({
      play: { action: ["The wind rises."] },
      after: { action: [""] },
    });
  });

  test("in an outer layout's own body it follows the variable, in play and in the preview", async () => {
    const layouts = `layout desk {
  photo #clear={flag} { image }
  content #kind=action #clear={flag} { text }
  slot { stage_ui }
}
layout stage_ui {
  content #kind=dialogue #clear { text }
}
`;
    const source = story(layouts, `[[show photo sky]]\n${LINES}`).replace("[[open stage_ui]]", "[[open desk]]");
    const read = drawn("action", "photo");
    expect(await everyWay(source, "One.", "The wind rises.", read)).toEqual({
      play: { action: [""], photo: [""] },
      after: { action: ["The wind rises."], photo: [""] },
    });
    expect(await everyWay(source.replace("The wind rises.", "[[show photo sea]]\n  The wind rises."), "Two.", "Three.", read)).toEqual({
      play: { action: ["The wind rises."], photo: ["sea"] },
      after: { action: [""], photo: [""] },
    });
  });

  test("inside a `for` body each pass reads its own loop variable, in play and in the preview", async () => {
    const layouts = `layout stage_ui {
  for n in list do
    content #kind=action #clear={flag == (n == 2)} { text }
    photo #clear={flag == (n == 2)} { image }
  end
  content #kind=dialogue #clear { text }
}
`;
    const source = story(
      layouts,
      `[[show photo sky]]
       Rain falls.
       MIA: One.
       MIA: Two.
       flag = false
       MIA: Three.
       MIA: Four.`,
    );
    const read = drawn("action", "photo");
    expect(await everyWay(source, "Two.", "Three.", read)).toEqual({
      play: { action: ["Rain falls.", "", "Rain falls."], photo: ["sky", "", "sky"] },
      after: { action: ["", "", ""], photo: ["", "", ""] },
    });
    expect(await everyWay(source, "Three.", "Four.", read)).toEqual({
      play: { action: ["", "", ""], photo: ["", "", ""] },
      after: { action: ["", "", ""], photo: ["", "", ""] },
    });
  });

  test("a parameter that is nil leaves an element, a stream and a cast's picture unmarked", async () => {
    const layouts = `component note(brief) {
  content #kind=action #clear={brief} { text }
  stream #clear={brief} {
    template #kind=dialogue { text }
  }
  cast {
    template.actor {
      portrait #clear={brief} { image }
    }
  }
}
layout stage_ui {
  note(flag)
}
`;
    const source = story(layouts, "flag = nil\nRain falls.\n[[mia@happy]]\nMIA: One.\nThe wind rises.");
    const h = await played(source, "One.");
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    await playTo(h, "The wind rises.");
    expect(entries(h)).toEqual(["One."]);
    expect(castPictures(h)).toEqual({ mia: ["mia@happy"] });
    expect(notices(h)).toEqual([]);
  });

  test("a nil parameter leaves a template's live `#variant` and `#speaker` taking no line, and play goes on", async () => {
    const layouts = `component messages(kind, who) {
  stream {
    template.sent #kind=dialogue #variant={kind} { text }
    template.named #kind=dialogue #speaker={who} { text }
    template.any #kind=dialogue { text }
  }
}
layout stage_ui {
  messages(other, other)
}
`;
    const h = await played(story(layouts, "other = nil\nMIA [send]: One.\nSAM: Two."), "Two.");
    expect(entries(h)).toEqual(["One.", "Two."]);
    const state = h.game.module.ui.state.streams?.["stage_ui/0"] as StreamState;
    expect(state.entries.map(({ template }) => template)).toEqual([2, 2]);
    expect(notices(h)).toEqual([]);
  });
});

describe("the lines a stream gathers each keep the value they were reached with (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  stream #advance=auto {
    template #kind=dialogue { text }
  }
  content #kind=action #clear={flag} { text }
  button "Go" @click=let_go
}
`;

  test("a value set after the run's last line does not reach back into it", async () => {
    const h = await started(
      story(LAYOUTS, "flag = false\nRain falls.\nMIA: One.\nMIA: Two.\nMIA: Three. >\nflag = true\nMIA: Four."),
    );
    await playTo(h, "One.");
    await follow(h, "Three.");
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    expect(drawn("action")(await playTo(h, "Four."))).toEqual({ action: [""] });
  });

  test("a button that sets the variable reaches the lines that have not shown", async () => {
    const h = await started(story(LAYOUTS, "flag = false\nRain falls.\nMIA: One.\nMIA: Two.\nMIA: Three. >\nMIA: Four."));
    await playTo(h, "One.");
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    h.emitEvent("click", h.observedElementIds()[0]!);
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    await follow(h, "Two.");
    expect(drawn("action")(h)).toEqual({ action: [""] });
  });
});

describe("a value that is neither true, false nor nil (I-3762)", () => {
  const layouts = {
    element: "layout stage_ui {\n  content #kind=action #clear={flag} { text }\n  content #kind=dialogue #clear { text }\n}\n",
    stream: "layout stage_ui {\n  stream #clear={flag} { template #kind=dialogue { text } }\n  content #kind=action #clear { text }\n}\n",
    cast: "layout stage_ui {\n  cast { template.actor { portrait #clear={flag} { image } } }\n  content #kind=dialogue #clear { text }\n}\n",
  };

  const kept = {
    element: (h: Harness) => drawn("action")(h)["action"],
    stream: entries,
    cast: (h: Harness) => Object.values(castPictures(h)).flat(),
  };

  const lines = {
    element: "Rain falls.\nMIA: One.\nMIA: Two.",
    stream: "MIA: Rain falls.\nHush.\nTwo.",
    cast: "[[mia@happy]]\nMIA: One.\nMIA: Two.",
  };

  test.each([
    ["element", "3", "`3`", ["Rain falls."]],
    ["element", '"yes"', "`yes`", ["Rain falls."]],
    ["element", "{ brief = true }", "a table", ["Rain falls."]],
    ["element", "let_go", "a function", ["Rain falls."]],
    ["stream", "3", "`3`", ["Rain falls."]],
    ["cast", "3", "`3`", ["mia@happy"]],
  ] as const)("on the %s, `%s` is one warning at the prop and the content stays", async (kind, value, got, content) => {
    const source = story(layouts[kind], `flag = ${value}\n${lines[kind]}`);
    const rows = source.split("\n");
    const row = rows.findIndex((line) => line.includes("#clear={flag}"));
    const h = await played(source, "Two.");
    const found = notices(h);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      message: `\`#clear\` got ${got}. It should be \`true\` or \`false\`. This element keeps its content.`,
      type: ErrorType.Warning,
      state: "running",
    });
    expect(found[0].location.uri).toBe(MAIN_URI);
    expect(found[0].location.range.start.line).toBe(row);
    const column = rows[row]!.indexOf("{flag}");
    expect(found[0].location.range.start.character).toBeGreaterThanOrEqual(column);
    expect(found[0].location.range.start.character).toBeLessThanOrEqual(column + 1);
    expect(kept[kind](h)).toEqual(content);
    const preview = await previewed(source, "Two.");
    expect(preview.game.routeErrors.map((error) => error.message)).toEqual([found[0].message]);
    expect(kept[kind](preview)).toEqual(content);
  });

  test("nil reports nothing", async () => {
    const h = await played(story(layouts.element, `flag = nil\n${lines.element}`), "Two.");
    expect(notices(h)).toEqual([]);
    expect(kept.element(h)).toEqual(["Rain falls."]);
  });

  test("each element and each new value reports its own", async () => {
    const source = story(
      "layout stage_ui {\n  content.a #kind=action #clear={flag} { text }\n  content.b #kind=action #clear={flag} { text }\n  content #kind=dialogue #clear { text }\n}\n",
      "flag = 3\nMIA: One.\nMIA: Two.\nflag = 4\nMIA: Three.\nflag = 3\nMIA: Four.",
    );
    const h = await played(source, "Four.");
    expect(notices(h).map(({ message }) => message.split(".")[0])).toEqual([
      "`#clear` got `3`",
      "`#clear` got `3`",
      "`#clear` got `4`",
      "`#clear` got `4`",
    ]);
  });

  test("an expression that raises an error is a run-time error, not a warning, and the content stays", async () => {
    const source = story(
      layouts.element.replace("{flag}", "{other and raise()}"),
      "Rain falls.\nMIA: One.\nother = true\nMIA: Two.",
    );
    const h = await played(source, "One.");
    expect(notices(h)).toEqual([]);
    await finishThenPress(h);
    await settle(h);
    expect(notices(h).map(({ type }) => type)).toEqual([ErrorType.Error]);
    expect(notices(h)[0].message).toContain("no flag");
    expect(kept.element(h)).toEqual(["Rain falls."]);
  });
});

describe("a component called from two branches reads the branch that shows (I-3762)", () => {
  const stream = (call: string) => `component thread(brief) {
  stream #clear={brief} {
    template #kind=dialogue { text }
  }
}
layout stage_ui {
  if other then
    thread(${call})
  else
    thread(false)
  end
  content #kind=action #clear { text }
}
`;

  const cast = (call: string) => `component actors(brief) {
  cast {
    template.actor {
      portrait #clear={brief} { image }
    }
  }
}
layout stage_ui {
  if other then
    actors(${call})
  else
    actors(false)
  end
  content #kind=dialogue #clear { text }
  content #kind=action #clear { text }
}
`;

  test.each([
    ["true", "a mark"],
    ["3", "a refused value"],
  ])("%s in the branch that is hidden leaves the shown stream and cast alone, with no warning", async (call) => {
    const h = await played(story(stream(call), "MIA: One.\nRain falls."), "Rain falls.");
    expect(entries(h)).toEqual(["One."]);
    expect(notices(h)).toEqual([]);
    const actors = await played(story(cast(call), "[[mia@happy]]\nMIA: One.\nRain falls."), "Rain falls.");
    expect(castPictures(actors)).toEqual({ mia: ["mia@happy"] });
    expect(notices(actors)).toEqual([]);
  });
});

describe("a gathered line reports the value it was reached with (I-3762)", () => {
  const layouts = (value: string) => `layout stage_ui {
  stream #advance=auto {
    template #kind=dialogue { text }
  }
  if other then
    content #kind=action #clear={${value}} { text }
  end
}
`;

  test("a refused value read while the element is hidden warns nobody once a later line shows it", async () => {
    const h = await started(
      story(layouts("flag"), "flag = 3\nMIA: One.\nother = true\nflag = true\nMIA: Two."),
    );
    await follow(h, "Two.");
    expect(notices(h)).toEqual([]);
  });

  test("a refused value read while the element shows still warns once a later line hides it", async () => {
    const h = await started(
      story(
        layouts("flag"),
        "other = true\nflag = false\nRain falls.\nflag = 3\nMIA: One.\nother = false\nMIA: Two.",
      ),
    );
    await playTo(h, "One.");
    await follow(h, "Two.");
    expect(notices(h)).toHaveLength(1);
  });

  const RAISES = `layout stage_ui {
  stream #advance=auto {
    template #kind=dialogue { text }
  }
  content #kind=action #clear={not (other and raise())} { text }
  button.b1 "Break" @click=break_it
  button.b2 "Fix" @click=fix
}
`;

  test("an expression that raises an error at a line keeps its content there and warns, and the story goes on", async () => {
    const h = await started(
      story(RAISES, "Rain falls.\nother = true\nMIA: One.\nother = false\nMIA: Two. >\nMIA: Three."),
    );
    await playTo(h, "One.");
    expect(notices(h).map(({ type, message }) => [type, message])).toEqual([
      [
        ErrorType.Warning,
        "`#clear` could not be read at this line, because its value raised an error. This element keeps its content.",
      ],
    ]);
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    await follow(h, "Two.");
    expect(drawn("action")(h)).toEqual({ action: [""] });
    await playTo(h, "Three.");
    expect(notices(h)).toHaveLength(1);
  });

  test("an expression that still raises an error when its line shows stops the story there", async () => {
    const h = await started(story(RAISES, "Rain falls.\nMIA: One.\nother = true\nMIA: Two.\nMIA: Three."));
    await playTo(h, "One.");
    expect(notices(h)).toEqual([]);
    expect(drawn("action")(h)).toEqual({ action: [""] });
    await follow(h, "Two.");
    expect(notices(h).map(({ type }) => type)).toEqual([ErrorType.Error]);
    expect(notices(h)[0].message).toContain("no flag");
  });

  test("a button that mends the value of a waiting line leaves nothing to report", async () => {
    const h = await started(story(RAISES, "Rain falls.\nMIA: One.\nother = true\nMIA: Two.\nMIA: Three."));
    await playTo(h, "One.");
    h.emitEvent("click", h.observedElementIds()[1]!);
    await follow(h, "Two.");
    await follow(h, "Three.");
    expect(notices(h)).toEqual([]);
  });

  test.each([
    ["a table that cannot be written as text", "{other and mute or false}", "a table"],
    ["text with such a table in it", '"so {other and mute}"', "`so {other and mute}`"],
  ])("%s is refused without being written", async (_, value, got) => {
    const layouts = RAISES.replace("{not (other and raise())}", value);
    const h = await started(story(layouts, "Rain falls.\nMIA: One.\nother = true\nMIA: Two.\nMIA: Three."));
    await playTo(h, "One.");
    await follow(h, "Three.");
    expect(drawn("action")(h)).toEqual({ action: ["Rain falls."] });
    expect(notices(h).map(({ type, message }) => [type, message])).toEqual([
      [ErrorType.Warning, `\`#clear\` got ${got}. It should be \`true\` or \`false\`. This element keeps its content.`],
    ]);
  });

  test("a button that breaks it and one that mends it leave nothing to report", async () => {
    const h = await started(story(RAISES, "Rain falls.\nMIA: One.\nMIA: Two. >\nMIA: Three."));
    await playTo(h, "One.");
    const [breaks, mends] = h.observedElementIds();
    h.emitEvent("click", breaks!);
    h.emitEvent("click", mends!);
    await follow(h, "Two.");
    await playTo(h, "Three.");
    expect(notices(h)).toEqual([]);
  });
});

describe("an element that is hidden while a line shows (I-3762)", () => {
  test("is empty when it is back, if its value was true at that line", async () => {
    const source = story(
      `layout stage_ui {
  if not other then
    content #kind=action #clear={flag} { text }
    photo #clear={flag} { image }
  end
  content #kind=dialogue #clear { text }
}
`,
      `[[show photo sky]]
       Rain falls.
       other = true
       MIA: One.
       flag = false
       other = false
       MIA: Two.
       MIA: Three.`,
    );
    const { play, after } = await everyWay(source, "Two.", "Three.", drawn("action", "photo"));
    expect(play).toEqual({ action: [""], photo: [""] });
    expect(after).toEqual(play);
  });

  test.each([
    ["its own value", "content #kind=action #clear={card.brief == 1} { text }"],
    ["the argument of its component", "note(card.brief)"],
    ["text with a value in it", 'content #kind=action #clear="so {mute}" { text }'],
    ["the list of its loop", "for n in card.list do\n      content #kind=action #clear={n == 1} { text }\n    end"],
  ])("does not stop the story when %s cannot be read there", async (_, body) => {
    const source = story(
      `component note(brief) {
  content #kind=action #clear={brief} { text }
}
layout stage_ui {
  if card then
    ${body}
  end
  content #kind=dialogue #clear { text }
}
`,
      "MIA: One.\nMIA: Two.\nMIA: Three.",
    );
    const h = await played(source, "Three.");
    expect(notices(h)).toEqual([]);
    expect((await previewed(source, "Three.")).game.routeErrors).toEqual([]);
  });
});

describe("a stream's value counts only where a line leaves the stream (I-3762)", () => {
  test("a refused value at a line the stream takes is not reported", async () => {
    const source = story(
      "layout stage_ui {\n  stream #clear={flag} { template #kind=dialogue { text } }\n  content #kind=action #clear { text }\n}\n",
      "flag = 3\nMIA: One.\nflag = false\nRain falls.",
    );
    const h = await played(source, "Rain falls.");
    expect(entries(h)).toEqual(["One."]);
    expect(notices(h)).toEqual([]);
  });

  test("an expression that raises an error there is still a run-time error", async () => {
    const source = story(
      "layout stage_ui {\n  stream #clear={raise()} { template #kind=dialogue { text } }\n}\n",
      "MIA: One.\nMIA: Two.",
    );
    const h = await started(source);
    expect(notices(h).map(({ type }) => type)).toEqual([ErrorType.Error]);
    expect(notices(h)[0].message).toContain("no flag");
  });
});

describe("a `for` loop with nothing to repeat empties nothing (I-3762)", () => {
  test("text limited to a speaker is there when its element is back", async () => {
    const source = story(
      `layout stage_ui {
  for n in list do
    content #kind=dialogue #speaker=MIA #clear={flag == (n == 2)} { text }
  end
  content.sam #kind=dialogue #speaker=SAM { text }
}
`,
      "list = { 1 }\nMIA: One.\nlist = {}\nSAM: Two.\nlist = { 1 }\nSAM: Three.\nSAM: Four.",
    );
    const { play } = await everyWay(source, "Three.", "Four.", drawn("dialogue"));
    expect(play).toEqual({ dialogue: ["One.", "Three."] });
  });

  test("text is there when its element is back, beside an element with the written mark", async () => {
    const source = story(
      `layout stage_ui {
  for n in list do
    content.item_look #kind=action #clear={flag == (n == 2)} { text }
  end
  content.other #kind=action #clear { text }
  content #kind=dialogue #clear { text }
}
`,
      "list = { 1 }\nRain falls.\nlist = {}\nMIA: One.\nlist = { 1 }\nMIA: Two.\nMIA: Three.",
    );
    const { play } = await everyWay(source, "Two.", "Three.", drawn("action"));
    expect(play).toEqual({ action: ["Rain falls.", ""] });
  });

  test("a cast keeps its actor's picture", async () => {
    const source = story(
      `layout stage_ui {
  cast {
    template.actor {
      for n in list do
        portrait #clear={flag == (n == 2)} { image }
      end
    }
  }
  content #kind=dialogue #clear { text }
}
`,
      "list = { 1 }\n[[mia@happy]]\nMIA: One.\nlist = {}\nMIA: Two.\nlist = { 1 }\nMIA: Three.",
    );
    expect(castPictures(await played(source, "Three."))).toEqual({ mia: ["mia@happy"] });
  });
});

describe("one element of a `for` loop is filled again (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  for n in list do
    photo #clear={flag and (n == 2)} { image }
  end
  content #kind=dialogue #clear { text }
}
`;

  test("a picture sent to the first element leaves the emptied second one empty", async () => {
    const source = story(
      LAYOUTS,
      "[[show photo sky]]\nMIA: One.\nMIA: Two.\nflag = false\n[[show photo#0 sea]]\nMIA: Three.\nMIA: Four.",
    );
    const { play } = await everyWay(source, "Three.", "Four.", drawn("photo"));
    expect(play).toEqual({ photo: ["sea", "", "sky"] });
  });

  test("a picture sent to the emptied element fills it", async () => {
    const source = story(
      LAYOUTS,
      "[[show photo sky]]\nMIA: One.\nMIA: Two.\nflag = false\n[[show photo#1 sea]]\nMIA: Three.\nMIA: Four.",
    );
    const { play, after } = await everyWay(source, "Three.", "Four.", drawn("photo"));
    expect(play).toEqual({ photo: ["sky", "sea", "sky"] });
    expect(after).toEqual(play);
  });

  test.each([
    ["two elements in each pass", "for n in list do\n    photo.a #clear={flag and n == 2} { image }\n    photo.b #clear={flag and n == 1} { image }\n  end", 1, ["sky", "sea", "", "sky", "sky", "sky"]],
    ["elements of a component's loop and of an `if`", "if not other then\n    photo.a #clear { image }\n  end\n  pair(2)\n  pair(1)", 2, ["", "sky", "sea", "", "sky"]],
    ["elements of a component's slot", "twice {\n    photo.a #clear={flag} { image }\n    photo.b { image }\n  }", 1, ["", "sea", "", "sky"]],
    ["elements a component's loop repeats from a slot", "twice {\n    photo.a #clear={flag} { image }\n    photo.b { image }\n  }", 2, ["", "sky", "sea", "sky"]],
    ["elements in a loop whose values are all the same", "for n in list do\n    photo.a #clear={flag} { image }\n  end\n  photo.b { image }", 1, ["", "sea", "", "sky"]],
    ["elements in a loop over the same number twice", "for n in { 1, 1 } do\n    photo.a #clear={flag} { image }\n  end\n  photo.b { image }", 0, ["sea", "", "sky"]],
    ["elements in a loop over the same table twice", "for each in { card, card } do\n    photo.a #clear={each.brief} { image }\n  end\n  photo.b { image }", 1, ["", "sea", "sky"]],
    ["elements a component repeats by writing its slot twice", "both {\n    photo.a #clear={flag} { image }\n  }\n  photo.b { image }", 0, ["sea", "", "sky"]],
    ["two elements in a slot written twice", "both {\n    photo.a #clear={flag} { image }\n    photo.b { image }\n  }", 1, ["", "sea", "", "sky"]],
    ["elements in a slot above the component's own", "lead {\n    photo.a #clear={flag} { image }\n  }", 0, ["sea", "sky"]],
    ["elements in a slot above the component's own, in its loop", "leads {\n    photo.a #clear={flag} { image }\n  }", 2, ["", "sky", "sea", ""]],
    ["elements of named slots in another order than their fills", "flip {\n    fill first { photo.a #clear={flag} { image } }\n    fill second { photo.b #clear={flag} { image } }\n  }\n  photo.c { image }", 0, ["sea", "", "sky"]],
    ["elements beside a hidden one with the bare name", "if other then\n    photo { image }\n  end\n  for n in { 1, 2 } do\n    photo.a #clear={flag and n == 2} { image }\n  end", 1, ["sky", "sea"]],
    ["elements beside a cast that draws its own", "cast {\n    template.actor { photo { image } }\n  }\n  for n in { 1, 2 } do\n    photo.a #clear={flag and n == 2} { image }\n  end", 1, ["sky", "sea"]],
    ["elements of a loop inside a loop", "for i in { 1, 2 } do\n    photo.a #clear={flag and i == 1} { image }\n    for j in { 1, 2 } do\n      photo.b #clear={flag and i == 2 and j == 1} { image }\n    end\n  end", 4, ["", "sky", "sky", "sky", "sea", "sky"]],
    ["elements of a component's loop inside a loop", "for i in { 1, 2 } do\n    pair(i)\n  end", 3, ["", "sky", "sky", "sea"]],
    ["elements of a list that has no such index", "for n in list do\n    photo.a #clear={flag} { image }\n  end\n  photo.b { image }", 9, ["", "", "", "sky"]],
  ])("a picture sent to one of %s fills no other", async (_, body, index, drawnThen) => {
    const source = story(
      `component pair(emptied) {
  for n in { 1, 2 } do
    photo.c #clear={flag and n == emptied} { image }
  end
}
component twice() {
  for n in { 1, 2 } do
    slot
  end
}
component both() {
  slot
  slot
}
component lead() {
  slot
  photo.after { image }
}
component leads() {
  for n in { 1, 2 } do
    slot
    photo.after #clear={flag and n == 2} { image }
  end
}
component flip() {
  slot second
  slot first
}
layout stage_ui {
  ${body}
  content #kind=dialogue #clear { text }
}
`,
      `card = { brief = true }\n[[show photo sky]]\nMIA: One.\nMIA: Two.\nflag = false\ncard.brief = false\n[[show photo#${index} sea]]\nMIA: Three.\nMIA: Four.`,
    );
    const { play, after } = await everyWay(source, "Three.", "Four.", drawn("photo"));
    expect(play).toEqual({ photo: drawnThen });
    expect(after).toEqual(play);
  });

  test("a picture sent to one element with the written mark fills no other until the next line", async () => {
    const source = story(
      `layout stage_ui {
  for n in list do
    photo.a #clear { image }
  end
  photo.b { image }
  content #kind=dialogue #clear { text }
}
`,
      "[[show photo sky]]\nMIA: One.\nMIA: Two.\n[[show photo#1 sea]]\nMIA: Three.\nMIA: Four.",
    );
    const { play, after } = await everyWay(source, "Three.", "Four.", drawn("photo"));
    expect(play).toEqual({ photo: ["", "sea", "", "sky"] });
    expect(after).toEqual({ photo: ["", "", "", "sky"] });
  });

  test("an emptied element stays empty when a line that only animates brings back the others", async () => {
    const source = story(
      `layout stage_ui {
  for n in list do
    photo #clear={flag and (n == 2)} { image }
  end
  photo.line #clear { image }
  content #kind=dialogue #clear { text }
}
`,
      `[[show photo sky]]
       MIA: One.
       MIA: Two.
       flag = false
       MIA: Three.
       [[animate photo with shake]]
       MIA: Four.
       MIA: Five.`,
    );
    const read = (h: Harness) => drawn("photo")(h)["photo"]!.slice(0, 3);
    expect((await everyWay(source, "Four.", "Five.", read)).play).toEqual(["sky", "", "sky"]);
  });
});

describe("an element of a `for` loop over tables follows its table (I-3762)", () => {
  const LAYOUTS = `layout stage_ui {
  for each in cards do
    content #kind=action #clear={each.brief} { text }
    photo #clear={each.brief} { image }
  end
  content #kind=dialogue #clear { text }
}
`;

  const FILLED = `cards = { { brief = true }, { brief = false }, { brief = true } }
     [[show photo sky]]
     Rain falls.
     MIA: One.`;

  test("what an element keeps, or has lost, moves with its table when an earlier one leaves", async () => {
    const source = story(LAYOUTS, `${FILLED}\ncards = { cards[2], cards[3] }\nMIA: Two.\nMIA: Three.`);
    const { play, after } = await everyWay(source, "Two.", "Three.", drawn("action", "photo"));
    expect(play).toEqual({ action: ["Rain falls.", ""], photo: ["sky", ""] });
    expect(after).toEqual(play);
  });

  test("and when the tables change places after a load", async () => {
    const source = story(LAYOUTS, `${FILLED}\nMIA: Two.\ncards = { cards[2], cards[1] }\nMIA: Three.`);
    const { play, after } = await everyWay(source, "Two.", "Three.", drawn("action", "photo"));
    expect(play).toEqual({ action: ["", "Rain falls.", ""], photo: ["", "sky", ""] });
    expect(after).toEqual({ action: ["Rain falls.", ""], photo: ["sky", ""] });
  });

  test("a table that joins later shows what the others kept, even where an emptied one stood", async () => {
    const source = story(LAYOUTS, `${FILLED}\ncards = { cards[2], { brief = false } }\nMIA: Two.\nMIA: Three.`);
    const { play } = await everyWay(source, "Two.", "Three.", drawn("action", "photo"));
    expect(play).toEqual({ action: ["Rain falls.", "Rain falls."], photo: ["sky", "sky"] });
  });

  test("a restart numbers the tables from the start again", async () => {
    const h = await played(story(LAYOUTS, FILLED), "One.");
    const first = h.game.module.ui.state.loopItems;
    expect(first?.next).toBe(4);
    h.game.reset();
    await h.reconnect();
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await playTo(h, "One.");
    expect(h.game.module.ui.state.loopItems).toEqual(first);
  });

  test("tables written in the loop itself keep their places", async () => {
    const source = story(
      LAYOUTS.replace("in cards do", "in { { brief = flag }, { brief = false } } do"),
      "[[show photo sky]]\nRain falls.\nMIA: One.\nflag = false\nMIA: Two.\nMIA: Three.",
    );
    const { play, after } = await everyWay(source, "Two.", "Three.", drawn("action", "photo"));
    expect(play).toEqual({ action: ["", "Rain falls."], photo: ["", "sky"] });
    expect(after).toEqual(play);
  });
});
