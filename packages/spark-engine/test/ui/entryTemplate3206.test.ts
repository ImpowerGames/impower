import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { Game } from "../../src/game/core/classes/Game";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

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
    const h = play(phone("      dialogue.bubble { text }"));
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
