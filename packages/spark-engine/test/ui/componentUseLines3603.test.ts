import { holdsLine, variantLayoutKinds } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import { drawnElements } from "./harness/drawnElements";
import { storyWays, type Harness } from "./harness/storyWays";
import { wire } from "./harness/wireMessages";

const PICTURES = ["mia@happy", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const { played, previewed, everyWay } = storyWays({ assets: PICTURES as never });

const story = (layouts: string, lines: string) => `store flag = true

define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}

${layouts}
scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const layoutsOpen = (h: Harness): string[] =>
  [...((h.game.module.ui as any)._mountedLayouts as Map<string, { name: string }>).values()].map(({ name }) => name).filter(
    (name) => !["main", "loading", "ending"].includes(name),
  );

const created = (h: Harness): { name: string; attributes?: Record<string, unknown> }[] =>
  (wire(h.messages) as any[]).filter((m) => m?.method === "ui/create").map(({ params }) => params);

const createdNames = (h: Harness): string[] => created(h).map(({ name }) => String(name ?? ""));

const PLAIN = `component spoken {
  content #kind=dialogue { text }
}
`;

describe("the line props on a component's use act on its outer element (I-3603)", () => {
  test("a line's variant opens the layout whose component use carries it, in play, in a preview and in the compiler", async () => {
    const source = story(
      `${PLAIN}
layout phone {
  spoken.incoming #variant=receive
}
`,
      `MIA [receive]: hello
       MIA: plainly`,
    );
    for (const h of [await played(source, "hello"), await previewed(source, "hello")]) {
      expect(layoutsOpen(h)).toEqual(["phone"]);
      expect(drawnElements(h)("dialogue")).toEqual(["hello"]);
      expect(variantLayoutKinds(h.game.program.sparkle, "phone", "receive")).toEqual(["dialogue", "incoming"]);
    }
    expect(layoutsOpen(await played(source, "plainly"))).not.toContain("phone");
  });

  test("a component used by another component passes the variant on, and the use's variant wins over the body's", async () => {
    const source = story(
      `component spoken {
  content #kind=dialogue #variant=send { text }
}

component message {
  spoken.inner
}

layout phone {
  message #variant=receive
}
`,
      "MIA [receive]: hello",
    );
    const h = await played(source, "hello");
    expect(layoutsOpen(h)).toEqual(["phone"]);
    expect(variantLayoutKinds(h.game.program.sparkle, "phone", "send")).toEqual([]);
  });

  test.each([
    ["`spoken` takes a line beside a plain element of its kind", "spoken", ["hello", "hello"]],
    ["a component around it takes the line too", "message", ["hello", "hello"]],
    ["a class on the use gives the line to the plain element alone", "spoken.big", ["hello"]],
    ["a class in the body does too", "marked", ["hello"]],
  ])("the component's name is not a class the author wrote: %s", async (_, use, drawn) => {
    const source = story(
      `${PLAIN}
component message {
  spoken
}

component marked {
  content.marked #kind=dialogue { text }
}

layout phone {
  content #kind=dialogue { text }
  ${use}
  content #kind=action { text }
}
`,
      `[[open phone]]
       MIA: hello
       She waits.`,
    );
    const { play } = await everyWay(source, "hello", "She waits.", (h) => drawnElements(h)("dialogue"));
    expect(play).toEqual(drawn);
  });

  const NAMED_AFTER_KINDS: [name: string, component: string, use: string, line: string, kind: string][] = [
    ["dialogue", "component dialogue {\n  box.bubble { text }\n}", "dialogue", "MIA: Chapter", "dialogue"],
    ["title", "component title {\n  box.bubble { text }\n}", "title", "^: Chapter", "title"],
    ["title, passed its text", "component title(label) {\n  text.bubble \"{label}\"\n}", 'title("Inventory")', "^: Chapter", "title"],
  ];

  test.each(NAMED_AFTER_KINDS)("a line passes over a component named after its kind: %s", async (_, component, use, line, kind) => {
    const source = story(
      `${component}

layout gallery {
  ${use}
  box.plain.${kind} { text }
  content #kind=action { text }
}
`,
      `[[open gallery]]
       ${line}
       First line.
       Second line.`,
    );
    const { play } = await everyWay(source, "First line.", "Second line.", (h) => ({
      bubble: drawnElements(h)("bubble"),
      plain: drawnElements(h)("plain"),
    }));
    expect(play).toEqual({ bubble: use.includes("(") ? [] : [""], plain: ["Chapter"] });
  });

  test.each(NAMED_AFTER_KINDS)("a line no layout takes still goes to its kind's own layout: %s", async (_, component, use, line, kind) => {
    const source = story(
      `${component}

layout gallery {
  ${use}
  content #kind=action { text }
}
`,
      `[[open gallery]]
       She sits.
       ${line}
       First line.`,
    );
    const h = await previewed(source, kind === "dialogue" ? "Chapter" : "First line.");
    expect(layoutsOpen(h)).toEqual(kind === "dialogue" ? ["gallery", "textbox", "dialogue"] : ["gallery"]);
    const written = (wire(h.messages) as any[])
      .filter((m) => m?.method === "ui/write-text" && m.params.instructions?.map((event: any) => event.text ?? "").join("") === "Chapter")
      .map(({ params }) => params.target);
    expect(written).toEqual([kind]);
  });

  test("a line written to a component's name goes nowhere, and one written to a class on its use arrives", async () => {
    const source = story(
      `component card {
  box.panel { text }
}

layout gallery {
  card
  card.note
  content #kind=action { text }
}
`,
      `[[open gallery]]
       @card: To the card.
       @note: To the note.
       First line.
       Second line.`,
    );
    const { play } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("panel"));
    expect(play).toEqual(["", "To the note."]);
  });

  test("`show` and `hide` still find an element by its component's name, and forget it when its layout closes", async () => {
    const source = story(
      `component shot_of {
  photo { image }
}

layout gallery {
  shot_of
  content #kind=action { text }
}

layout other {
  content #kind=action { text }
}
`,
      `[[open gallery]]
       [[show shot_of mia@happy]]
       First line.
       [[hide shot_of]]
       Second line.
       [[show shot_of sam@calm]]
       Third line.
       [[close gallery]]
       [[open other]]
       Fourth line.
       [[close other]]
       [[open gallery]]
       Fifth line.
       Sixth line.`,
    );
    const photo = (h: Harness) => drawnElements(h)("photo");
    const first = await everyWay(source, "First line.", "Second line.", photo);
    expect([first.play, first.after]).toEqual([["mia@happy"], [""]]);
    expect(photo(await played(source, "Third line."))).toEqual(["sam@calm"]);
    const fifth = await everyWay(source, "Fifth line.", "Sixth line.", photo);
    expect(fifth.play).toEqual([""]);
  });

  test("each speaker's line goes to the use that names them", async () => {
    const source = story(
      `${PLAIN}
layout pair {
  spoken.left #speaker=mia
  spoken.right #speaker=sam
}
`,
      `[[open pair]]
       MIA: from mia
       SAM: from sam`,
    );
    const { play, after } = await everyWay(source, "from mia", "from sam", (h) => drawnElements(h)("dialogue"));
    expect(play[0]).toBe("from mia");
    expect(play[1]).toBe("");
    expect(after[1]).toBe("from sam");
    const { program } = (await played(source, "from mia")).game;
    expect(holdsLine(program.sparkle, "pair", "dialogue", { speaker: "mia" })).toBe(true);
    expect(holdsLine(program.sparkle, "pair", "dialogue", { speaker: "bunny" })).toBe(false);
  });

  test.each(["#clear", "#clear={flag}"])("`%s` on a use empties its outer element at the next line", async (clear) => {
    const source = story(
      `component heading_of {
  content #kind=title { text }
}

layout scene_ui {
  content #kind=action { text }
  heading_of.kept
  heading_of.cleared ${clear}
}
`,
      `[[open scene_ui]]
       ^: Chapter
       First line.
       Second line.`,
    );
    const { play, after } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("title"));
    expect(play).toEqual(["Chapter", ""]);
    expect(after).toEqual(["Chapter", ""]);
  });

  test("a live `#clear` on a use reads the loop variable of the caller", async () => {
    const source = story(
      `component heading_of {
  content #kind=title { text }
}

layout scene_ui {
  content #kind=action { text }
  for clears in {false, true} do
    heading_of #clear={clears}
  end
}
`,
      `[[open scene_ui]]
       ^: Chapter
       First line.
       Second line.`,
    );
    const { play, after } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("title"));
    expect(play).toEqual(["Chapter", ""]);
    expect(after).toEqual(["Chapter", ""]);
  });

  test("a live `#clear` in a component's body reads the component's own parameter for each use", async () => {
    const source = story(
      `component heading_of(clears) {
  content #kind=title #clear={clears} { text }
}

layout scene_ui {
  content #kind=action { text }
  for clears in {false, true} do
    heading_of(clears)
  end
}
`,
      `[[open scene_ui]]
       ^: Chapter
       First line.
       Second line.`,
    );
    const { play, after } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("title"));
    expect(play).toEqual(["Chapter", ""]);
    expect(after).toEqual(["Chapter", ""]);
  });

  const SIDE_BY_SIDE = "photo { image }\n  shot_of #clear={flag}\n  shot_of #clear={flag}";
  const IN_A_LOOP = "photo { image }\n  for n in { 1, 2 } do\n    shot_of #clear={flag}\n  end";

  test.each([
    ["one element by number, written side by side", SIDE_BY_SIDE, "photo#2", ["mia@happy", "", "sam@calm"]],
    ["one element by number, in the passes of a loop", IN_A_LOOP, "photo#2", ["mia@happy", "", "sam@calm"]],
    ["one element by the component's name and a number, written side by side", SIDE_BY_SIDE, "shot_of#1", ["mia@happy", "", "sam@calm"]],
    ["one element by the component's name and a number, in the passes of a loop", IN_A_LOOP, "shot_of#1", ["mia@happy", "", "sam@calm"]],
    ["the elements of a component by its name", SIDE_BY_SIDE, "shot_of", ["mia@happy", "sam@calm", "sam@calm"]],
  ])("an emptied element is filled by a picture sent to %s", async (_, body, target, filled) => {
    const source = story(
      `component shot_of {
  photo { image }
}

layout gallery {
  content #kind=action { text }
  ${body}
}
`,
      `[[open gallery]]
       [[show photo mia@happy]]
       She sits.
       She turns.
       flag = false
       [[show ${target} sam@calm]]
       First line.
       Second line.`,
    );
    const { play, after } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("photo"));
    expect(play).toEqual(filled);
    expect(after).toEqual(play);
  });

  test("a line forgets the layout it left, though another holds a component named after its kind", async () => {
    const source = story(
      `component title {
  box.bubble { text }
}

layout gallery {
  box.plain.title { text }
  content #kind=action { text }
}

layout other {
  title
}
`,
      `[[open gallery]]
       [[open other]]
       ^: Chapter
       She sits.
       [[close gallery]]
       She stands.
       [[open gallery]]
       First line.
       Second line.`,
    );
    const { play } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("plain"));
    expect(play).toEqual([""]);
    const savedTitle = async (line: string) => ((await played(source, line)).game.module.ui as any)._state.text?.title;
    expect(await savedTitle("She sits.")).toBeDefined();
    expect(await savedTitle("She stands.")).toBeUndefined();
  });

  test("a picture sent to a component's name takes the place of the one its style draws", async () => {
    const source = story(
      `component shot_of {
  photo { image }
}

define style.shot_of {
  image = "sam@calm"
}

layout gallery {
  shot_of
  photo { image }
  content #kind=action { text }
}
`,
      `[[open gallery]]
       [[show shot_of mia@happy]]
       First line.`,
    );
    const ui = (await played(source, "First line.")).game.module.ui as any;
    expect(ui.styleImages.styleImageReach("shot_of").map((el: { name: string }) => el.name)).toEqual(["photo shot_of"]);
  });

  test("an element with the written `#clear` empties at the next line, though a component names it", async () => {
    const source = story(
      `component card {
  box.panel #clear { text }
}

layout gallery {
  card.note
  content #kind=action { text }
}
`,
      `[[open gallery]]
       @note: To the note.
       First line.
       Second line.
       Third line.`,
    );
    const { after } = await everyWay(source, "First line.", "Second line.", (h) => drawnElements(h)("panel"));
    expect(after).toEqual([""]);
  });

  test("a picture on its way out, or beside a cast, is found by its component's name", async () => {
    const source = story(
      `component shot_of {
  photo { image }
}

layout gallery {
  shot_of
  cast {
    template.actor { shot_of }
  }
  content #kind=action { text }
}
`,
      `[[open gallery]]
       [[show shot_of mia@happy]]
       First line.`,
    );
    const ui = (await played(source, "First line.")).game.module.ui as any;
    const [photo] = ui.textElements("photo");
    ui.timeline.beginExit([photo!]);
    expect(ui.timeline.exiting("shot_of")).toBe(true);
    expect(ui.casts.standing("shot_of", "mia@happy").map(({ key }: { key: string }) => key)).toContain("");
  });

  test.each([
    ["if", "if flag then\n    content #kind=dialogue { text }\n  else\n    row\n  end"],
    ["match", "match flag do\n    case true\n      content #kind=dialogue { text }\n    else\n      row\n  end"],
    ["for", "for n in (if flag then {1} else {}) do\n    content #kind=dialogue { text }\n  end"],
  ])("a use of a component that starts with `%s` takes a line only while its line element shows", async (_, body) => {
    const source = (flag: boolean) =>
      story(
        `component spoken {
  ${body}
}

layout phone {
  spoken.incoming #variant=receive
  content #kind=action { text }
}
`,
        `[[open phone]]
         She sits.
         MIA [receive]: hello
         She waits.`,
      ).replace("store flag = true", `store flag = ${flag}`);
    const read = (h: Harness) => ({
      holds: ["receive", "send"].filter((variant) => h.game.module.ui.showingHoldsLine("phone", "dialogue", { variant })),
      open: layoutsOpen(h).toSorted(),
    });
    const showing = await everyWay(source(true), "hello", "She waits.", read);
    expect(showing.play).toEqual({ holds: ["receive"], open: ["phone"] });
    const hidden = await everyWay(source(false), "hello", "She waits.", read);
    expect(hidden.play).toEqual({ holds: [], open: ["dialogue", "phone", "textbox"] });
  });
});

describe("a component used inside or around a stream (I-3603)", () => {
  test("a use inside a template takes its classes and props in each entry", async () => {
    const source = story(
      `${PLAIN}
layout log {
  stream {
    template.entry { spoken.mine #title="said" }
  }
}
`,
      `[[open log]]
       MIA: one
       MIA: two`,
    );
    const h = await played(source, "two");
    const lines = created(h).filter(({ name }) => name === "dialogue spoken mine");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.map(({ attributes }) => attributes?.["title"])).toEqual(lines.map(() => "said"));
    expect(h.game.module.ui.streams.entries("log")).toHaveLength(2);
  });

  test("a line in an entry passes over a component named after its kind", async () => {
    const source = story(
      `component dialogue {
  box.bubble { text }
}

layout log {
  stream {
    template.entry {
      dialogue
      box.plain.dialogue { text }
    }
  }
}
`,
      `[[open log]]
       MIA: one
       MIA: two`,
    );
    const h = await played(source, "two");
    const written = (wire(h.messages) as any[])
      .filter(({ method, params }) => method === "ui/write-text" && params.instructions?.map((event: any) => event.text ?? "").join("") === "one")
      .flatMap(({ params }) => params.elements);
    const names = new Map(created(h).map((params: any) => [params.element, params.name]));
    expect(written.map((id) => names.get(id))).toEqual(["box plain dialogue"]);
  });

  test("a class on a use inside a template says which lines the template takes", async () => {
    const source = story(
      `component framed {
  box { text }
}

layout log {
  stream {
    template.quiet { framed.action }
    template.loud { framed.dialogue }
  }
}
`,
      `[[open log]]
       MIA: one
       She sits.`,
    );
    const h = await played(source, "She sits.");
    expect(h.game.module.ui.streams.entries("log")).toHaveLength(2);
    expect(createdNames(h)).toContain("box framed dialogue");
    expect(createdNames(h)).toContain("box framed action");
  });

  test("a use whose outer element is a stream sets that stream's props", async () => {
    const source = (use: string) =>
      story(
        `component feed {
  stream {
    template #kind=dialogue { text }
  }
}

layout log {
  content #kind=action { text }
  ${use}
}
`,
        `[[open log]]
         MIA: one
         MIA: two
         [[clear log]]
         She sits.`,
      );
    const kept = async (use: string) =>
      (await played(source(use), "She sits.")).game.module.ui.streams.entries("log").length;
    expect(await kept("feed")).toBe(0);
    expect(await kept("feed.wide #carry=1")).toBe(1);
  });

  test("a use inside a cast's template empties its picture when the use says `#clear`", async () => {
    const source = (clear: string) =>
      story(
        `component face {
  portrait { image }
}

layout stage_ui {
  content #kind=action { text }
  content #kind=dialogue { text }
  cast {
    template.actor { face.shown ${clear} }
  }
}
`,
        `[[open stage_ui]]
         [[mia@happy]]
         MIA: here
         She waits.`,
      );
    const drawnIn = async (clear: string) =>
      (wire((await played(source(clear).replace("[[mia@happy]]", "[[show face mia@happy]]"), "She waits.")).messages) as any[])
        .filter(({ method }) => method === "ui/write-image")
        .filter(({ params }) => (params.instructions ?? []).some((event: any) => event.content?.imageNames === "mia@happy")).length;
    expect(await drawnIn("")).toBeGreaterThan(0);
    const saved = async (clear: string) =>
      ((await played(source(clear).replace("[[mia@happy]]", "[[show face mia@happy]]"), "She waits.")).game.module.ui.casts.entries("stage_ui") as CastEntry[]).map(
        ({ image }) => image?.["face"]?.length ?? 0,
      );
    expect(await saved("")).toEqual([1]);
    expect(await saved("#clear={flag}")).toEqual([0]);
    const pictures = async (clear: string) =>
      ((await played(source(clear), "She waits.")).game.module.ui.casts.entries("stage_ui") as CastEntry[]).map(
        ({ image }) => {
          const last = (image?.["portrait"] ?? []).at(-1);
          return last?.control === "show" ? (last.assets ?? []) : [];
        },
      );
    expect(await pictures("")).toEqual([["mia@happy"]]);
    expect(await pictures("#clear")).toEqual([[]]);
  });
});
