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
  [...((h.game.module.ui as any)._mountedLayouts as Map<string, unknown>).keys()].filter(
    (name) => !["main", "loading", "ending"].includes(name),
  );

const created = (h: Harness): { name: string; attributes?: Record<string, unknown> }[] =>
  (wire(h.messages) as any[]).filter((m) => m?.method === "ui/create").map(({ params }) => params);

const createdNames = (h: Harness): string[] => created(h).map(({ name }) => String(name ?? ""));

const PLAIN = `component spoken {
  dialogue { text }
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
      expect(variantLayoutKinds(h.game.program.sparkle, "phone", "receive")).toEqual(["dialogue", "spoken", "incoming"]);
    }
    expect(layoutsOpen(await played(source, "plainly"))).not.toContain("phone");
  });

  test("a component used by another component passes the variant on, and the use's variant wins over the body's", async () => {
    const source = story(
      `component spoken {
  dialogue #variant=send { text }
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
  dialogue.marked { text }
}

layout phone {
  dialogue { text }
  ${use}
  action { text }
}
`,
      `[[open phone]]
       MIA: hello
       She waits.`,
    );
    const { play } = await everyWay(source, "hello", "She waits.", (h) => drawnElements(h)("dialogue"));
    expect(play).toEqual(drawn);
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
  title { text }
}

layout scene_ui {
  action { text }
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
  title { text }
}

layout scene_ui {
  action { text }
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
  title #clear={clears} { text }
}

layout scene_ui {
  action { text }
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

  test.each([
    ["if", "if flag then\n    dialogue { text }\n  else\n    row\n  end"],
    ["match", "match flag do\n    case true\n      dialogue { text }\n    else\n      row\n  end"],
    ["for", "for n in (if flag then {1} else {}) do\n    dialogue { text }\n  end"],
  ])("a use of a component that starts with `%s` takes a line only while its line element shows", async (_, body) => {
    const source = (flag: boolean) =>
      story(
        `component spoken {
  ${body}
}

layout phone {
  spoken.incoming #variant=receive
  action { text }
}
`,
        `[[open phone]]
         She sits.
         MIA [receive]: hello
         She waits.`,
      ).replace("store flag = true", `store flag = ${flag}`);
    const read = (h: Harness) => ({
      holds: ["receive", "send"].filter((variant) => h.game.module.ui.layoutHoldsLine("phone", "dialogue", { variant })),
      open: layoutsOpen(h).toSorted(),
    });
    const showing = await everyWay(source(true), "hello", "She waits.", read);
    expect(showing.play).toEqual({ holds: ["receive"], open: ["phone"] });
    const hidden = await everyWay(source(false), "hello", "She waits.", read);
    expect(hidden.play).toEqual({ holds: [], open: ["dialogue", "phone"] });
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
    template.dialogue { text }
  }
}

layout log {
  action { text }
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
  action { text }
  dialogue { text }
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
