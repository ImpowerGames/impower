import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { Game } from "../../src/game/core/classes/Game";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { clickToContinue, coordinator, finishThenPress, tick } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, settle } from "./harness/uiTestHarness";

const MAIN = "file:///local/main.sd";

const PICTURES = ["mia@happy", "mia@sad", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const CHARACTERS = `define raffles as character with
  name = "RAFFLES"
end

define bunny as character with
  name = "BUNNY"
end

define mia as character with
  name = "MIA"
end

define sam as character with
  name = "SAM"
end
`;

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      ...PICTURES,
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
}

function play(source: string) {
  const game = new Game({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(source),
  } as never);
  const text = () => (game.story.currentText ?? "").trim();
  const entries = () => game.module.ui.streams.entries("phone") as StreamEntry[];
  const tapTo = (shown: string) => {
    for (let i = 0; i < 16 && text() !== shown; i += 1) {
      game.clickedToContinue();
    }
    expect(text()).toBe(shown);
  };
  game.start();
  return { game, text, entries, tapTo };
}

const phone = (templates: string) => `${CHARACTERS}
layout phone {
  thread {
    stream {
${templates}
    }
  }
}

scene start
  [[open phone]]
  RAFFLES [receive]: slight problem
  The street is empty.
  BUNNY [send]: Anything you can do about it?
  BUNNY: Hello?
end
`;

const lineOf = (entry: StreamEntry) =>
  Object.entries(entry.text)
    .filter(([target]) => target !== "character_name")
    .map(([target, events]) => `${target}: ${events.map((event) => event.text).join("")}`)
    .join(" | ");

describe("a stream's entries come from its template elements (#3206)", () => {
  test("a template that wraps the kind element in another element takes lines of that kind", () => {
    const h = play(phone("      template.bubble { framed { dialogue { text } } }"));
    h.tapTo("Hello?");
    expect(h.entries().map(lineOf)).toEqual([
      "dialogue: slight problem",
      "dialogue: Anything you can do about it?",
      "dialogue: Hello?",
    ]);
  });

  test("a template holding a dialogue element and an action element takes lines of both kinds", () => {
    const h = play(phone("      template.note { dialogue { text }; action { text } }"));
    h.tapTo("Hello?");
    expect(h.entries().map(lineOf)).toEqual([
      "dialogue: slight problem",
      "action: The street is empty.",
      "dialogue: Anything you can do about it?",
      "dialogue: Hello?",
    ]);
  });

  test("a template carrying the kind as a class takes lines of that kind", () => {
    const h = play(phone("      template.dialogue.bubble { text }"));
    h.tapTo("Hello?");
    expect(h.entries().map(lineOf)).toEqual([
      "dialogue: slight problem",
      "dialogue: Anything you can do about it?",
      "dialogue: Hello?",
    ]);
  });

  test("a child of the stream that is not a template makes no entries", () => {
    const h = play(phone("      dialogue.bubble { dialogue { text } }"));
    h.tapTo("Hello?");
    expect(h.entries()).toEqual([]);
  });

  test("templates limited by #variant are preferred for their variant, and the unlimited template takes the rest", () => {
    const h = play(
      phone(`      template.bubble.incoming #variant=receive { dialogue { text } }
      template.bubble.outgoing #variant=send { dialogue { text } }
      template.bubble { dialogue { text } }`),
    );
    h.tapTo("Hello?");
    expect(h.entries().map((entry) => [lineOf(entry), entry.template])).toEqual([
      ["dialogue: slight problem", 0],
      ["dialogue: Anything you can do about it?", 1],
      ["dialogue: Hello?", 2],
    ]);
  });

  test("a template whose component has no slot for the kind element does not take the line ahead of the fallback", () => {
    const h = play(
      phone(`      template.incoming #variant=receive { badge { dialogue { text } } }
      template.dialogue.fallback { text }`).replace(
        "layout phone {",
        `component badge {
  box { slot.caption }
}

layout phone {`,
      ),
    );
    h.tapTo("Hello?");
    expect(h.entries().map((entry) => [lineOf(entry), entry.template])).toEqual([
      ["dialogue: slight problem", 1],
      ["dialogue: Anything you can do about it?", 1],
      ["dialogue: Hello?", 1],
    ]);
  });

  test("a template limited by #speaker takes that character's lines, and one matching #variant ranks ahead of it", () => {
    const h = play(
      phone(`      template.bubble.bunny #speaker=bunny { dialogue { text } }
      template.bubble.raffles #speaker=raffles { dialogue { text } }
      template.bubble.received #variant=receive { dialogue { text } }
      template.bubble { dialogue { text } }`),
    );
    h.tapTo("Hello?");
    expect(h.entries().map((entry) => [lineOf(entry), entry.template])).toEqual([
      ["dialogue: slight problem", 2],
      ["dialogue: Anything you can do about it?", 0],
      ["dialogue: Hello?", 0],
    ]);
  });

  test("a template limited by both #variant and #speaker is preferred over one limited by #variant alone", () => {
    const h = play(
      phone(`      template.bubble.received #variant=receive { dialogue { text } }
      template.bubble.raffles_received #variant=receive #speaker=raffles { dialogue { text } }
      template.bubble { dialogue { text } }`),
    );
    h.tapTo("Hello?");
    expect(h.entries().map((entry) => [lineOf(entry), entry.template])).toEqual([
      ["dialogue: slight problem", 1],
      ["dialogue: Anything you can do about it?", 2],
      ["dialogue: Hello?", 2],
    ]);
  });
});

describe("a cast's entries come from its template elements (#3206)", () => {
  const story = (templates: string) => `${CHARACTERS}
layout main {
  stage {
    cast {
${templates}
    }
  }
}

scene start
  [[mia@happy]]
  MIA: Hello.
  [[sam@calm]]
  SAM: Hi.
end
`;

  async function run(templates: string) {
    const h = createHarness(story(templates), 0, { reactive: true, assets: PICTURES as never });
    await h.ready;
    expect(h.errors).toEqual([]);
    const ui: any = h.game.module.ui;
    h.jumpToFlow("start");
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(20);
    }
    const entries = ui.casts.entries("main") as CastEntry[];
    const actors = (ui.findElements("actor") as { name: string }[]).map((el) => el.name);
    return { entries, actors };
  }

  test("a cast whose entries come from template.actor makes one actor per character", async () => {
    const { entries, actors } = await run("      template.actor { portrait { image } }");
    expect(entries.map((entry) => entry.speaker)).toEqual(["mia", "sam"]);
    expect(actors).toEqual(["template actor", "template actor"]);
  });

  test("a template with #speaker makes that character's entry, and other characters use the template without #speaker", async () => {
    const { entries, actors } = await run(`      template.actor { portrait { image } }
      template.actor.tall #speaker=mia { portrait { image } }`);
    expect(entries.map((entry) => entry.speaker)).toEqual(["mia", "sam"]);
    expect(actors).toEqual(["template actor tall", "template actor"]);
  });

  test("a child of the cast that is not a template makes no entries", async () => {
    const { actors } = await run("      actor { portrait { image } }");
    expect(actors).toEqual([]);
  });
});

describe("a saved cast entry follows its character's template (#3206)", () => {
  const story = (templates: string[]) => `${CHARACTERS}
layout main {
  stage {
    cast {
      ${templates.join("\n      ")}
    }
  }
}

scene start
  [[mia@happy]]
  MIA: Before the save.
  [[mia@sad]]
  MIA: After the save.
end
`;
  const DEFAULT = "template.actor { backdrop { image } }";
  const MIA = "template.actor.mia #speaker=mia { portrait { image } }";
  const portrait = (game: Game) =>
    game.module.ui.casts
      .entries("main")
      .find((entry) => entry.speaker === "mia")
      ?.image?.["portrait"]?.findLast((event) => event.control === "show" && event.assets?.length)?.assets;
  const advanceTo = (game: Game, text: string) => {
    for (let i = 0; i < 8 && (game.story.currentText ?? "").trim() !== text; i += 1) {
      game.clickedToContinue();
    }
    expect((game.story.currentText ?? "").trim()).toBe(text);
  };
  const make = (templates: string[]) =>
    new Game({
      now: () => 0,
      setTimeout: (() => 0) as never,
      resolve: (path: string) => path,
      fetch: async () => "",
      log: () => {},
      program: compile(story(templates)),
    } as never);

  test("a save made before the templates are reordered still updates the character's picture after loading", () => {
    const original = make([DEFAULT, MIA]);
    original.start();
    advanceTo(original, "Before the save.");
    expect(portrait(original)).toEqual(["mia@happy"]);
    const saved = original.saveHere();
    expect(saved).not.toBeNull();
    const reordered = make([MIA, DEFAULT]);
    expect(reordered.loadToResume(saved!.data)).toBe(true);
    reordered.start();
    advanceTo(reordered, "After the save.");
    expect(portrait(reordered)).toEqual(["mia@sad"]);
  });
});

describe("a template's choice follows its own stream and character (#3206)", () => {
  test("each layout's instance of a component's stream takes the kind its own caller fills in", async () => {
    const h = createHarness(
      `${CHARACTERS}
component feed {
  stream {
    template { slot.message }
  }
}

layout conversation {
  feed { fill.message { dialogue { text } } }
}

layout narration {
  feed { fill.message { action { text } } }
}

scene start
  [[open conversation]]
  [[open narration]]
  MIA: One dialogue.
  One action.
end
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(25);
    }
    const streams = h.game.module.ui.streams;
    const lines = (layout: string, kind: string) =>
      (streams.entries(layout) as StreamEntry[]).map((entry) => (entry.text[kind] ?? []).map((e) => e.text).join("").trim());
    expect([lines("conversation", "dialogue"), lines("narration", "action")]).toEqual([["One dialogue."], ["One action."]]);
  });

  test("a cast entry keeps the template it was made from when the bound #speaker that chose it changes", async () => {
    const h = createHarness(
      `${CHARACTERS}
store selected = "mia"

layout main {
  cast {
    template.other { fallback { image } }
    template.special #speaker={selected} { portrait { image } }
  }
}

scene start
  [[mia@happy]]
  MIA: First.
  [[mia@sad]]
  MIA: Second.
end
`,
      0,
      { reactive: true, assets: PICTURES as never },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    const ui = h.game.module.ui;
    const portrait = () =>
      (ui.casts.entries("main") as CastEntry[])
        .find((entry) => entry.speaker === "mia")
        ?.image?.["portrait"]?.findLast((event) => event.control === "show" && event.assets?.length)?.assets;
    let beat = h.nextBeat();
    for (; beat && !portrait(); beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(25);
    }
    expect(portrait()).toEqual(["mia@happy"]);
    (h.game.story as any).variablesState.$("selected", "sam");
    ui.refreshLayouts();
    await flushMicrotasks(15);
    for (; beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(25);
    }
    expect(portrait()).toEqual(["mia@sad"]);
  });
});

describe("a template choice survives the other calls and edits around it (#3206)", () => {
  test("a stream takes the fill of the call that is showing, not of an inactive call to the same component", async () => {
    const h = createHarness(
      `${CHARACTERS}
store conversationMode = false

component feed {
  stream {
    template { slot.message }
  }
}

layout journal {
  if conversationMode then
    feed { fill.message { dialogue { text } } }
  else
    feed { fill.message { action { text } } }
  end
}

scene start
  [[open journal]]
  MIA: One dialogue.
  One action.
end
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(25);
    }
    expect(
      (h.game.module.ui.streams.entries("journal") as StreamEntry[]).map((entry) =>
        (entry.text["action"] ?? []).map((e) => e.text).join("").trim(),
      ),
    ).toEqual(["One action."]);
  });

  const boundCast = (body: string) => `${CHARACTERS}
store selected = "mia"

layout main {
  cast {
    ${body}
  }
}

scene start
  [[mia@happy]]
  MIA: Before saving.
  selected = "sam"
  MIA: Ready to save.
  [[mia@sad]]
  MIA: After loading.
end
`;
  const FALLBACK = "template.fallback { backdrop { image } }";
  const BOUND = "template.special #speaker={selected} { portrait { image } }";
  const game = (source: string) =>
    new Game({
      now: () => 0,
      setTimeout: (() => 0) as never,
      resolve: (path: string) => path,
      fetch: async () => "",
      log: () => {},
      program: compile(source),
    } as never);
  const advance = (g: Game, line: string) => {
    for (let i = 0; i < 12 && (g.story.currentText ?? "").trim() !== line; i += 1) {
      g.clickedToContinue();
    }
    expect((g.story.currentText ?? "").trim()).toBe(line);
  };
  const miaPortrait = (g: Game) =>
    (g.module.ui.casts.entries("main") as CastEntry[])
      .find((entry) => entry.speaker === "mia")
      ?.image?.["portrait"]?.findLast((event) => event.control === "show" && event.assets?.length)?.assets;

  test.each([
    ["the same source", `${FALLBACK}\n    ${BOUND}`],
    ["a blank line above the template", `${FALLBACK}\n\n    ${BOUND}`],
    ["the templates reordered", `${BOUND}\n    ${FALLBACK}`],
  ])("a saved cast entry made from a bound #speaker template keeps it after loading into %s", (_, after) => {
    const saving = game(boundCast(`${FALLBACK}\n    ${BOUND}`));
    saving.start();
    advance(saving, "Before saving.");
    expect(miaPortrait(saving)).toEqual(["mia@happy"]);
    advance(saving, "Ready to save.");
    (saving.story as any).variablesState.$("selected", "sam");
    saving.module.ui.refreshLayouts();
    const saved = saving.saveHere();
    expect(saved).not.toBeNull();
    const loaded = game(boundCast(after));
    expect(loaded.loadToResume(saved!.data)).toBe(true);
    loaded.start();
    advance(loaded, "After loading.");
    expect(miaPortrait(loaded)).toEqual(["mia@sad"]);
  });

  const ALPHA = "    template.dialogue.alpha #variant=a { text }";
  const BETA = "    template.dialogue.beta { text }";
  const reorderable = (templates: string[]) => `${CHARACTERS}
layout phone {
  stream {
${templates.join("\n")}
  }
}

scene start
  [[open phone]]
  MIA [a]: one
  MIA: two
  MIA: three
  MIA: four
end
`;
  const resume = async (source: string, save?: string) => {
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (g: Game) => {
        if (save !== undefined) expect(g.loadToResume(save)).toBe(true);
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    return h;
  };
  const mountedTemplates = (h: Awaited<ReturnType<typeof resume>>) => {
    interface Node {
      name: string;
      children: Node[];
    }
    const visit = (node: Node): string[] => {
      const [tag, , name] = node.name.split(" ");
      return tag === "template" ? [name ?? ""] : node.children.flatMap(visit);
    };
    return visit((h.game.module.ui as unknown as { _root: Node })._root);
  };
  const savedAfterThree = async () => {
    const h = await resume(reorderable([ALPHA, BETA]));
    for (let i = 0; i < 12 && (h.game.story.currentText ?? "").trim() !== "three"; i += 1) {
      await clickToContinue(h);
    }
    expect((h.game.story.currentText ?? "").trim()).toBe("three");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    return saved!.data;
  };

  test.each([
    ["the templates reordered", [BETA, ALPHA]],
    ["the templates reordered and one restyled inside", [BETA, "    template.dialogue.alpha #variant=a { text { opacity = 0.5 } }"]],
  ])("a saved stream's entries mount the templates they were made from after loading into %s", async (_, after) => {
    const h = await resume(reorderable(after as string[]), await savedAfterThree());
    expect(mountedTemplates(h)).toEqual(["alpha", "beta", "beta"]);
  });

  test("a stream template with a bound #speaker that matches takes the line without opening another layout", async () => {
    const h = await resume(`${CHARACTERS}
store selected = "mia"

layout phone {
  stream {
    template.dialogue.alpha #speaker={selected} { text }
  }
}

scene start
  [[open phone]]
  MIA: one
  MIA: two
end
`);
    for (let i = 0; i < 12 && (h.game.story.currentText ?? "").trim() !== "two"; i += 1) {
      await clickToContinue(h);
    }
    expect(mountedTemplates(h)).toEqual(["alpha", "alpha"]);
    const mounted = (h.game.module.ui as unknown as { _mountedLayouts: Map<string, unknown> })._mountedLayouts;
    expect([...mounted.keys()]).not.toContain("dialogue");
  });

  test("a component named template does not take over a stream's entries", async () => {
    const h = await resume(`${CHARACTERS}
component template {
  banner
}

layout phone {
  stream {
    template.dialogue.alpha { text }
  }
}

scene start
  [[open phone]]
  MIA: one
  MIA: two
end
`);
    for (let i = 0; i < 12 && (h.game.story.currentText ?? "").trim() !== "two"; i += 1) {
      await clickToContinue(h);
    }
    expect(mountedTemplates(h)).toEqual(["alpha", "alpha"]);
  });
});

describe("routing and resuming read a template the way the stream that holds it does (#3206)", () => {
  const begin = async (source: string, save?: string) => {
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: (g: Game) => {
        g.context.system.previewing = undefined;
        if (save !== undefined) {
          expect(g.loadToResume(save)).toBe(true);
        }
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.start();
    await flushMicrotasks(10);
    return h;
  };
  const shownNow = (h: Awaited<ReturnType<typeof begin>>) =>
    ((coordinator(h)?._instructions?.text?.dialogue ?? []) as { text: string }[]).map((i) => i.text).join("");
  const reach = async (h: Awaited<ReturnType<typeof begin>>, line: string) => {
    for (let i = 0; i < 100 && shownNow(h) !== line; i += 1) {
      await tick(h, 100);
    }
    expect(shownNow(h)).toBe(line);
  };
  const mountedLayouts = (h: Awaited<ReturnType<typeof begin>>) => [
    ...(h.game.module.ui as unknown as { _mountedLayouts: Map<string, unknown> })._mountedLayouts.keys(),
  ];
  const phoneEntries = (h: Awaited<ReturnType<typeof begin>>) =>
    (h.game.module.ui.streams.entries("phone") as StreamEntry[]).map((entry) => [
      (entry.text["dialogue"] ?? []).map((e) => e.text).join(""),
      Boolean(entry.carried),
    ]);

  test("a line that opens its stream's layout on the same beat is read with the component's argument", async () => {
    const h = await begin(`${CHARACTERS}
component feed(who) {
  stream { template.dialogue #speaker={who} { text } }
}

layout phone { feed("mia") }

scene start
  [[open phone]] MIA: First line.
end
`);
    await reach(h, "First line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({ layouts: mountedLayouts(h), entries: phoneEntries(h) }).toEqual({
      layouts: expect.not.arrayContaining(["dialogue"]),
      entries: [["First line.", false]],
    });
    expect(mountedLayouts(h)).toContain("phone");
  });

  test.each([
    ["alone", ""],
    ["beside an unlimited template", "template.dialogue.fallback { text }"],
  ])("a variant template limited to another speaker does not claim the line's layout %s", async (_, fallback) => {
    const h = await begin(`${CHARACTERS}
layout phone {
  stream {
    template.dialogue #variant=side #speaker=mia { text }
    ${fallback}
  }
}

scene start
  SAM [side]: Wrong speaker.
end
`);
    await reach(h, "Wrong speaker.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({ phone: mountedLayouts(h).includes("phone"), dialogue: mountedLayouts(h).includes("dialogue") }).toEqual({
      phone: false,
      dialogue: true,
    });
  });

  const FEED = `component feed(who) {
  stream { template.dialogue #speaker={who} { text } }
}`;
  test.each([
    ["an enclosing component passes its own parameter on", `${FEED}

component outer(person) {
  feed(person)
}`, `outer("mia")`],
    ["an enclosing component passes one of two parameters on", `${FEED}

component outer(person, spare) {
  feed(person)
}`, `outer("mia", "unused")`],
    ["an enclosing component with a parameter passes a constant", `${FEED}

component outer(spare) {
  feed("mia")
}`, `outer("unused")`],
    ["the argument is text", FEED, "feed(`mia`)"],
    ["another argument needs story code", `store calls = 0

function count_arg()
  calls = calls + 1
  return "x"
end

component feed(who, unused) {
  stream { template.dialogue #speaker={who} { text } }
}`, `feed("mia", count_arg())`],
    ["the argument is a loop variable", `${FEED}

store people = { "mia" }`, `for person in people do
    feed(person)
  end`],
  ])("a stream reads its component's argument on the beat that opens its layout when %s", async (_, components, call) => {
    const h = await begin(`${CHARACTERS}
${components}

layout phone { ${call} }

scene start
  [[open phone]] MIA: First line.
end
`);
    await reach(h, "First line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({ dialogue: mountedLayouts(h).includes("dialogue"), entries: phoneEntries(h) }).toEqual({
      dialogue: false,
      entries: [["First line.", false]],
    });
  });

  test("a line on the beat that opens its stream's layout shows only in the stream, and the next line too", async () => {
    const h = await begin(`${CHARACTERS}
${FEED}

store people = { "mia" }

layout phone {
  for person in people do
    feed(person)
  end
}

scene start
  [[open phone]] MIA: First line. >
  MIA: Second line.
end
`);
    await reach(h, "First line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    const first = { dialogue: mountedLayouts(h).includes("dialogue"), entries: phoneEntries(h) };
    await finishThenPress(h);
    await reach(h, "Second line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({
      first,
      next: { dialogue: mountedLayouts(h).includes("dialogue"), entries: phoneEntries(h) },
    }).toEqual({
      first: { dialogue: false, entries: [["First line.", false]] },
      next: { dialogue: false, entries: [["First line.", false], ["Second line.", false]] },
    });
  });

  test("a line on the beat that navigates a screen to its stream's layout shows only in the stream", async () => {
    const h = await begin(`${CHARACTERS}
${FEED}

store people = { "mia" }

screen device {
}

layout phone in device {
  for person in people do
    feed(person)
  end
}

scene start
  [[navigate device to phone]] MIA: First line.
end
`);
    await reach(h, "First line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({ dialogue: mountedLayouts(h).includes("dialogue"), entries: phoneEntries(h) }).toEqual({
      dialogue: false,
      entries: [["First line.", false]],
    });
  });

  const COUNTED = `store calls = 0

function count_arg()
  calls = calls + 1
  return "mia"
end

${FEED}

screen device {
  panel {
    text "Device"
  }
}

layout home in device {
  text "Home"
}

layout phone in device {
  feed(count_arg())
}`;
  const uiMessages = (h: Awaited<ReturnType<typeof begin>>) =>
    h.messages.flatMap(function flat(m: any): any[] {
      return (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages)
        ? m.params.messages.flatMap(flat)
        : [m];
    });
  const frameVisibility = (h: Awaited<ReturnType<typeof begin>>, screen: string) => {
    const ui = h.game.module.ui as unknown as { _mountedScreens: Map<string, { element: { id: string } }> };
    const frame = ui._mountedScreens.get(screen)?.element.id;
    return uiMessages(h)
      .filter((m: any) => (m?.method === "ui/create" || m?.method === "ui/update") && m.params?.element === frame)
      .map((m: any) => (m.params.style && "visibility" in m.params.style ? m.params.style.visibility : undefined))
      .filter((value: unknown) => value !== undefined)
      .at(-1);
  };

  test.each([
    ["nothing else", "[[open phone]]"],
    ["a navigate to another layout of its screen", "[[navigate device to home]] [[open phone]]"],
    ["a close of its screen", "[[close device]] [[open phone]]"],
    ["a close of itself", "[[close phone]] [[open phone]]"],
  ])("a layout opened after %s on the same beat is built once and takes the line", async (_, commands) => {
    const h = await begin(`${CHARACTERS}
${COUNTED}

scene start
  ${commands} MIA: First line.
end
`);
    await reach(h, "First line.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({
      phone: mountedLayouts(h).includes("phone"),
      dialogue: mountedLayouts(h).includes("dialogue"),
      entries: phoneEntries(h),
      roots: uiMessages(h).filter((m: any) => m?.method === "ui/create" && /^(layout_)?phone$/.test(m.params?.name)).length,
      frame: frameVisibility(h, "device") ?? null,
    }).toEqual({ phone: true, dialogue: false, entries: [["First line.", false]], roots: 1, frame: null });
  });

  test("routing a line does not run the arguments of a component in a layout that stays closed", async () => {
    const h = await begin(`${CHARACTERS}
store calls = 0

function count_arg()
  calls = calls + 1
  return "mia"
end

component feed(who) {
  stream { template.dialogue #variant=side #speaker={who} { text } }
}

layout phone { feed(count_arg()) }

layout receiver { dialogue { text } }

scene start
  [[open receiver]] MIA [side]: Already received.
end
`);
    await reach(h, "Already received.");
    for (let i = 0; i < 12; i += 1) {
      await tick(h, 100);
    }
    expect({
      phone: mountedLayouts(h).includes("phone"),
      calls: (h.game.story as unknown as { variablesState: { $: (name: string) => unknown } }).variablesState.$("calls"),
    }).toEqual({ phone: false, calls: 0 });
  });

  test("a template's #speaker bound to its component's parameter is read in the mounted stream when routing", async () => {
    const h = await begin(`${CHARACTERS}
component feed(who) {
  stream {
    template.dialogue.alpha #speaker={who} { text }
  }
}

layout phone {
  feed("mia")
}

scene start
  [[open phone]]
  MIA: one >
  MIA: two
end
`);
    await settle(h);
    const ui = h.game.module.ui;
    const report = vi.spyOn(h.game, "reportDiagnostics").mockImplementation(() => {});
    expect(ui.layoutHoldsLine("phone", "dialogue", { speaker: "mia" })).toBe(true);
    expect(report.mock.calls.flatMap(([diagnostics]) => diagnostics.map((d) => d.message))).toEqual([]);
  });

  const MIA_TEMPLATE = "    template.dialogue.alpha #speaker=mia { text }";
  const OTHER = "    template.dialogue.beta { text }";
  test.each([
    ["move", [OTHER, MIA_TEMPLATE]],
    ["restyle in place", [MIA_TEMPLATE.replace("{ text }", "{ text { opacity = 0.5 } }"), OTHER]],
  ] as const)("a save on a cleared run's continued line resumes as one carried entry after the templates %s", async (_, after) => {
    const story = (templates: string[]) => `${CHARACTERS}
layout phone {
  stream {
${templates.join("\n")}
  }
}

stream phone {
  advance = auto
  pause = 0.2s
  stack = bottom
  carry = 1
}

scene start
  [[open phone]]
  MIA: one
  MIA: kept .. >
  [[clear phone]] MIA: .. and more >
  MIA: last
end
`;
    const saving = await begin(story([MIA_TEMPLATE, OTHER]));
    await reach(saving, "kept");
    await finishThenPress(saving);
    await reach(saving, "kept and more");
    const saved = saving.game.saveHere();
    expect(saved).not.toBeNull();
    const edited = await begin(story([...after]), saved!.data);
    await reach(edited, "kept and more");
    expect(phoneEntries(edited)).toEqual([["kept and more", true]]);
  });
});
