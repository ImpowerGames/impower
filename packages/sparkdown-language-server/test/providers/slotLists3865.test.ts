import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test, vi } from "vitest";
import { type TextEdit } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { getCodeActions } from "../../src/utils/providers/getCodeActions";
import { getHover } from "../../src/utils/providers/getHover";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";

const PAGES = `layout home {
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
`;

const story = (menu: string, line = "", rest = "") => `${menu}

${PAGES}
${rest}
scene start
  ${line}
  Hello.
end
`;

const OWN = ["home", "settings", "audio", "controls", "menu"];

describe("completion inside a slot's list (I-3865)", { timeout: 60_000 }, () => {
  const PROGRAM = compileProject(story("layout menu {\n  slot { home }\n}"));

  const offered = (menu: string, rest = "", program = PROGRAM) => {
    const at = complete(story(menu, "", rest), { program });
    return { ...at, own: at.labels.filter((label) => OWN.includes(label)) };
  };

  test.each([
    ["right after the brace", "layout menu {\n  slot { @1 }\n}", ["home", "settings", "audio", "controls"]],
    ["in an empty pair", "layout menu {\n  slot {@1}\n}", ["home", "settings", "audio", "controls"]],
    ["after a bar", "layout menu {\n  slot { home | @1 }\n}", ["settings", "audio", "controls"]],
    ["after a bar with a name after it", "layout menu {\n  slot { home | @1 | audio }\n}", ["settings", "controls"]],
    ["over a name being typed", "layout menu {\n  slot { home | se@1 }\n}", ["settings", "audio", "controls"]],
    ["after a bar on a line of its own", "layout menu {\n  slot {\n    | home\n    | @1\n  }\n}", ["settings", "audio", "controls"]],
    ["inside an element", "layout menu {\n  panel {\n    slot { @1 }\n  }\n}", ["home", "settings", "audio", "controls"]],
    ["after a comment", "layout menu {\n  slot {\n    -- pages\n    @1\n  }\n}", ["home", "settings", "audio", "controls"]],
    ["after a block comment", "layout menu {\n  slot { --[[ pages ]] @1 }\n}", ["home", "settings", "audio", "controls"]],
    ["after a doc comment", "layout menu {\n  slot {\n    --- pages\n    @1\n  }\n}", ["home", "settings", "audio", "controls"]],
    ["after a bar and a doc comment", "layout menu {\n  slot {\n    | home\n    | --- next\n    @1\n  }\n}", ["settings", "audio", "controls"]],
  ])("%s", (_, menu, expected) => {
    const { own, labels, detail } = offered(menu);
    expect(own).toEqual(expected);
    expect(labels.filter((label) => ["main", "loading", "ending"].includes(label))).toEqual([]);
    expect(detail(expected[0]!)).toBe("layout");
  });

  test.each([
    ["in the layout's body", "layout menu {\n  sl@1\n}", true],
    ["inside an element", "layout menu {\n  panel {\n    @1\n  }\n}", true],
    ["in a layout the engine manages", "layout main {\n  sl@1\n}", false],
  ])("the word itself is offered where a layout can hold a list: %s", (_, menu, expected) => {
    const { labels } = offered(menu);
    expect(labels).toContain("text");
    expect(labels.includes("slot")).toBe(expected);
  });

  test("leaves out a layout that would show the one being written, directly or through others", () => {
    const { own } = offered("layout menu {\n  slot { home }\n}", "layout sound {\n  slot { @1 }\n}\n");
    expect(own).toEqual(["menu", "home", "settings", "audio", "controls"]);
    const text = story("layout menu {\n  slot { settings }\n}").replace('text "Audio"', "slot { @1 }");
    const through = complete(text, { program: compileProject(story("layout menu {\n  slot { settings }\n}")) });
    expect(through.labels.filter((label) => OWN.includes(label))).toEqual(["home", "controls"]);
  });

  test("the name typed so far is replaced, and nothing beside it", () => {
    const { items } = offered("layout menu {\n  slot { home | se@1 }\n}");
    const line = story("layout menu {\n  slot { home | se }\n}").split("\n")[1]!;
    expect(items.find(({ label }) => label === "settings")?.textEdit).toEqual({
      range: { start: { line: 1, character: line.indexOf("se") }, end: { line: 1, character: line.indexOf("se") + 2 } },
      newText: "settings",
    });
  });

  test.each([
    ["the first name", "slot { @1home | audio }", "slot { settings | audio }"],
    ["a name after a bar", "slot { audio | @1home }", "slot { audio | settings }"],
    ["a name with no space before it", "slot { audio |@1home }", "slot { audio |settings }"],
    ["a name on a line of its own", "slot {\n    | audio\n    | @1home\n  }", "slot {\n    | audio\n    | settings\n  }"],
  ])("right before %s, a chosen name takes its place and the names already listed are left out", (_, list, expected) => {
    const menu = `layout menu {\n  ${list}\n}`;
    const { own, items } = offered(menu);
    expect(own).toEqual(["settings", "controls"]);
    const document = TextDocument.create(URI, "sparkdown", 1, story(menu.replace("@1", "")));
    const { textEdit } = items.find(({ label }) => label === "settings")!;
    expect(TextDocument.applyEdits(document, [textEdit as TextEdit])).toBe(story(`layout menu {\n  ${expected}\n}`));
  });

  test.each([
    ["after a name, where a bar belongs", "layout menu {\n  slot { home @1 }\n}"],
    ["in a component's `slot`", "component card {\n  slot { @1 }\n}"],
    ["in `main`", "replace layout main {\n  slot { @1 }\n}"],
  ])("offers nothing %s", (_, block) => {
    expect(offered(block).labels).toEqual([]);
  });

  test("offers nothing before the project's first compile", () => {
    expect(complete(story("layout menu {\n  slot { @1 }\n}")).labels).toEqual([]);
  });
});

describe("completion after `to` for a layout with a list (I-3865)", { timeout: 60_000 }, () => {
  const MENU = "layout menu {\n  slot { settings | home }\n}";

  const after = (line: string) => {
    const source = story(MENU, line);
    return complete(source, { program: compileProject(source.replace("@1", "")) });
  };

  test.each([
    ["[[open menu to @1]]", ["settings", "home"]],
    ["[[open menu to ho@1]]", ["settings", "home"]],
    ["[[open menu to settings to @1]]", ["audio", "controls"]],
    ["[[open menu to home to @1]]", []],
    ["[[open audio to @1]]", []],
  ])("%s offers what the name before it lists, the default first", (line, expected) => {
    const { items, labels, detail } = after(line);
    expect(labels).toEqual(expected);
    expect([...items].sort((a, b) => a.sortText!.localeCompare(b.sortText!)).map(({ label }) => label)).toEqual(expected);
    expect(items.filter(({ preselect }) => preselect).map(({ label }) => label)).toEqual(expected.slice(0, 1));
    if (expected.length > 0) {
      expect(expected.map(detail)).toEqual(["layout, default", "layout"]);
    }
  });

  test.each([
    ["[[open @1]]", ["menu"]],
    ["[[close @1]]", ["menu"]],
    ["[[clear @1]]", ["home", "settings", "audio", "controls", "menu"]],
  ])("%s offers a listed layout only where its bare name is right", (line, expected) => {
    expect(after(line).labels.filter((label) => OWN.includes(label)).sort()).toEqual([...expected].sort());
  });

  test("`to` is offered after a layout that has a list, and not after one that has none", () => {
    expect(after("[[open menu @1]]").labels).toContain("to");
    expect(after("[[open menu to settings @1]]").labels).toContain("to");
    expect(after("[[open menu to home @1]]").labels).not.toContain("to");
    expect(after("[[open menu @1 to home]]").labels).not.toContain("to");
    expect(after("[[open home @1]]").labels).not.toContain("to");
  });
});

describe("the hover on a slot's list (I-3865)", { timeout: 60_000 }, () => {
  const hoverAt = async (text: string, needle: string, word = needle) => {
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(URI)!;
    const at = text.indexOf(needle) + needle.indexOf(word) + 1;
    const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), compileProject(text), undefined, document.positionAt(at));
    return hover ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) } : null;
  };

  const MENU = "layout menu {\n  slot { home | settings }\n}";

  test("on `slot`, names the default and the directive that shows another", async () => {
    const hover = await hoverAt(story(MENU), "slot {");
    expect(hover?.marked).toBe("slot");
    expect(hover?.value).toContain(
      "One of the layouts listed here shows at a time. `home` is the default, so it shows when `menu` opens. `[[open menu to settings]]` shows `settings` in its place.",
    );
    expect(hover?.value).toContain("Layouts.md#63-layouts-inside-a-layout");
  });

  test("on the `slot` of a layout that is listed itself, gives the full path", async () => {
    const hover = await hoverAt(story(MENU), "slot { audio");
    expect(hover?.value).toContain("`audio` is the default");
    expect(hover?.value).toContain("`[[open menu to settings to controls]]` shows `controls` in its place.");
  });

  test("on a name, gives the path that opens it here", async () => {
    const listed = await hoverAt(story(MENU), "| settings", "settings");
    expect(listed?.marked).toBe("settings");
    expect(listed?.value).toContain("`[[open menu to settings]]` shows `settings` here.");
    expect(listed?.value).not.toContain("default");
    expect((await hoverAt(story(MENU), "{ home", "home"))?.value).toContain(
      "It is the default, so `[[open menu]]` shows it too.",
    );
  });

  test("on the name of a kind's layout, keeps the hover that layout has", async () => {
    const hover = await hoverAt(story("layout letter {\n  slot { home | note }\n}", "", "layout note {\n  note { text }\n}\n"), "| note", "note");
    expect(hover?.value).toContain("A line written with `@note:` goes to every open layout that holds an element named `note`");
    expect(hover?.value).toContain("`[[open letter to note]]` shows `note` here.");
  });

  test("shows nothing about a list while the block does not parse, and in a component the hover is the one it had", async () => {
    const about = async (text: string, needle = "slot") => (await hoverAt(text, needle))?.value ?? "";
    const filled = story("component card {\n  slot body\n}\n\nlayout menu {\n  card {\n    fill body {\n      slot { home | settings }\n    }\n  }\n}");
    expect(await about(filled, "fill body")).toBe("");
    expect(await about(filled, "slot { home")).toContain("`home` is the default");
    expect(await about(`layout menu {\n  slot { home | settings\n}\n\n${PAGES}`)).not.toContain("listed here");
    expect(await about(story("layout menu {\n  slot { home, settings }\n}"))).not.toContain("listed here");
    expect(await about(story("component card {\n  slot { home | settings }\n}"))).toBe(await about(story("component card {\n  slot\n}")));
  });
});

describe("the full-path quick fix (I-3865)", { timeout: 60_000 }, () => {
  const MENU = "layout menu {\n  slot { home | settings }\n}\n\nlayout pause {\n  slot { settings }\n}";

  const reported = (text: string) =>
    (compileProject(text).diagnostics?.[URI] ?? []).filter(({ code }) => code === "listed-layout");

  const fixes = (text: string, diagnostics = reported(text)) => {
    const document = TextDocument.create(URI, "sparkdown", 1, text);
    return getCodeActions(document, diagnostics).map(({ title, edit }) => ({
      title,
      line: TextDocument.applyEdits(document, edit!.changes![URI]!).split("\n").find((line) => line.includes("[[")),
    }));
  };

  test("gives one fix for each path in declaration order, and keeps the line's clauses", () => {
    expect(fixes(story(MENU, "[[open settings]]"))).toEqual([
      { title: "Change to `[[open menu to settings]]`", line: "  [[open menu to settings]]" },
      { title: "Change to `[[open pause to settings]]`", line: "  [[open pause to settings]]" },
    ]);
    expect(fixes(story(MENU, "[[open settings using fade over 0.5 with shake wait]] You look."))).toEqual([
      {
        title: "Change to `[[open menu to settings using fade over 0.5 with shake wait]]`",
        line: "  [[open menu to settings using fade over 0.5 with shake wait]] You look.",
      },
      {
        title: "Change to `[[open pause to settings using fade over 0.5 with shake wait]]`",
        line: "  [[open pause to settings using fade over 0.5 with shake wait]] You look.",
      },
    ]);
  });

  test("writes every step of a deeper path, and keeps the steps already written", () => {
    expect(fixes(story(MENU, "[[open controls]]")).map(({ line }) => line)).toEqual([
      "  [[open menu to settings to controls]]",
      "  [[open pause to settings to controls]]",
    ]);
    expect(fixes(story(MENU, "[[open settings to controls]]")).map(({ line }) => line)).toEqual([
      "  [[open menu to settings to controls]]",
      "  [[open pause to settings to controls]]",
    ]);
  });

  test.each([
    ["[[open controls wait]]"],
    ["[[ open  controls  using fade over 0.5 ]]"],
    ["[[open controls using fade over 0.5s after 1 ease linear with shake over 2 wait]]"],
    ["[[open settings to controls using fade]]"],
  ])("the directive the fix writes for %s has no report", (line) => {
    const errors = (text: string) => (compileProject(text).diagnostics?.[URI] ?? []).map(({ message }) => message);
    const [fix] = fixes(story(MENU, line));
    expect(errors(story(MENU, fix!.line!.trim()))).toEqual([]);
  });

  test.each([
    ["[[open settings in menu]]"],
    ["[[open settings using fade bogus]]"],
    ["[[open settings to home]]"],
    ["[[open settings wait 0.5]]"],
  ])("is not offered on %s, where the path would leave another mistake on the line", (line) => {
    expect(reported(story(MENU, line))).toHaveLength(1);
    expect(fixes(story(MENU, line))).toEqual([]);
  });

  test("gives one fix when a `screen` and a layout of the same name both show the layout", () => {
    const boxes = `screen box {\n  slot\n}\n\nlayout box {\n  slot { item }\n}\n\nlayout item in box {\n  text "Item"\n}`;
    expect(fixes(story(boxes, "[[open item]]"))).toEqual([
      { title: "Change to `[[open box to item]]`", line: "  [[open box to item]]" },
    ]);
  });

  test("is not offered when the line changed since the report, for `close`, or for a layout that is in no list", () => {
    const diagnostics = reported(story(MENU, "[[open settings]]"));
    expect(diagnostics).toHaveLength(1);
    expect(fixes(story(MENU, "[[open settling]]"), diagnostics)).toEqual([]);
    expect(fixes(story(MENU, "[[open settings wait]]"), diagnostics)).toEqual([]);
    expect(fixes(story(MENU, "[[close settings]]"))).toEqual([]);
    expect(reported(story(MENU, "[[open menu]]"))).toEqual([]);
  });
});

describe("a name in a slot's list is a reference to its layout (I-3865)", { timeout: 60_000 }, () => {
  const TEXT = story(
    "layout menu {\n  slot { home | settings }\n}\n\nlayout pause {\n  slot {\n    | settings\n  }\n}",
    "[[open menu to settings to audio]] [[open pause to settings]] [[clear settings]]",
  );
  const LINES = TEXT.split("\n");

  const setup = () => {
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    documents.set({ textDocument: { uri: URI, text: TEXT, version: 1, languageId: "sparkdown" } });
    const workspace = {
      annotations: (uri: string) => documents.annotations(uri),
      document: (uri: string) => documents.get(uri),
      tree: (uri: string) => documents.tree(uri),
      uris: () => [...documents.keys()],
      compilerConfig: undefined,
      findFiles: () => [],
    } as any;
    return { documents, workspace };
  };

  const PLACES: [string, string][] = [
    ["a list on one line", "| settings }"],
    ["a list over several lines", "| settings\n"],
    ["the declaration", "layout settings"],
    ["a path", "to settings to"],
  ];

  const positionIn = (needle: string) => {
    const before = TEXT.slice(0, TEXT.indexOf(needle) + needle.indexOf("settings") + 1).split("\n");
    return { line: before.length - 1, character: before.at(-1)!.length };
  };

  const places = (ranges: { start: { line: number; character: number }; end: { character: number } }[]) =>
    ranges
      .map(({ start, end }) => `${start.line}: ${LINES[start.line]!.slice(start.character, end.character)}`)
      .sort();

  const ALL = LINES.flatMap((line, at) => [...line.matchAll(/\bsettings\b/g)].map(() => `${at}: settings`)).sort();

  test.each(PLACES)("find references from %s", (_, needle) => {
    const { documents, workspace } = setup();
    const { references } = getReferences(documents.get(URI), documents.tree(URI), undefined, workspace, positionIn(needle), {
      searchOtherFiles: false,
      includeDeclaration: true,
      includeInterdependent: false,
      includeLinks: false,
    });
    expect(places((references ?? []).map(({ range }) => range))).toEqual(ALL);
  });

  test.each(PLACES)("rename from %s changes the name in every list and path", (_, needle) => {
    const { documents, workspace } = setup();
    const edits = getRenameEdits(undefined, documents.get(URI), documents.tree(URI), undefined, workspace, "options", positionIn(needle));
    const changes = edits?.changes?.[URI] ?? [];
    expect(changes.every(({ newText }) => newText === "options")).toBe(true);
    expect(places(changes.map(({ range }) => range))).toEqual(ALL);
  });
});
