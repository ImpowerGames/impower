import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const TREE_LINE_FORM =
  "A line in a layout, component or screen is an element or a control block: write the element's content after its name (`image \"black\"`), a prop on its head (`stage #color=white`) and its children in a block (`stage { … }`).";

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}\nscene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  const errors = (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === 1)
    .map((d) => {
      const { start, end } = d.range;
      return {
        line: start.line,
        endLine: end.line,
        text: lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
        message: typeof d.message === "string" ? d.message : d.message.value,
      };
    });
  return { program, errors };
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "span" || k === "exprId") continue;
      out[k] = strip(v);
    }
    return out;
  }
  return value;
}

const LINES = [
  { line: 'image = "black"', head: "image =" },
  { line: "color = white", head: "color =" },
  { line: "stage = {\n      backdrop { image \"black\" }\n    }", head: "stage =" },
];

const TREES = [
  { kind: "layout", header: "layout hud", channel: "layouts", name: "hud" },
  { kind: "component", header: "component card", channel: "components", name: "card" },
  { kind: "screen", header: "screen main", channel: "screens", name: "main" },
] as const;

describe("a tree body reads no `name = value` or `name = { … }` line (I-3310)", () => {
  for (const tree of TREES) {
    for (const { line, head } of LINES) {
      test(`\`${head}\` in a ${tree.kind} reports one error on its line and adds nothing`, () => {
        const withLine = compile(`${tree.header} {\n  row {\n    ${line}\n  }\n}\n`);
        const without = compile(`${tree.header} {\n  row {\n  }\n}\n`);
        expect(withLine.errors).toEqual([{ line: 2, endLine: 2, text: head, message: TREE_LINE_FORM }]);
        expect(without.errors).toEqual([]);
        const sparkle = (program: typeof withLine.program) =>
          strip((program.sparkle as any)?.[tree.channel]?.[tree.name]);
        expect(sparkle(withLine.program)).toBeDefined();
        expect(sparkle(withLine.program)).toEqual(sparkle(without.program));
      });
    }
  }

  test("a line with `:` after a name, or a header ending in `:`, reports the same error and adds nothing", () => {
    const valued = compile(`layout hud {\n  column {\n    image: black\n    text "a"\n  }\n}\n`);
    expect(valued.errors).toEqual([{ line: 2, endLine: 2, text: "image:", message: TREE_LINE_FORM }]);
    const column = strip(valued.program.sparkle?.layouts?.["hud"]) as any;
    expect(column.children[0].children.map((child: any) => child.tag)).toEqual(["text"]);
    const header = compile(`layout hud {\n  row:\n}\n`);
    expect(header.errors).toEqual([{ line: 1, endLine: 1, text: ":", message: TREE_LINE_FORM }]);
  });

  test("a quoted name before `=` or `:` after an element is a tree line, not a continuation of that element", () => {
    const withLines = compile(`layout hud {\n  row {\n    block\n    "stage" = {\n      text "x"\n    }\n    "title": "x"\n  }\n}\n`);
    const without = compile(`layout hud {\n  row {\n    block\n  }\n}\n`);
    expect(withLines.errors).toEqual([
      { line: 3, endLine: 3, text: '"stage" =', message: TREE_LINE_FORM },
      { line: 6, endLine: 6, text: '"title":', message: TREE_LINE_FORM },
    ]);
    expect(strip(withLines.program.sparkle?.layouts?.["hud"])).toEqual(strip(without.program.sparkle?.layouts?.["hud"]));
  });

  test("an `=` in an element's head, before its block or anywhere else, reports the same error on the `=`", () => {
    for (const head of ["block.hero", 'block #background_color="white"', 'button "Go" @click={ go() }']) {
      const { errors } = compile(`function go() end\nlayout hud {\n  ${head} = {\n    text "x"\n  }\n}\n`);
      expect(errors, head).toEqual([{ line: 2, endLine: 2, text: "=", message: TREE_LINE_FORM }]);
    }
  });

  test("an `=` after a closure attribute that ends on a later line reports the same error, and the block stays the element's", () => {
    const blocks = [
      `button @click={\n    go()\n  } = {\n    text "x"\n  }`,
      `input #value={\n    x\n  } = {\n    text "x"\n  }`,
    ];
    for (const element of blocks) {
      const { program, errors } = compile(`store x = ""\nfunction go() end\nlayout hud {\n  ${element}\n}\n`);
      expect(errors, element).toEqual([{ line: 5, endLine: 5, text: "=", message: TREE_LINE_FORM }]);
      const tree = strip(program.sparkle?.layouts?.["hud"]) as any;
      expect(tree.children, element).toHaveLength(1);
      expect(tree.children[0].children.map((child: any) => child.tag), element).toEqual(["text"]);
    }
    const trailing = compile(`function go() end\nlayout hud {\n  button @click={\n    go()\n  } =\n  text "after"\n}\n`);
    expect(trailing.errors).toEqual([{ line: 4, endLine: 4, text: "=", message: TREE_LINE_FORM }]);
  });

  test("head parts between a closure attribute's later `}` and an `=` leave the block and the next line where they belong", () => {
    const blocks = [
      `button @click={\n    go()\n  } .hero = {\n    text "x"\n  }`,
      `button @click={\n    go()\n  } "Go" = {\n    text "x"\n  }`,
      `input #value={\n    x\n  } .hero = {\n    text "x"\n  }`,
    ];
    for (const element of blocks) {
      const { program, errors } = compile(`store x = ""\nfunction go() end\nlayout hud {\n  ${element}\n}\n`);
      expect(errors, element).toEqual([{ line: 5, endLine: 5, text: "=", message: TREE_LINE_FORM }]);
      const tree = strip(program.sparkle?.layouts?.["hud"]) as any;
      expect(tree.children[0].children.map((child: any) => child.tag), element).toEqual(["text"]);
    }
    const trailing = compile(`function go() end\nlayout hud {\n  button @click={\n    go()\n  } .hero =\n  text "after"\n}\n`);
    expect(trailing.errors).toEqual([{ line: 4, endLine: 4, text: "=", message: TREE_LINE_FORM }]);
    const tree = strip(trailing.program.sparkle?.layouts?.["hud"]) as any;
    expect(tree.children.map((child: any) => child.tag)).toEqual(["button", "text"]);
    expect(tree.children[0].content).toBeUndefined();
  });

  test("a line with a name and `=` and no value reports the same error and leaves the block whole", () => {
    const withLine = compile(`layout hud {\n  row {\n    a =\n    text "after"\n  }\n}\n`);
    const without = compile(`layout hud {\n  row {\n    text "after"\n  }\n}\n`);
    expect(withLine.errors).toEqual([{ line: 2, endLine: 2, text: "a =", message: TREE_LINE_FORM }]);
    expect(strip(withLine.program.sparkle?.layouts?.["hud"])).toEqual(strip(without.program.sparkle?.layouts?.["hud"]));
  });

  test("a value with commas or with a brace inside a string stays in its one line", () => {
    const values = [
      '"Inter", sans-serif',
      "rgba(0, 0, 0, 0.5)",
      "linear-gradient(red, blue)",
      "'a } b'",
      "`x } y`",
      "[[a } b]]",
      "{ text 'a } b' }",
    ];
    for (const value of values) {
      const withLine = compile(`layout hud {\n  row {\n    name = ${value}\n    text "after"\n  }\n}\n`);
      const without = compile(`layout hud {\n  row {\n    text "after"\n  }\n}\n`);
      expect(withLine.errors, value).toEqual([{ line: 2, endLine: 2, text: "name =", message: TREE_LINE_FORM }]);
      expect(strip(withLine.program.sparkle?.layouts?.["hud"]), value).toEqual(strip(without.program.sparkle?.layouts?.["hud"]));
    }
  });

  test("the error's message names only the forms a tree line takes", () => {
    expect(TREE_LINE_FORM).not.toMatch(/ = /);
  });

  test("an attribute keeps its `=`", () => {
    const { program, errors } = compile(
      `store x = ""\nfunction go() end\nlayout hud {\n  column #child_gap=16 {\n    input #value = {x} @click={ go() }\n  }\n}\n`,
    );
    expect(errors).toEqual([]);
    const column = strip(program.sparkle?.layouts?.["hud"]) as any;
    expect(column.children[0].props.child_gap).toEqual({ kind: "literal", value: 16 });
    expect(column.children[0].children[0].props.value.kind).toBe("binding");
    expect(column.children[0].children[0].events[0].event).toBe("click");
  });
});
