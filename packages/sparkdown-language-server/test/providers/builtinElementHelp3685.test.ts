import GRAMMAR_DEFINITION from "@impower/sparkdown/language/sparkdown.language-grammar.json";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { CompletionItemKind, type MarkupContent } from "vscode-languageserver";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const HANG_GUARD = 120000;

const REST = `
layout home {
  home_page { text "Home" }
}

replace component card {
  body { caption }
}

replace component badge {
  text "New"
}

scene start
end
`;

const projectWith = (body: string) => `${body}\n${REST}`;

const typedIn = (keyword: string, typed: string, after = "") =>
  projectWith(`${keyword} hall {\n  ${typed}@0${after}\n}\n`);

const compiled = (marked: string) => compileProject(marked.replace("@0", ""));

const grammarNames = () => {
  const { match } = GRAMMAR_DEFINITION.repository.BuiltinComponentName;
  return /\(\?:([a-z0-9_]+(?:\|[a-z0-9_]+)+)\)/.exec(match)![1]!.split("|");
};

describe("completion of the builtin elements", () => {
  test.each([
    ["ord", ["orderedlist"]],
    ["tab", ["table", "tablehead", "tablebody", "tablefoot", "tablerow"]],
    ["fold", ["foldout"]],
  ])(
    "`%s` offers its elements and not itself",
    (typed, expected) => {
      const source = typedIn("layout", typed);
      const found = complete(source, { program: compiled(source) });
      expect(found.labels).toEqual(expect.arrayContaining(expected));
      expect(found.labels).not.toContain(typed);
    },
    HANG_GUARD,
  );

  test.each(["layout", "component"])(
    "a %s body offers every builtin element once, with its documentation",
    (keyword) => {
      const source = typedIn(keyword, "");
      const { items } = complete(source, { program: compiled(source) });
      for (const name of grammarNames()) {
        const offered = items.filter((item) => item.label === name);
        expect(offered, name).toHaveLength(1);
        expect((offered[0]!.documentation as MarkupContent)?.value, name).toBeTruthy();
        expect(offered[0]!.labelDetails?.description, name).toBe("element");
      }
    },
    HANG_GUARD,
  );

  test("the elements are offered before a program has compiled", () => {
    expect(complete(typedIn("layout", "ord")).labels).toContain("orderedlist");
  });

  test("a class, a property value and content offer no elements", () => {
    for (const typed of ["row.tab", "row #gap=tab", 'text "tab']) {
      expect(complete(typedIn("layout", typed)).labels, typed).not.toContain("table");
    }
  });
});

describe("the author's own elements beside the builtin ones", () => {
  test(
    "a word is not offered back from the program compiled before or after it was typed",
    () => {
      for (const [before, now] of [
        ["or", "ord"],
        ["orde", "ord"],
        ["ord", "ord"],
      ]) {
        const { labels } = complete(typedIn("layout", now!), {
          program: compiled(typedIn("layout", before!)),
        });
        expect(labels, before).toContain("orderedlist");
        expect(labels, before).not.toContain(before);
        expect(labels, before).not.toContain(now);
      }
    },
    HANG_GUARD,
  );

  test(
    "a cursor inside the word offers neither the word nor its part",
    () => {
      const source = typedIn("layout", "or", "d");
      const { labels } = complete(source, { program: compiled(source) });
      expect(labels).not.toContain("ord");
      expect(labels).not.toContain("or");
    },
    HANG_GUARD,
  );

  test(
    "names written elsewhere stay offered, in the same layout and in others",
    () => {
      const source = projectWith(
        `replace layout main {\n  toolbar { text "x" }\n  tool@0\n  sidebar { status_line }\n}\n`,
      );
      const { labels } = complete(source, { program: compiled(source) });
      for (const name of ["toolbar", "sidebar", "status_line", "home_page", "body", "card"]) {
        expect(labels).toContain(name);
      }
      expect(labels).not.toContain("tool");
      for (const placement of ["slot", "fill", "template"]) {
        expect(labels).not.toContain(placement);
      }
    },
    HANG_GUARD,
  );

  test(
    "a finished name stays offered when the same name is written elsewhere",
    () => {
      for (const body of [
        "toolbar@0\n  row { toolbar }",
        "home_page@0",
      ]) {
        const source = projectWith(`replace layout main {\n  ${body}\n}\n`);
        const { labels } = complete(source, { program: compiled(source) });
        expect(labels).toContain(body.slice(0, body.indexOf("@0")));
      }
    },
    HANG_GUARD,
  );

  test(
    "an old element named after a kind of line is not offered again, and a component of that name is",
    () => {
      const old = "replace layout main {\n  dialogue { text }\n  row { title }\n  @0\n}\n\nlayout side {\n  action { text }\n}\n";
      const { labels } = complete(projectWith(old), { program: compiled(projectWith(old)) });
      expect(labels).toEqual(expect.arrayContaining(["content", "row"]));
      for (const kind of ["dialogue", "title", "action"]) {
        expect(labels, kind).not.toContain(kind);
      }
      const named = projectWith(`${old}\ncomponent title {\n  text "Mine"\n}\n`);
      const { items } = complete(named, { program: compiled(named) });
      expect(items.filter((item) => item.label === "title").map((item) => item.kind)).toEqual([CompletionItemKind.Class]);
    },
    HANG_GUARD,
  );

  test(
    "a component named after a builtin element is refused, and the builtin one stays offered",
    () => {
      const source = `${typedIn("layout", "tab")}\ncomponent table {\n  text "Mine"\n}\n`;
      const { items } = complete(source, { program: compiled(source) });
      const tables = items.filter((item) => item.label === "table");
      expect(tables).toHaveLength(1);
      expect(tables[0]!.kind).toBe(CompletionItemKind.Property);
      expect(tables[0]!.documentation).toBeDefined();
    },
    HANG_GUARD,
  );
});

const hoverOn = async (marked: string, program?: SparkProgram) => {
  const index = marked.indexOf("@0");
  const text = marked.replace("@0", "");
  const uri = "file:///element-hover.sd";
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    program,
    undefined,
    document.positionAt(index),
  );
  return hover
    ? {
        value: (hover.contents as MarkupContent).value,
        marked: document.getText(hover.range!),
      }
    : null;
};

const cursorIn = (name: string) => `${name.slice(0, 1)}@0${name.slice(1)}`;

describe("hover on a builtin element", () => {
  test("every builtin element is described where it is written", async () => {
    for (const name of grammarNames()) {
      const hover = await hoverOn(`replace layout main {\n  ${cursorIn(name)}\n}\n`);
      expect(hover?.marked, name).toBe(name);
      expect(hover?.value, name).toMatch(/\S/);
    }
  });

  test(
    "every event a description names is one an element can handle",
    async () => {
      const events = new Set<string>();
      for (const name of grammarNames()) {
        const hover = await hoverOn(`replace layout main {\n  ${cursorIn(name)}\n}\n`);
        for (const [, event] of hover!.value.matchAll(/@([a-z]+)/g)) {
          events.add(event!);
        }
      }
      expect(events).toContain("click");
      const refusalsOf = (event: string) =>
        Object.values(
          compileProject(projectWith(`replace layout main {\n  box @${event}={ local x = 1 }\n}\n`))
            .diagnostics ?? {},
        )
          .flat()
          .filter(({ code }) => code === "unknown-event");
      expect(refusalsOf("nonsense")).toHaveLength(1);
      for (const event of events) {
        expect(refusalsOf(event), event).toEqual([]);
      }
    },
    HANG_GUARD,
  );

  test.each(["layout", "component"])(
    "a nested element in a %s body is described",
    async (keyword) => {
      const hover = await hoverOn(
        `${keyword} hall {\n  table { ${cursorIn("tablefoot")}.totals { tablerow { cell "1" } } }\n}\n`,
      );
      expect(hover?.marked).toBe("tablefoot");
      expect(hover?.value).toContain("tablerow");
    },
  );

  test("foldout says that its quoted text becomes the label", async () => {
    const hover = await hoverOn(`replace layout main {\n  ${cursorIn("foldout")} "More" { text "x" }\n}\n`);
    expect(hover?.marked).toBe("foldout");
    expect(hover?.value).toContain("foldoutlabel");
  });

  test("the author's own names, classes and content are not described", async () => {
    for (const body of [
      "t@0oolbar { text }",
      "table_@0view",
      "tables@0",
      "row.t@0able",
      'text "t@0able"',
      "row #gap=t@0able",
    ]) {
      expect(await hoverOn(`replace layout main {\n  ${body}\n}\n`), body).toBeNull();
    }
  });

  test(
    "a component named after a builtin element is refused, and the builtin one stays described",
    async () => {
      const source = `replace layout main {\n  ${cursorIn("table")}\n}\n\ncomponent table {\n  text "Mine"\n}\n`;
      expect(await hoverOn(source, compiled(source))).toEqual(await hoverOn(source.slice(0, source.indexOf("component"))));
    },
    HANG_GUARD,
  );
});

const COMPONENTS = ["card", "badge", "nav", "grid", "group", "dropdown", "search", "fileinput", "container", "prose", "hint"];

const inLayout = (typed: string, after = "") => `replace layout main {
  ${typed}
}

${after}scene start
end
`;

const documented = (item: { documentation?: unknown } | undefined) => (item?.documentation as MarkupContent | undefined)?.value;

describe("the built-in components (I-3608)", () => {
  test(
    "each is offered once with its description, before and after a compile, and described on hover",
    async () => {
      const source = inLayout("@0");
      for (const program of [undefined, compiled(source)]) {
        const { items } = complete(source, program ? { program } : {});
        for (const name of COMPONENTS) {
          const offered = items.filter((item) => item.label === name);
          expect(offered.map(({ kind, labelDetails }) => [kind, labelDetails?.description]), name).toEqual([[CompletionItemKind.Class, "component"]]);
          const hover = await hoverOn(inLayout(cursorIn(name)), program);
          expect(hover?.marked, name).toBe(name);
          expect(hover?.value, name).toMatch(/\S/);
          expect(documented(offered[0]), name).toBe(hover?.value);
        }
      }
    },
    HANG_GUARD,
  );

  test(
    "every component of the built-in definitions is among them",
    () => {
      expect(Object.keys(compiled(inLayout("@0")).sparkle?.components ?? {}).sort()).toEqual([...COMPONENTS].sort());
    },
    HANG_GUARD,
  );

  test(
    "the author's own version is offered beside them without the built-in description",
    async () => {
      const source = inLayout("@0", 'replace component card {\n  text "Mine"\n}\n\ncomponent plaque {\n  text "Mine"\n}\n\n');
      const program = compiled(source);
      const { items } = complete(source, { program });
      for (const name of ["card", "plaque"]) {
        const offered = items.filter((item) => item.label === name);
        expect(offered.map(({ kind }) => kind), name).toEqual([CompletionItemKind.Class]);
        expect(documented(offered[0]), name).toBeUndefined();
        expect(await hoverOn(source.replace("@0", cursorIn(name)), program), name).toBeNull();
      }
      expect(documented(items.find((item) => item.label === "badge"))).toBeTruthy();
    },
    HANG_GUARD,
  );

  test("their names are not described where they are a class or a word of a text", async () => {
    for (const body of ["box.c@0ard", 'text "c@0ard"', "c@0ards"]) {
      expect(await hoverOn(inLayout(body)), body).toBeNull();
    }
  });

  test("`select` takes the options, and `dropdown` says so", async () => {
    expect((await hoverOn(inLayout(cursorIn("select"))))?.value).toContain("option");
    expect((await hoverOn(inLayout(cursorIn("dropdown"))))?.value).toContain("`select`");
  });
});
