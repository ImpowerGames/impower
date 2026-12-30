import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compileSource } from "./compileSnapshot";
import { coded, reportText } from "../reportText";


type UiType = "layout" | "component";

function lowered(source: string, type: UiType, name: string) {
  const entry = compileSource(source).find(
    (e) => e.block?.context?.[type]?.[name],
  );
  const sparkle =
    type === "layout"
      ? entry?.block?.sparkle?.layouts?.[name]
      : entry?.block?.sparkle?.components?.[name];
  return {
    struct: entry?.block?.context?.[type]?.[name],
    tree: normalize(sparkle) as any,
  };
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "span" || k === "exprId") continue;
      out[k] = normalize(v);
    }
    return out;
  }
  return value;
}

function everything(source: string) {
  return compileSource(source)
    .filter(
      (e) => e.block?.context?.["layout"] || e.block?.context?.["component"],
    )
    .map((e) => ({
      context: e.block?.context,
      sparkle: normalize(e.block?.sparkle),
    }));
}

const URI = "file:///main.sd";

interface Found {
  message: string;
  severity: number | undefined;
  line: number;
  text: string;
}

function diagnosticsOf(text: string): Found[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}scene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map((d) => {
    const { start, end } = d.range;
    return {
      message: reportText(d),
      severity: d.severity,
      line: start.line,
      text:
        start.line === end.line
          ? lines[start.line]!.slice(start.character, end.character)
          : lines[start.line]!.slice(start.character),
    };
  });
}

const errorsOf = (text: string) =>
  diagnosticsOf(text).filter((d) => d.severity === 1);

describe("a brace body lowers as its multiline blocks", () => {
  test("bare words remain separate elements before quoted content", () => {
    const source = 'layout main {\ncolumn row text "First"\n}\n';
    const tree = lowered(source, "layout", "main").tree;
    expect(tree.children.map((child: any) => child.tag)).toEqual(["column", "row", "text"]);
    expect(tree.children[2].content).toEqual([{ kind: "literal", text: "First" }]);
    expect(errorsOf(source)).toEqual([]);
  });

  test("trailing comments preserve both text children and block ownership", () => {
    const source = 'layout main {\ncolumn { -- ignored }\ntext "First" -- ignored }\ntext "Last"\n}\n}\n';
    const column = lowered(source, "layout", "main").tree.children[0];
    expect(column.children.map((child: any) => child.content)).toEqual([
      [{ kind: "literal", text: "First" }],
      [{ kind: "literal", text: "Last" }],
    ]);
    expect(errorsOf(source)).toEqual([]);
  });

  test("nested blocks, classes, content and props", () => {
    const indented = lowered(
      `layout hud {
  column.panel #child_gap=8 {
    text.heading_text "Inventory"
    row.item_look {
      image #src={icon}
      button "Use" @click=use_item
    }
    choice.0 {
      text
    }
    content #kind=title {
      stroke
      text
    }
  }
}
`,
      "layout",
      "hud",
    );
    const braced = lowered(
      `layout hud {
  column.panel #child_gap=8 {
    text.heading_text "Inventory"
    row.item_look {
      image #src={icon}
      button "Use" @click=use_item
    }
    choice.0 { text }
    content #kind=title { stroke; text }
  }
}
`,
      "layout",
      "hud",
    );
    expect(indented.struct).toBeDefined();
    expect(braced.struct).toEqual(indented.struct);
    expect(braced.tree).toEqual(indented.tree);
  });

  test("`if`, `for` with `else` and `match` inside a block, with blocks in their branches", () => {
    const indented = `layout inventory {
  column.panel {
    if busy then
      text "busy"
    elseif done then
      row.done {
        text "done"
      }
    else
      text "idle"
    end
    for item_look in bag do
      row.item_look {
        image #src={item_look.icon}
        text "{item_look.name}"
        button "Use" @click=use_item(item_look)
      }
    else
      text.empty "Your bag is empty."
    end
    match mode do
      case 1
        row.one {
          text "one"
        }
      case 2
        text "two"
      else
        text "other"
    end
    text "after"
  }
}
`;
    const braced = `layout inventory {
  column.panel {
    if busy then
      text "busy"
    elseif done then
      row.done { text "done" }
    else
      text "idle"
    end
    for item_look in bag do
      row.item_look {
        image #src={item_look.icon}
        text "{item_look.name}"
        button "Use" @click=use_item(item_look)
      }
    else
      text.empty "Your bag is empty."
    end
    match mode do
      case 1
        row.one {
          text "one"
        }
      case 2
        text "two"
      else
        text "other"
    end
    text "after"
  }
}
`;
    const a = lowered(indented, "layout", "inventory");
    const b = lowered(braced, "layout", "inventory");
    expect(b.tree).toEqual(a.tree);
    expect(b.struct).toEqual(a.struct);
    const column = b.tree.children[0];
    expect(column.children.map((c: any) => c.kind)).toEqual([
      "if",
      "for",
      "match",
      "element",
    ]);
    const [ifNode, forNode, matchNode] = column.children;
    expect(ifNode.branches[1].children[0].children[0].tag).toBe("text");
    expect(ifNode.else[0].tag).toBe("text");
    expect(forNode.children[0].classes).toEqual(["item_look"]);
    expect(forNode.children[0].children.map((c: any) => c.tag)).toEqual([
      "image",
      "text",
      "button",
    ]);
    expect(forNode.else[0].classes).toEqual(["empty"]);
    expect(matchNode.cases[0].children[0].children[0].tag).toBe("text");
    expect(matchNode.else[0].tag).toBe("text");
    expect(errorsOf(braced)).toEqual([]);
  });

  test("a component call with a block fills the default slot, and `fill footer { … }` the named one", () => {
    const indented = `component card(title) {
  column {
    text "{title}"
    slot
    slot footer
  }
}

layout main {
  card("Inventory") {
    text "body"
    fill footer {
      button "Ok"
    }
  }
}
`;
    const braced = `component card(title) {
  column {
    text "{title}"
    slot
    slot footer
  }
}

layout main {
  card("Inventory") {
    text "body"
    fill footer { button "Ok" }
  }
}
`;
    expect(everything(braced)).toEqual(everything(indented));
    const call = lowered(braced, "layout", "main").tree.children[0];
    expect(call.tag).toBe("card");
    expect(call.params).toHaveLength(1);
    expect(call.children[0].tag).toBe("text");
    expect(call.children[1]).toEqual({
      kind: "fill",
      name: "footer",
      children: [expect.objectContaining({ tag: "button" })],
    });
    const card = lowered(braced, "component", "card").tree.children[0];
    expect(card.children.slice(1)).toEqual([
      { kind: "slot" },
      { kind: "slot", name: "footer" },
    ]);
  });
});

describe("dotted classes", () => {
  test("`button.primary.large` is a button with two classes", () => {
    for (const source of [
      `layout hud {\n  button.primary.large "Save"\n}\n`,
      `layout hud {\n  row { button.primary.large "Save" }\n}\n`,
    ]) {
      const { tree, struct } = lowered(source, "layout", "hud");
      const button = source.includes("row")
        ? tree.children[0].children[0]
        : tree.children[0];
      expect(button.tag).toBe("button");
      expect(button.classes).toEqual(["primary", "large"]);
      const holder = source.includes("row") ? struct.row : struct;
      expect(holder["button primary large"]).toBe("Save");
    }
  });

  test("`choice.0 { text }` is keyed `choice 0` in the static struct", () => {
    const { struct, tree } = lowered(
      `layout hud {\n  choice.0 { text }\n}\n`,
      "layout",
      "hud",
    );
    expect(struct["choice 0"]).toEqual({ text: {} });
    expect(tree.children[0].tag).toBe("choice");
    expect(tree.children[0].classes).toEqual(["0"]);
  });

  test("a class written after a space is keyed as a glued one", () => {
    const glued = `layout hud {\n  choice.0 { text }\n  mask.shadow_1\n  row.a.b {\n    text\n  }\n}\n`;
    const spaced = `layout hud {\n  choice .0 { text }\n  mask .shadow_1\n  row .a .b {\n    text\n  }\n}\n`;
    expect(everything(spaced)).toEqual(everything(glued));
    expect(Object.keys(lowered(spaced, "layout", "hud").struct)).toEqual(
      expect.arrayContaining(["choice 0", "mask shadow_1", "row a b"]),
    );
    const after = `layout hud {\n  column {\n    image @click=go .b\n    text #w=1 --[[ c ]] .big "Hi"\n  }\n}\n`;
    const before = `layout hud {\n  column {\n    image.b @click=go\n    text.big #w=1 "Hi"\n  }\n}\n`;
    expect(lowered(after, "layout", "hud").struct).toEqual(lowered(before, "layout", "hud").struct);
    expect(lowered(after, "layout", "hud").struct.column).toEqual({ "image b": {}, "text big": "Hi" });
  });

  test("a dotted class is no longer warned about", () => {
    for (const source of [
      `replace layout main {\n  row.hud #gap=12 {\n    text "x"\n  }\n}\n`,
      `replace layout main {\n  text.heading_text "Hi"\n}\n`,
      `replace layout main {\n  row.hud #gap=12 { text.heading_text "x" }\n}\n`,
    ]) {
      expect(diagnosticsOf(source)).toEqual([]);
    }
  });

  test("a style selector keeps its dots", () => {
    const style = compileSource(
      `define style.card {\n  (&.secondary) {\n    color = "blue"\n  }\n  (> text.label) { color = "red" }\n}\n`,
    ).find((e) => e.block?.context?.["style"])?.block?.context?.["style"]?.[
      "card"
    ];
    expect(style["&.secondary"]).toEqual({ color: "blue" });
    expect(style["> text.label"]).toEqual({ color: "red" });
  });
});

describe("one-line blocks", () => {
  test("`content { stroke; text }` has two children", () => {
    const { tree, struct } = lowered(
      `layout hud {\n  content #kind=title { stroke; text }\n}\n`,
      "layout",
      "hud",
    );
    expect(tree.children[0].children.map((c: any) => c.tag)).toEqual([
      "stroke",
      "text",
    ]);
    expect(struct.content).toEqual({ stroke: {}, text: {} });
  });

  test("`#value = {x}` is still a binding", () => {
    const { tree } = lowered(
      `layout hud {\n  row { input #value = {x} }\n}\n`,
      "layout",
      "hud",
    );
    const input = tree.children[0].children[0];
    expect(input.props.value.kind).toBe("binding");
    expect(input.props.value.binding.source).toBe("{x}");
  });

  test("an unquoted prop value or handler name ends at whitespace, `;` or `}`", () => {
    const { tree } = lowered(
      `layout hud {
  row { text "a" #width=5; text "b" }
  row { button @click=go; button @click=stop }
  column #gap=4 { text "c" }
  column #gap=4 .wide { text "d" }
  row { text #width=5}
}
`,
      "layout",
      "hud",
    );
    const [first, second, third, fourth, fifth] = tree.children;
    expect(first.children).toHaveLength(2);
    expect(first.children[0].props.width).toEqual({ kind: "literal", value: 5 });
    expect(first.children[1].content).toEqual([{ kind: "literal", text: "b" }]);
    expect(second.children.map((c: any) => c.events[0].handler)).toEqual([
      { kind: "ref", name: "go" },
      { kind: "ref", name: "stop" },
    ]);
    expect(third.props.gap).toEqual({ kind: "literal", value: 4 });
    expect(third.children[0].content).toEqual([{ kind: "literal", text: "c" }]);
    expect(fourth.classes).toEqual(["wide"]);
    expect(fourth.children).toHaveLength(1);
    expect(fifth.children[0].props.width).toEqual({ kind: "literal", value: 5 });
  });

  test("a brace right after an unquoted value opens the element's block", () => {
    const text = `layout hud {
  text #label=a{ stroke }
  row { text #label=a{ stroke }; text "next" }
}
`;
    const [label, row] = lowered(text, "layout", "hud").tree.children;
    expect(label.props.label).toEqual({ kind: "literal", value: "a" });
    expect(label.children.map((child: any) => child.tag)).toEqual(["stroke"]);
    expect(row.children[0].props.label).toEqual({ kind: "literal", value: "a" });
    expect(row.children[0].children).toHaveLength(1);
    expect(row.children[1].content).toEqual([{ kind: "literal", text: "next" }]);
    expect(errorsOf(text)).toEqual([]);
    expect(errorsOf("layout hud {\n  text #label=a{b} { stroke }\n}\n")).toHaveLength(1);
  });

  test("a comma after an unquoted prop value separates two entries", () => {
    const text = `layout hud {\n  row { text "x" #y=1, text "z"; text #font=a,b }\n}\n`;
    const row = lowered(text, "layout", "hud").tree.children[0];
    expect(row.children.map((c: any) => c.content?.[0]?.text)).toEqual([
      "x",
      "z",
      undefined,
    ]);
    expect(row.children[0].props.y).toEqual({ kind: "literal", value: 1 });
    expect(row.children[2].props.font).toEqual({ kind: "literal", value: "a,b" });
    expect(errorsOf(text)).toEqual([]);
  });

  test("attribute values nest calls three deep and bindings four deep", () => {
    const text = `layout hud {
  row {
    button "Go" @click=use(item_look, max(1, min(2, x))) .wide
    text #x={ {a = {b = {c = 1}}} } "after"
  }
}
`;
    const [button, label] = lowered(text, "layout", "hud").tree.children[0].children;
    expect(button.events[0].handler.binding.source).toBe(
      "use(item_look, max(1, min(2, x)))",
    );
    expect(button.classes).toEqual(["wide"]);
    expect(label.props.x.binding.source).toBe("{ {a = {b = {c = 1}}} }");
    expect(label.content).toEqual([{ kind: "literal", text: "after" }]);
    expect(errorsOf(text)).toEqual([]);
  });

  describe("a brace in an attribute's value, a string or a comment is never a block", () => {
    const closure = (button: any) => button.events[0].handler.binding.source;

    test("a closure with tables nested five deep, on an indented line and in a block", () => {
      const text = `layout hud {
  button "Go" @click={ local t = {a={b={c={}}}} }
  row { button "Go" @click={ local t = {a={b={c={}}}} }; text "after" }
}
`;
      const [button, row] = lowered(text, "layout", "hud").tree.children;
      expect(closure(button)).toBe("{ local t = {a={b={c={}}}} }");
      expect(button.children).toEqual([]);
      expect(closure(row.children[0])).toBe("{ local t = {a={b={c={}}}} }");
      expect(row.children[1].content).toEqual([{ kind: "literal", text: "after" }]);
      expect(errorsOf(text)).toEqual([]);
    });

    test("a single-quoted attribute value", () => {
      const text = `layout hud {
  text #__label='a{b}c'
  row { text #__label='a{b}c' "q" }
}
`;
      const [label, row] = lowered(text, "layout", "hud").tree.children;
      expect(label.props["__label"]).toEqual({ kind: "literal", value: "'a{b}c'" });
      expect(label.children).toEqual([]);
      expect(row.children[0].props["__label"]).toEqual({
        kind: "literal",
        value: "'a{b}c'",
      });
      expect(row.children[0].content).toEqual([{ kind: "literal", text: "q" }]);
      expect(errorsOf(text)).toEqual([]);
    });

    test("Luau long strings and long comments in a closure or a call", () => {
      const text = `component card(t) {
  text "{t}"
}

layout hud {
  button @click={ print([[a}b]]) }
  button @click={ hp = 1 --[[ } ]] ; hp = 2 }
  card([[a)b{c]])
  row { button @click={ print([==[a}b]==]) } "B"; text "after" }
}
`;
      const [print, comment, call, row] = lowered(text, "layout", "hud").tree.children;
      expect(closure(print)).toBe("{ print([[a}b]]) }");
      expect(closure(comment)).toBe("{ hp = 1 --[[ } ]] ; hp = 2 }");
      expect(call.params).toHaveLength(1);
      expect(call.children).toEqual([]);
      expect(closure(row.children[0])).toBe("{ print([==[a}b]==]) }");
      expect(row.children[1].content).toEqual([{ kind: "literal", text: "after" }]);
      expect(errorsOf(text)).toEqual([]);
    });

    test("a long string of any level, on an indented line and in a block", () => {
      const text = `layout hud {
  button @click={ print([====[a}b]====]) }
  row { button @click={ print([=======[a}b]=======]) } "Go"; text "after" }
}
`;
      const [button, row] = lowered(text, "layout", "hud").tree.children;
      expect(closure(button)).toBe("{ print([====[a}b]====]) }");
      expect(button.classes).toEqual([]);
      expect(closure(row.children[0])).toBe("{ print([=======[a}b]=======]) }");
      expect(row.children[0].content).toEqual([{ kind: "literal", text: "Go" }]);
      expect(row.children[1].content).toEqual([{ kind: "literal", text: "after" }]);
      expect(errorsOf(text)).toEqual([]);
    });

    test("calls nested six deep and closures nested eight deep keep the rest of the line", () => {
      const declarations = `component card(t) {
  slot
}

function f(x)
  return x
end
`;
      const braced = `${declarations}
layout hud {
  card(f(f(f(f(f(1)))))) { text "body" }
  row { button @click={ local t = {a={b={c={d={e={f={}}}}}}} } "Go"; text "after" }
}
`;
      const indented = `${declarations}
layout hud {
  card(f(f(f(f(f(1)))))) {
    text "body"
  }
  row {
    button @click={ local t = {a={b={c={d={e={f={}}}}}}} } "Go"
    text "after"
  }
}
`;
      expect(everything(braced)).toEqual(everything(indented));
      const [call, row] = lowered(braced, "layout", "hud").tree.children;
      expect(call.children.map((c: any) => c.content[0].text)).toEqual(["body"]);
      expect(row.children.map((c: any) => c.content[0].text)).toEqual([
        "Go",
        "after",
      ]);
      expect(errorsOf(braced)).toEqual([]);
    });

    test("inside a block, calls, values and braces nested deeper than that are read whole", () => {
      const text = `component card(t) {
  slot
}

function f(x)
  return x
end

layout a {
  column {
    button @click={ t = {a={b={c={d={e={f={g={h={}}}}}}}}} } "Go"; text "after"
  }
}

layout b {
  column {
    card(f(f(f(f(f(f(1))))))) { text "body" }
  }
}

layout c {
  column {
    button @click=f(f(f(f(f(f(f(1))))))) { text "body" }
  }
}

layout d {
  column {
    text #x=f(f(f(f(f(f(f(1))))))) { text "body" }
  }
}

layout e {
  column {
    text #x={ {a={b={c={d={e={f={g={h={i=1}}}}}}}}} } { text "body" }
  }
}
`;
      expect(errorsOf(text)).toEqual([]);
      for (const name of ["b", "c", "d"]) {
        const [column] = lowered(text, "layout", name).tree.children;
        expect(column.children).toHaveLength(1);
        expect(
          column.children[0].children.map((c: any) => c.content[0].text),
        ).toEqual(["body"]);
      }
      const [handlerColumn] = lowered(text, "layout", "a").tree.children;
      expect(
        handlerColumn.children.map((c: any) => [c.tag, c.content[0].text]),
      ).toEqual([
        ["button", "Go"],
        ["text", "after"],
      ]);
      const [propColumn] = lowered(text, "layout", "e").tree.children;
      expect(propColumn.children).toHaveLength(1);
      expect(
        propColumn.children[0].children.map((c: any) => c.content[0].text),
      ).toEqual(["body"]);
    });

    test("an inline long comment ends at its `]]`", () => {
      const text = `layout hud {\n  row { text "a" --[[ comment ]] ; text "b" }\n}\n`;
      const row = lowered(text, "layout", "hud").tree.children[0];
      expect(row.children.map((c: any) => c.content[0].text)).toEqual(["a", "b"]);
      expect(row.children[0].classes).toEqual([]);
      expect(errorsOf(text)).toEqual([]);
    });
  });

  test("a second block after an element's block is invalid", () => {
    const text = `layout hud {\n  row { text "a" } { text "b" }\n}\n`;
    const row = lowered(text, "layout", "hud").tree.children[0];
    expect(row.children.map((c: any) => c.content[0].text)).toEqual(["a"]);
    expect(errorsOf(text).map((e) => [e.message, e.text])).toEqual([
      [coded("invalid-syntax"), "{"],
    ]);
  });

  test("`foldout \"Level {n}\" { … }` binds `{n}`", () => {
    const { tree } = lowered(
      `layout hud {\n  foldout "Level {n}" { text "x" }\n}\n`,
      "layout",
      "hud",
    );
    const foldout = tree.children[0];
    expect(foldout.content).toEqual([
      { kind: "literal", text: "Level " },
      { kind: "binding", binding: expect.objectContaining({ source: "{n}" }) },
    ]);
    expect(foldout.children[0].tag).toBe("text");
  });

  test("`text \"a\" \"b\"` in a block is keyed `text`, as on an indented line", () => {
    const braced = `layout hud {
  row { text "a" "b"; text "c" #x=1 "d"; label "e" @click=go }
}
`;
    const indented = `layout hud {
  row {
    text "a" "b"
    text "c" #x=1 "d"
    label "e" @click=go
  }
}
`;
    expect(everything(braced)).toEqual(everything(indented));
    expect(lowered(braced, "layout", "hud").struct.row).toEqual({ text: "c", label: "e" });
  });
});

describe("indentation inside a brace block", () => {
  const BODY = [
    "  column.panel #child_gap=8 {",
    "    text.heading_text \"Inventory\"",
    "    for item_look in bag do",
    "      row.item_look {",
    "        image #src={item_look.icon}",
    "        text \"{item_look.name}\"",
    "      }",
    "    else",
    "      text.empty \"Empty\"",
    "    end",
    "    content #kind=title { stroke; text }",
    "  }",
  ];
  const source = (lines: string[]) =>
    `layout hud {\n${lines.join("\n")}\n}\n`;
  const reference = lowered(source(BODY), "layout", "hud");
  const referenceDiagnostics = diagnosticsOf(source(BODY));

  test("the reference reports only that `bag` is not declared", () => {
    expect(referenceDiagnostics.map((d) => d.message)).toEqual([
      coded("unresolved-variable", { name: "bag" }),
    ]);
    expect(reference.tree.children[0].children).toHaveLength(3);
  });

  for (const [label, indent] of [
    ["none", ""],
    ["one space", " "],
    ["a tab", "\t"],
    ["ten spaces", "          "],
  ] as const) {
    test(`re-indenting each line inside the block to ${label} changes nothing`, () => {
      for (let i = 1; i < BODY.length; i += 1) {
        const lines = [...BODY];
        lines[i] = indent + lines[i]!.trimStart();
        const text = source(lines);
        const result = lowered(text, "layout", "hud");
        expect(result.tree).toEqual(reference.tree);
        expect(result.struct).toEqual(reference.struct);
        expect(diagnosticsOf(text)).toEqual(referenceDiagnostics);
      }
    });
  }

  test("every line at no indentation at all changes nothing", () => {
    const lines = BODY.map((l, i) => (i === 0 ? l : l.trimStart()));
    const result = lowered(source(lines), "layout", "hud");
    expect(result).toEqual(reference);
    expect(diagnosticsOf(source(lines))).toEqual(referenceDiagnostics);
  });
});

describe("mismatched braces and `end`", () => {
  test("a missing `}` inside a branch is reported and the next declaration compiles", () => {
    const text = `layout hud {
  column {
    if busy then
      row {
        text "busy"
    else
      text "idle"
    end
  }
}

layout after {
  text "after"
}
`;
    const errors = errorsOf(text);
    expect(errors).toEqual([
      expect.objectContaining({
        line: 3,
        text: "{",
        message: coded("unclosed-layout-block"),
      }),
    ]);
    const hud = lowered(text, "layout", "hud").tree;
    const ifNode = hud.children[0].children[0];
    expect(ifNode.branches[0].children[0].children[0].tag).toBe("text");
    expect(ifNode.else[0].content).toEqual([{ kind: "literal", text: "idle" }]);
    expect(lowered(text, "layout", "after").tree.children[0].tag).toBe("text");
  });

  test("a missing `end` inside a block is reported and the next declaration compiles", () => {
    const text = `layout hud {
  column {
    for item_look in bag do
      text "{item_look}"
  }
  text "after column"
}

layout after {
  text "after"
}
`;
    const errors = errorsOf(text);
    expect(errors).toEqual([
      expect.objectContaining({
        line: 2,
        message: coded("unclosed-layout-loop"),
      }),
    ]);
    const hud = lowered(text, "layout", "hud").tree;
    expect(hud.children.map((c: any) => c.tag)).toEqual(["column", "text"]);
    expect(hud.children[0].children[0].kind).toBe("for");
    expect(lowered(text, "layout", "after").tree.children[0].tag).toBe("text");
  });

  test("an indented header, a `-` item_look and a block with no element are invalid", () => {
    const text = `layout hud {
  column {
    - text
    row:
    { text "x" }
  }
}
`;
    expect(
      errorsOf(text)
        .map((e) => [e.message, e.line, e.text])
        .sort((a, b) => (a[1] as number) - (b[1] as number)),
    ).toEqual([
      [coded("invalid-syntax"), 2, "-"],
      [coded("unread-layout-line"), 3, ":"],
      [coded("invalid-syntax"), 4, "{"],
    ]);
  });
});
