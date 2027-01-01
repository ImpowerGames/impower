import { describe, expect, test, vi } from "vitest";
import { type Harness, next, scene, start, ui } from "./harness/showings";

vi.setConfig({ testTimeout: 60_000 });

const OWN = ["emblem", "frame", "outer", "left", "right", "box", "badge", "phone", "inner"];

const BUILT_IN = ["text", "image", "content", "textbox", "body", "action", "dialogue", "speakername", "speakerinfo", "portrait"];

const NAMES = [...OWN, ...BUILT_IN];

const story = (layouts: string, lines: readonly string[]) => `define image.NIGHT {
  src = "https://example.com/night.png"
}
define character.KIM {
  name = "Kim"
}
define character.SAM {
  name = "Sam"
}
${layouts}
override style.stage {
${NAMES.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene(...lines)}`;

const showing = (h: Harness): string[] => {
  const truth: Record<string, boolean> = ui(h).styleImages.styleConditionTruth();
  return NAMES.filter((name) => truth[`showing:${name}`]);
};

const read = async (layouts: string, lines: readonly string[]): Promise<string[][]> => {
  const h = await start(story(layouts, lines));
  const seen: string[][] = [];
  for (let beat = 0; beat < lines.length; beat += 1) {
    if (beat > 0) {
      await next(h);
    }
    const play = showing(h);
    h.game.context.system.simulating = "start";
    const search = showing(h);
    h.game.context.system.simulating = undefined;
    expect(search).toEqual(play);
    seen.push(play);
  }
  return seen;
};

const own = (seen: readonly string[][]): string[][] => seen.map((names) => names.filter((name) => OWN.includes(name)));

const hud = (inner: string) => `layout hud {\n  ${inner}\n}`;

const OPEN = "[[open hud]] One.";

describe("`@showing` of an element around one that a line fills answers while a route is searched as it does in play (I-5070)", () => {
  test.each<[string, string, string[], string[][]]>([
    ["a picture that a line shows and then hides", hud("frame { emblem { image } }"), [OPEN, "[[show emblem NIGHT]] Two.", "Three.", "[[hide emblem]] Four."], [[], ["emblem", "frame"], ["emblem", "frame"], []]],
    ["a picture that `#clear` empties", hud("frame { emblem #clear { image } }"), [OPEN, "[[show emblem NIGHT]] Two.", "Three."], [[], ["emblem", "frame"], []]],
    ["a text", hud("frame { emblem { text } }"), [OPEN, "@emblem: Two.", "Three."], [[], ["emblem", "frame"], ["emblem", "frame"]]],
    ["a text that `#clear` empties", hud("frame { emblem #clear { text } }"), [OPEN, "@emblem: Two.", "Three."], [[], ["emblem", "frame"], []]],
    ["a `content` of a kind", hud("frame { content #kind=badge { text } }"), [OPEN, "@badge: Two."], [[], ["frame", "badge"]]],
    ["an element in an `if`", `store on = true\n${hud("frame {\n    if on then\n      emblem { image }\n    end\n  }")}`, [OPEN, "[[show emblem NIGHT]] Two."], [[], ["emblem", "frame"]]],
    ["a component's body", `component medal() {\n  frame { emblem { image } }\n}\n${hud("outer { medal }")}`, [OPEN, "[[show emblem NIGHT]] Two."], [[], ["emblem", "frame", "outer"]]],
    ["an element given to a component's slot", `component medal() {\n  frame { slot }\n}\n${hud("outer { medal { emblem { image } } }")}`, [OPEN, "[[show emblem NIGHT]] Two."], [[], ["emblem", "frame", "outer"]]],
    ["a layout that closes", hud("frame { emblem { image } }"), [OPEN, "[[show emblem NIGHT]] Two.", "[[close hud]] Three.", "[[open hud]] Four."], [[], ["emblem", "frame"], [], []]],
    ["a picture shown before its layout opens", hud("frame { emblem { image } }"), ["[[show emblem NIGHT]] One."], [[]]],
  ])("%s", async (_, layouts, lines, names) => {
    expect(own(await read(layouts, lines))).toEqual(names);
  });

  test("only what is drawn of an `if` and a `for`", async () => {
    const branches = (on: boolean, inner: string) => `store on = ${on}\nstore list = {1, 2}\nstore none = {}\n${hud(inner)}`;
    const fills = [OPEN, "[[show emblem NIGHT]] Two."];
    const inIf = "frame { if on then emblem { image } end }";
    expect(own(await read(branches(true, inIf), fills))).toEqual([[], ["emblem", "frame"]]);
    expect(own(await read(branches(false, inIf), fills))).toEqual([[], []]);
    expect(own(await read(branches(true, inIf), [...fills, "& on = false\n  Three."]))).toEqual([[], ["emblem", "frame"], []]);
    const either = "if on then left { emblem { image } } else right { emblem { image } } end";
    expect(own(await read(branches(true, either), fills))).toEqual([[], ["emblem", "left"]]);
    expect(own(await read(branches(false, either), fills))).toEqual([[], ["emblem", "right"]]);
    const loop = (list: string) => `frame { for item in ${list} do emblem { image } end }`;
    expect(own(await read(branches(true, loop("list")), fills))).toEqual([[], ["emblem", "frame"]]);
    expect(own(await read(branches(true, loop("none")), fills))).toEqual([[], []]);
  });

  test("an element in a component's slot and one that the component writes after it", async () => {
    const panel = (on: boolean, slot: string, mark: string, given: string) =>
      `store on = ${on}\nstore off = false\ncomponent panel() {\n  ${slot}\n  right { box ${mark} { image } }\n}\n${hud(`panel { left { box ${given} { image } } }`)}`;
    const inIf = "if on then inner { slot } end";
    expect(own(await read(panel(true, "inner { slot }", "#clear", "#clear={off}"), [OPEN, "[[show box NIGHT]] Two.", "Three."]))).toEqual([
      [],
      ["left", "right", "box", "inner"],
      ["left", "box", "inner"],
    ]);
    expect(own(await read(panel(false, inIf, "", ""), [OPEN, "[[show box NIGHT]] Two."]))).toEqual([[], ["right", "box"]]);
    expect(own(await read(panel(true, inIf, "", ""), [OPEN, "[[show box#0 NIGHT]] Two."]))).toEqual([[], ["left", "box", "inner"]]);
  });

  test("an element with a class beside one that `#speaker` limits", async () => {
    const cleared = `store off = false\n${hud("left { box.extra #clear={off} { image } }\n  right { box #speaker=KIM #clear { image } }")}`;
    expect(own(await read(cleared, [OPEN, "[[show box NIGHT]] Two.", "Three."]))).toEqual([[], ["left", "right", "box"], ["left", "box"]]);
    const undrawn = `store on = false\n${hud("if on then left { box.extra { image } } end\n  right { box #speaker=KIM { image } }")}`;
    expect(own(await read(undrawn, [OPEN, "[[show box NIGHT]] Two."]))).toEqual([[], ["right", "box"]]);
  });

  test("an element whose `#speaker` is a value", async () => {
    const limited = (who: string) =>
      `store who = "${who}"\n${hud("left { content #kind=dialogue #speaker={who} { text } }\n  right { content #kind=dialogue #speaker=SAM { text } }")}`;
    const fills = [OPEN, "KIM: Two.", "SAM: Three."];
    expect(own(await read(limited("KIM"), fills))).toEqual([[], ["left"], ["left", "right"]]);
    expect(own(await read(limited("SAM"), fills))).toEqual([[], [], ["left", "right"]]);
    expect(own(await read(limited(""), fills))).toEqual([[], ["left"], ["left", "right"]]);
    const pass = hud(`for who in {"KIM", "SAM"} do\n    if who == "KIM" then left { content #kind=dialogue #speaker={who} { text } } else right { content #kind=dialogue #speaker={who} { text } } end\n  end`);
    expect(own(await read(pass, fills))).toEqual([[], ["left"], ["left", "right"]]);
  });

  test("an element of a layout that a line's variant layout takes the words from", async () => {
    const layouts = (limit: string) =>
      `layout whisper {\n  right { content #kind=dialogue #variant=whisper { text } }\n}\nlayout dialogue {\n  frame { content #kind=dialogue ${limit} { text } }\n}`;
    const first = "[[open dialogue]] KIM [whisper]: One.";
    for (const limit of ["", "#speaker=KIM #clear"]) {
      const seen = own(await read(layouts(limit), [first, "KIM: Two.", "KIM [whisper]: Three."]));
      expect(seen).toEqual([["right"], ["frame"], ["right"]]);
    }
    expect(own(await read(layouts("#speaker=KIM"), [first, "KIM: Two."]))).toEqual([["right"], ["frame"]]);
    expect(own(await read(layouts("#variant=whisper"), [first, "KIM: Two."]))).toEqual([["right"], []]);
  });

  test("an element that two lines reach by different names", async () => {
    for (const [mark, limit] of [["", ""], ["#clear", ""], ["", "#speaker=KIM"], ["#clear", "#speaker=KIM"]]) {
      const layouts = hud(`left { box.extra ${mark} ${limit} { text } }\n  right { box #speaker=SAM { text } }`);
      await read(layouts, [OPEN, "@box: Two.", "@extra: Three.", "@box: Four.", "KIM: Five.", "@extra: Six."]);
    }
  });

  test("an element in a `match` and a layout that is open inside another", async () => {
    const choose = (job: string) =>
      `store job = "${job}"\n${hud(`match job do\n    case "knight"\n      left { box { image } }\n    case "mage"\n      right { box { image } }\n  end`)}`;
    const fills = [OPEN, "[[show box NIGHT]] Two."];
    expect(own(await read(choose("knight"), fills))).toEqual([[], ["left", "box"]]);
    expect(own(await read(choose("mage"), fills))).toEqual([[], ["right", "box"]]);
    expect(own(await read(choose("bard"), fills))).toEqual([[], []]);
    const nested = `layout pocket {\n  inner { box { image } }\n}\n${hud("outer { slot { pocket } }")}`;
    expect(own(await read(nested, fills))).toEqual([[], ["outer", "box", "inner"]]);
  });

  test("the passes of a `for` whose `#clear` differs", async () => {
    const loop = (last: number) => hud(`for n in {1, 2} do\n    if n == 1 then left { box #clear={n == 1} { image } } else right { box #clear={n == ${last}} { image } } end\n  end`);
    const fills = [OPEN, "[[show box NIGHT]] Two.", "Three."];
    expect(own(await read(loop(3), fills))).toEqual([[], ["left", "right", "box"], ["right", "box"]]);
    expect(own(await read(loop(2), fills))).toEqual([[], ["left", "right", "box"], []]);
    const same = (leaf: string) => hud(`for n in {1, 2} do\n    frame { box #clear={n == 1} { ${leaf} } }\n  end`);
    expect(own(await read(same("image"), fills))).toEqual([[], ["frame", "box"], ["frame", "box"]]);
    expect(own(await read(same("text"), [OPEN, "@box: Two.", "Three."]))).toEqual([[], ["frame", "box"], ["frame", "box"]]);
  });

  test("an element around a slot that holds another layout whose picture shows (I-5113)", async () => {
    const h = await start(`define image.DAY {
  src = "https://example.com/day.png"
}
define image.NIGHT {
  src = "https://example.com/night.png"
}
layout a {
  outer {
    slot {
      inner
    }
  }
}
layout inner {
  emblem { image "DAY" }
}
override style.stage {
  (@showing(emblem)) { image = "NIGHT" }
  (@showing(outer)) { image = "NIGHT" }
}
${scene("[[open a to inner]] One.")}`);
    const play = showing(h);
    h.game.context.system.simulating = "start";
    const search = showing(h);
    h.game.context.system.simulating = undefined;
    expect({ play, search }).toEqual({ play: ["emblem", "outer"], search: ["emblem", "outer"] });
  });

  test("a number counts only the elements that are drawn", async () => {
    const boxes = (on: boolean) => `store on = ${on}\n${hud("if on then left { box { image } } end\n  right { box { image } }")}`;
    expect(own(await read(boxes(false), [OPEN, "[[show box#0 NIGHT]] Two."]))).toEqual([[], ["right", "box"]]);
    expect(own(await read(boxes(true), [OPEN, "[[show box#0 NIGHT]] Two."]))).toEqual([[], ["left", "box"]]);
  });

  test("only the elements that a line reaches, of several with the same name", async () => {
    const boxes = hud("left { box { image } }\n  right { box { image } }");
    expect(own(await read(boxes, [OPEN, "[[show box#1 NIGHT]] Two.", "[[show box NIGHT]] Three."]))).toEqual([
      [],
      ["right", "box"],
      ["left", "right", "box"],
    ]);
    const classes = hud("left { box.inner { image } }\n  right { box { image } }");
    expect(own(await read(classes, [OPEN, "[[show inner NIGHT]] Two."]))).toEqual([[], ["left", "box"]]);
    expect(own(await read(classes, [OPEN, "[[show box NIGHT]] Two."]))).toEqual([[], ["right", "box"]]);
  });

  test("only the element without `#clear`, of two with the same name, once the next line shows", async () => {
    const both = (leaf: string) => hud(`left { box #clear { ${leaf} } }\n  right { box { ${leaf} } }`);
    const shown = [[], ["left", "right", "box"], ["right", "box"]];
    expect(own(await read(both("image"), [OPEN, "[[show box NIGHT]] Two.", "Three."]))).toEqual(shown);
    expect(own(await read(both("text"), [OPEN, "@box: Two.", "Three."]))).toEqual(shown);
  });

  test.each(["box", "box#0"])("a numbered element whose `#clear` reads a value, shown after `%s`, until a line shows none", async (first) => {
    const boxes = `store on = true\n${hud("left { box #clear={on} { image } }\n  right { box #clear={on} { image } }")}`;
    expect(own(await read(boxes, [OPEN, `[[show ${first} NIGHT]] Two.`, "[[show box#1 NIGHT]] Three.", "Four."]))).toEqual([
      [],
      first === "box" ? ["left", "right", "box"] : ["left", "box"],
      ["left", "right", "box"],
      [],
    ]);
  });

  test.each(["text", "image"])("only the element without `#clear`, of two with the same name, when the `#clear` reads a value (%s)", async (leaf) => {
    const boxes = `store on = true\n${hud(`left { box #clear={on} { ${leaf} } }\n  right { box { ${leaf} } }`)}`;
    const fill = leaf === "text" ? "@box: Two." : "[[show box NIGHT]] Two.";
    expect(own(await read(boxes, [OPEN, fill, "Three.", "& on = false\n  Four."]))).toEqual([
      [],
      ["left", "right", "box"],
      ["right", "box"],
      ["right", "box"],
    ]);
  });

  test.each([
    ["text", "#clear", "#clear={off}", ""],
    ["image", "#clear", "#clear={off}", ""],
    ["text", "#clear={on}", "#clear={off}", ""],
    ["image", "#clear={on}", "#clear={off}", ""],
    ["text", "#clear", "#clear={off}", "if on then"],
    ["image", "#clear", "#clear={off}", "if on then"],
  ])("only the element whose own `#clear` is on, of two with the same name (%s, %s, %s, %s)", async (leaf, first, second, branch) => {
    const right = `right { box ${second} { ${leaf} } }`;
    const boxes = `store on = true\nstore off = false\n${hud(`left { box ${first} { ${leaf} } }\n  ${branch ? `${branch}\n    ${right}\n  end` : right}`)}`;
    const fill = leaf === "text" ? "@box: Two." : "[[show box NIGHT]] Two.";
    expect(own(await read(boxes, [OPEN, fill, "Three."]))).toEqual([[], ["left", "right", "box"], ["right", "box"]]);
  });

  test("only the element whose own `#clear` is on, of two that `#speaker` limits to the same line", async () => {
    const boxes = `store on = true\nstore off = false\n${hud("left { content #kind=dialogue #speaker=KIM #clear={on} { text } }\n  right { content #kind=dialogue #speaker=KIM #clear={off} { text } }")}`;
    expect(own(await read(boxes, [OPEN, "KIM: Two.", "SAM: Three."]))).toEqual([[], ["left", "right"], ["right"]]);
  });

  test("only the elements whose `#speaker` the line has", async () => {
    const boxes = hud("left { box #speaker=KIM { text } }\n  right { box #speaker=none { text } }");
    expect(own(await read(boxes, [OPEN, "@box: Two."]))).toEqual([[], []]);
  });

  test("the built-in textbox around the words of an action and a dialogue", async () => {
    const [action, dialogue] = await read("", ["One.", "KIM: Two."]);
    expect(action).toEqual(expect.arrayContaining(["text", "content", "textbox", "body", "action"]));
    expect(dialogue).toEqual(expect.arrayContaining(["text", "textbox", "body", "dialogue", "speakername", "speakerinfo"]));
  });

  test("a layout of the author's that lists the built-in ones", async () => {
    const [action] = await read("layout phone {\n  outer { slot { action | dialogue } }\n}", ["[[open phone]] One."]);
    expect(action).toEqual(expect.arrayContaining(["outer", "phone", "action"]));
  });

  test.each<[string, string, string[], string[][]]>([
    [
      "a text that a line fills inside the same element",
      hud(`frame { emblem {\n    image "NIGHT"\n    outer { text }\n  } }`),
      [OPEN, "[[hide emblem]] Two.", "@outer: Three.", "[[show emblem]] Four."],
      [["emblem", "frame"], [], ["emblem", "frame", "outer"], ["emblem", "frame", "outer"]],
    ],
    [
      "a picture that a line fills beside it",
      hud(`frame {\n    left { emblem { image "NIGHT" } }\n    right { outer { image } }\n  }`),
      [OPEN, "[[show outer NIGHT]] [[hide emblem]] Two.", "[[hide outer]] Three.", "[[show emblem]] Four."],
      [["emblem", "frame", "left"], ["frame", "outer", "right"], [], ["emblem", "frame", "left"]],
    ],
    [
      "a picture that a line fills in its place",
      hud(`frame { emblem { image "NIGHT" } }`),
      [OPEN, "[[hide emblem]] Two.", "[[show emblem NIGHT]] Three.", "[[hide emblem]] Four."],
      [["emblem", "frame"], [], ["emblem", "frame"], []],
    ],
    [
      "one of two that a component writes, filled by a line",
      `component medal() {\n  emblem { image "NIGHT" }\n}\n${hud("left { medal }\n  right { medal }")}`,
      [OPEN, "[[hide emblem]] Two.", "[[show emblem#1]] Three.", "[[show emblem#0 NIGHT]] [[hide emblem#1]] Four."],
      [["emblem", "left", "right"], [], ["emblem", "right"], ["emblem", "left"]],
    ],
    [
      "the picture itself named by the line that shows it again",
      hud(`frame { emblem { image "NIGHT" } }`),
      [OPEN, "[[hide emblem]] Two.", "[[show image]] Three.", "[[hide image]] Four.", "[[show emblem]] Five."],
      [["emblem", "frame"], [], ["emblem", "frame"], [], ["emblem", "frame"]],
    ],
    [
      "its mask named by the line that shows it again",
      hud(`frame { emblem { mask "NIGHT" } }`),
      [OPEN, "[[hide emblem]] Two.", "[[show mask]] Three."],
      [["emblem", "frame"], [], ["emblem", "frame"]],
    ],
  ])("the layout's own picture that a line hides, with %s", async (_, layouts, lines, names) => {
    expect(own(await read(layouts, lines))).toEqual(names);
  });

  const SHOWN = [OPEN, "[[show emblem NIGHT]] Two.", "Three."];
  const NEVER = [[], [], []];
  const wrapped = (head: string, slot: string) => `${head} {\n    ${slot}\n    emblem { image }\n  }`;
  const medal = (inner: string) => `component medal() {\n  ${inner}\n}\n`;

  test.each<[string, string, string[], string[][]]>([
    ["a `#clear` and a slot of its own (I-5163)", hud(wrapped("outer #clear", "image")), SHOWN, NEVER],
    ["a slot of its own", hud(wrapped("outer", "image")), SHOWN, NEVER],
    ["a `#clear` and no slot", hud("outer #clear { emblem { image } }"), SHOWN, NEVER],
    ["a `#clear` that reads a value", `store off = false\n${hud(wrapped("outer #clear={off}", "image"))}`, SHOWN, NEVER],
    ["a written text and an empty slot", hud(wrapped("outer", 'text "Hi"\n    image')), SHOWN, NEVER],
    ["a slot, inside an `if`", `store on = true\n${hud(`if on then\n  ${wrapped("outer", "image")}\n  end`)}`, SHOWN, NEVER],
    ["a `#clear`, in a component", `${medal(wrapped("outer #clear", "image"))}${hud("left { medal }")}`, SHOWN, NEVER],
    ["a slot that a layout gives a component", `${medal("frame { slot }")}${hud(`left {\n  medal {\n  ${wrapped("outer", "image")}\n  }\n  }`)}`, SHOWN, NEVER],
    ["a slot in a component, under a name that a layout's slot has", `${medal(wrapped("outer", "image"))}${hud("left { medal }\n  right { outer { image } }")}`, SHOWN, NEVER],
    ["a slot in a component, which never waits", `${medal(wrapped("outer", "image"))}${hud("left { medal }")}`, SHOWN, [[], ["emblem", "outer", "left"], ["emblem", "outer", "left"]]],
    ["a slot around a text", hud("outer {\n    image\n    emblem { text }\n  }"), [OPEN, "@emblem: Two.", "[[show outer NIGHT]] Three."], [[], [], ["emblem", "outer"]]],
    ["a picture for one line", hud(wrapped("outer #clear", "image")), [OPEN, "[[show emblem NIGHT]] [[show outer NIGHT]] Two.", "Three.", "[[show outer NIGHT]] Four."], [[], ["emblem", "outer"], [], ["emblem", "outer"]]],
    ["a text for one line", hud(wrapped("outer #clear", "text")), [...SHOWN, "@outer: Four.", "Five."], [...NEVER, ["emblem", "outer"], []]],
    ["a picture that a line hides again", hud(wrapped("outer", "image")), [...SHOWN, "[[show outer NIGHT]] Four.", "[[hide outer]] Five."], [...NEVER, ["emblem", "outer"], ["emblem", "outer"]]],
    ["a slot that a line only animates", hud(wrapped("outer", "image")), [OPEN, "[[show emblem NIGHT]] [[animate outer with bounce]] Two."], [[], []]],
    ["a slot that a line hides before it is filled", hud(wrapped("outer", "image")), [OPEN, "[[show emblem NIGHT]] [[hide outer]] Two.", "Three."], [[], ["emblem", "outer"], ["emblem", "outer"]]],
    ["a `#clear` that is off, and no slot", `store on = false\n${hud("outer #clear={on} { emblem { image } }")}`, [...SHOWN, "& on = true\n  Four.", "[[show emblem NIGHT]] Five."], [[], ["emblem", "outer"], ["emblem", "outer"], [], []]],
    ["a `#clear` that is on, and no slot", `store on = true\n${hud("outer #clear={on} { emblem { image } }")}`, [...SHOWN, "& on = false\n  Four."], [[], [], [], []]],
    ["a picture in the other of two", hud(`left {\n  ${wrapped("outer", "image")}\n  }\n  right { outer { image } }`), [OPEN, "[[show emblem NIGHT]] [[show outer#1 NIGHT]] Two."], [[], ["outer", "right"]]],
  ])("a filled element inside one that waits for content: %s", async (_, layouts, lines, names) => {
    expect(own(await read(layouts, lines))).toEqual(names);
  });

  test.each<[string, string, string[], string[][]]>([
    ["one of two", hud('left {\n    outer {\n      image\n      emblem { image "NIGHT" }\n    }\n  }\n  right { outer { image } }'), [OPEN, "[[show outer#1 NIGHT]] Two.", "[[show outer#0 NIGHT]] Three."], [[], ["outer", "right"], ["emblem", "outer", "left", "right"]]],
    ["for one line", hud('outer #clear {\n    image\n    emblem { text "Hi" }\n  }'), [OPEN, "[[show outer NIGHT]] Two.", "Three."], [[], ["emblem", "outer"], []]],
    ["by an animation only", hud('outer {\n    image\n    emblem { image "NIGHT" }\n  }'), [OPEN, "[[animate outer with bounce]] Two."], [[], []]],
    ["under a `#clear` that is off", `store off = false\n${hud('outer #clear={off} { emblem { image "NIGHT" } }')}`, [OPEN, "Two."], [["emblem", "outer"], ["emblem", "outer"]]],
    ["under a `#clear` that is on", `store on = true\n${hud('outer #clear={on} { emblem { image "NIGHT" } }')}`, [OPEN, "Two."], [[], []]],
    ["inside an `if`", `store on = false\n${hud('if on then\n  outer {\n    image\n    emblem { image "NIGHT" }\n  }\n  end')}`, [OPEN, "[[show outer NIGHT]] Two.", "& on = true\n  Three."], [[], [], ["emblem", "outer"]]],
  ])("content that a layout writes in an element that waits, filled %s", async (_, layouts, lines, names) => {
    expect(own(await read(layouts, lines))).toEqual(names);
  });

  test("a component's own picture beside an empty slot", async () => {
    const layouts = `${medal('emblem {\n    image "NIGHT"\n    text\n  }')}${hud("left { medal }")}`;
    expect(own(await read(layouts, [OPEN]))).toEqual([["emblem", "left"]]);
  });

  test("a picture written in a layout that stands in another one", async () => {
    const layouts = `layout phone {\n  outer { slot { inner } }\n}\nlayout inner {\n  emblem { text "Hi" }\n}`;
    expect(own(await read(layouts, ["[[open inner]] One."]))).toEqual([["emblem", "outer", "phone", "inner"]]);
  });
});
