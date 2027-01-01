import { describe, expect, test } from "vitest";
import { evaluationName, replayEvaluation } from "../../src/compiler/validators/ProjectValidationRunner";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { coded, isCoded, reportText } from "../reportText";

const PROJECT = `layout menu {
  slot { home | settings }
}

layout pause {
  slot { settings }
}

layout phone {
  slot { messages }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
  slot { audio | controls }
}

layout audio {
  text "Audio"
}

layout controls {
  text "Controls"
}

layout messages {
  text "Chat"
}

scene start
  [[open audio]]
  [[open messages]]
  Hello.
end
`;

const project = (start: string) => {
  let text = start;
  let version = 1;
  const { compiler, compile } = programCompiler({ [MAIN_URI]: text });
  const reports = (program: any): string[] =>
    Object.values<any[]>(program.diagnostics ?? {})
      .flat()
      .map((d) => reportText(d))
      .sort();
  const keysOf = (table: string) =>
    compiler.validationRunner.evaluations
      .filter((evaluation) => evaluationName(evaluation) === table)
      .map((evaluation) => (evaluation as { key: string }).key)
      .sort();
  return {
    compile: () => ({
      reports: reports(compile().program),
      recomputed: keysOf("layoutPaths"),
      pathsTo: keysOf("layoutPathsTo"),
      lists: keysOf("layoutList"),
      listings: keysOf("layoutsListing"),
      directives: keysOf("open-paths").length,
    }),
    edit(find: string, replace: string) {
      const at = text.indexOf(find);
      expect(at, find).toBeGreaterThanOrEqual(0);
      const position = (offset: number) => {
        const before = text.slice(0, offset).split("\n");
        return { line: before.length - 1, character: before.at(-1)!.length };
      };
      version += 1;
      compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: position(at), end: position(at + find.length) }, text: replace }],
      } as never);
      text = text.slice(0, at) + replace + text.slice(at + find.length);
      const edited = this.compile();
      expect(edited.reports).toEqual(project(text).compile().reports);
      expect(compiler.validationRunner.evaluations.filter((evaluation) => !replayEvaluation(evaluation).matches)).toEqual([]);
      return edited;
    },
  };
};

const opensAt = (name: string, inside: string, path: string) =>
  coded("listed-layout", { layout: name, layout_outer: inside, directive: `[[open ${path}]]` });

describe("the path table of a layout is computed again only when what it lists changed (I-3865)", () => {
  test("an edit to a list recomputes that layout and the layouts that list it", () => {
    const story = project(PROJECT);
    expect(story.compile().reports).toEqual([
      opensAt("audio", "settings", "menu to settings to audio"),
      opensAt("messages", "phone", "phone to messages"),
    ]);
    const { recomputed, pathsTo } = story.edit("slot { audio | controls }", "slot { audio }");
    expect(recomputed).toEqual(["menu", "pause", "settings"]);
    expect(pathsTo).toEqual(["audio"]);
    expect(story.edit("slot { audio }", "slot { controls }").reports).toEqual([
      opensAt("messages", "phone", "phone to messages"),
    ]);
  });

  test("an edit to an outer list recomputes that layout alone", () => {
    const story = project(PROJECT);
    story.compile();
    const { recomputed, pathsTo } = story.edit("slot { messages }", "slot { messages | home }");
    expect(recomputed).toEqual(["phone"]);
    expect(pathsTo).toEqual(["messages"]);
  });

  test("a layout that nothing lists, added, renamed or taken out, recomputes no other list or path and checks no directive again", () => {
    const story = project(PROJECT);
    story.compile();
    const popup = 'layout popup {\n  text "Hi"\n}\n\n';
    for (const [find, replace, own] of [
      ["scene start", `${popup}scene start`, ["popup"]],
      ["layout popup", "layout toast", ["toast"]],
      [popup.replace("popup", "toast"), "", []],
    ] as const) {
      const { recomputed, pathsTo, lists, listings, directives } = story.edit(find, replace);
      expect([recomputed, pathsTo, lists, listings]).toEqual([[], [], own, []]);
      expect(directives).toBe(0);
    }
  });

  test.each([
    ["text in a layout with a list", 'text "Settings"', 'text "Options"'],
    ["text in a listed layout", 'text "Audio"', 'text "Sound"'],
    ["an element beside the text of a listed layout", 'text "Home"', 'text "Home"\n  button "Go"'],
    ["a line of the story", "Hello.", "Hello again."],
  ])("an edit to %s recomputes none", (_, find, replace) => {
    const story = project(PROJECT);
    story.compile();
    expect(story.edit(find, replace).recomputed).toEqual([]);
  });

  test("an edit that closes a circle, and one that opens it again, read as a fresh compile does", () => {
    const story = project(PROJECT);
    story.compile();
    expect(story.edit("slot { audio | controls }", "slot { audio | menu }").reports).toContain(
      coded("slot-cycle", { layout: "settings", chain: "`settings` lists `menu`, which lists `settings`" }),
    );
    expect(story.edit("slot { audio | menu }", "slot { audio | controls }").reports).toEqual([
      opensAt("audio", "settings", "menu to settings to audio"),
      opensAt("messages", "phone", "phone to messages"),
    ]);
  });
});

describe("the checks on elements and pictures reach a listed layout (I-3865)", () => {
  const reportsOf = (text: string) => project(text).compile().reports;

  test("a bare parenthetical is reported unless a layout listed beside its line holds the element it writes to", () => {
    const text = (page: string, elsewhere: string) => `override config.interpreter {
  fallbacks = { layer = "portrait", channel = "sound", text = "margin_note" }
}

layout letter {
  content #kind=action {
    text
  }
  slot { page }
}

layout page {
  ${page}
}

layout elsewhere {
  ${elsewhere}
}

scene start
  A young man (age 18) looks up.
end
`;
    const offScreen = (page: string, elsewhere: string) =>
      reportsOf(text(page, elsewhere)).filter((report) => report.includes("write-outside-layout"));
    expect(offScreen('text "Page"', "margin_note { text }")).toEqual([
      expect.stringContaining(coded("write-outside-layout", { target: "margin_note", layout: "action" })),
    ]);
    expect(offScreen("margin_note { text }", 'text "Else"')).toEqual([]);
  });

  test("a style's picture is checked against an element of a listed layout", () => {
    const text = (ribbon: string) => `layout menu {
  panel {
    slot { gallery }
  }
}

layout gallery {
  ${ribbon}
}

define style.menu {
  (>> panel) {
    (ribbon) {
      image = "ui_box"
    }
  }
}

scene start
  Hello.
end
`;
    const missing = (ribbon: string) => reportsOf(text(ribbon)).filter((report) => isCoded(report, "style-image-holder"));
    expect(missing("ribbon")).toEqual([coded("style-image-holder", { target: "menu panel ribbon" })]);
    expect(missing("ribbon { image }")).toEqual([]);
  });

  test("a picture in a layout's style is checked against that layout's own parts", () => {
    const text = (ribbon: string) => `layout gallery {
  ${ribbon}
}

define style.gallery {
  (> ribbon) { image = "ui_box" }
}

override style.textbox {
  (> background) { image = "ui_box" }
}

scene start
  Hello.
end
`;
    const missing = (ribbon: string) => reportsOf(text(ribbon)).filter((report) => isCoded(report, "style-image-holder"));
    const background = coded("style-image-holder", { target: "textbox > background" });
    expect(missing("ribbon")).toEqual([coded("style-image-holder", { target: "gallery > ribbon" }), background]);
    expect(missing("ribbon { image }")).toEqual([background]);
  });

  test("a style's picture is checked again when the slot that lists its element moves or lists another layout", () => {
    const text = (subject: string) => `layout menu {
  panel {
  }
  slot { gallery }
}

layout gallery {
  ribbon
}

layout other {
  ribbon { image }
}

define style.${subject} {
  (ribbon) {
    image = "ui_box"
  }
}

scene start
  Hello.
end
`;
    const missing = ({ reports }: { reports: string[] }) => reports.filter((report) => isCoded(report, "style-image-holder"));
    const nested = project(text("panel"));
    expect(missing(nested.compile())).toEqual([]);
    const outside = "  panel {\n  }\n  slot { gallery }";
    const inside = "  panel {\n    slot { gallery }\n  }";
    expect(missing(nested.edit(outside, inside))).toEqual([coded("style-image-holder", { target: "panel ribbon" })]);
    expect(missing(nested.edit(inside, outside))).toEqual([]);

    const listed = project(text("menu"));
    expect(missing(listed.compile())).toEqual([coded("style-image-holder", { target: "menu ribbon" })]);
    expect(missing(listed.edit("slot { gallery }", "slot { other }"))).toEqual([]);
    expect(missing(listed.edit("slot { other }", "slot { gallery }"))).toEqual([
      coded("style-image-holder", { target: "menu ribbon" }),
    ]);
  });
});
