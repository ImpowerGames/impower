import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents";
import { CLEAR_VALUE, onlyOnStream, STREAM_PROP_VALUES } from "../../src/compiler/syntax/entryTemplates";

const URI = "file:///main.sd";

const script = (line: string) =>
  `store gap = 3
layout hud {
  column {
    ${line}
    text "after"
  }
  text "tail"
}
layout two {
  text "two"
}
scene start
Hi there.
end
`;

const LINE = 3;

function withoutPlaces(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPlaces);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "span" && key !== "exprId")
        .map(([key, held]) => [key, withoutPlaces(held)]),
    );
  }
  return value;
}

function compile(line: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: script(line), version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const found = (program.diagnostics?.[URI] ?? []).map((d) => ({
    line: d.range.start.line,
    lastLine: d.range.end.line,
    marked: script(line).split("\n")[d.range.start.line]!.slice(d.range.start.character, d.range.end.character),
    message: typeof d.message === "string" ? d.message : d.message.value,
  }));
  return {
    layout: withoutPlaces(program.sparkle?.layouts?.["hud"]) as any,
    struct: withoutPlaces(program.context?.["layout"]?.["hud"]) as any,
    messages: found.map((d) => d.message),
    marked: found.map((d) => d.marked),
    elsewhere: found.filter((d) => d.line !== LINE || d.lastLine !== LINE).map((d) => d.message),
  };
}

const entries = (line: string) => compile(line).layout.children[0].children;

const textOf = (element: any) => element.content?.[0]?.text;

describe("a `{` right after an unquoted value opens the element's block (I-4056)", () => {
  test.each(["8", "true", "#fff", "50%", "a.b", "{gap}"])("`#child_gap=%s{` compiles as it does with a space", (value) => {
    const glued = compile(`row #child_gap=${value}{ text "in" }`);
    const spaced = compile(`row #child_gap=${value} { text "in" }`);
    expect(glued).toEqual(spaced);
    expect(glued.messages).toEqual([]);
    expect(textOf(glued.layout.children[0].children[0].children[0])).toBe("in");
  });

  test("a block that goes over several lines opens the same way", () => {
    const glued = compile('row #child_gap=8{\n      text "in"\n    }');
    expect(glued).toEqual(compile('row #child_gap=8 {\n      text "in"\n    }'));
    expect(glued.messages).toEqual([]);
  });

  test.each(["#gap=8", "#gap={gap}", "main #gap={ { { gap } } }", "@click={ local a = 1 }"])("a slot's list after `%s` is the same list glued and spaced", (part) => {
    const glued = compile(`slot ${part}{ two | hud }`);
    const spaced = compile(`slot ${part} { two | hud }`);
    expect(glued.layout).toEqual(spaced.layout);
    expect(glued.messages).toEqual(spaced.messages);
    expect(glued.layout.children[0].children[0].entries).toEqual(["two", "hud"]);
  });

  test("a slot with a list keeps it inside a block that is glued to a value", () => {
    const { layout, messages } = compile("row #child_gap=8{ slot { two } }");
    expect(messages).toEqual([]);
    expect(layout.children[0].children[0].children).toEqual([{ kind: "slot", entries: ["two"] }]);
  });

  test("a handler's name ends at the `{` too", () => {
    const glued = compile('button @click=go{ text "in" }');
    expect(glued.layout).toEqual(compile('button @click=go { text "in" }').layout);
    expect(glued.layout.children[0].children[0].events).toEqual([{ event: "click", handler: { kind: "ref", name: "go" } }]);
  });
});

describe("a `{` right after a value with parentheses opens the element's block (I-4455)", () => {
  test.each([
    ["button @click=go(1)", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go(1)", params: ["event"] } } }] }],
    ["button @click=go({ id = 3 })", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go({ id = 3 })", params: ["event"] } } }] }],
    ["button @click=go({ id = 3 }, f(2))", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go({ id = 3 }, f(2))", params: ["event"] } } }] }],
    ["button @click=go({\n      id = 3\n    }, 2)", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go({\n      id = 3\n    }, 2)", params: ["event"] } } }] }],
    ["button @click=a:b(1)(2)", { events: [{ event: "click", handler: { kind: "call", binding: { source: "a:b(1)(2)", params: ["event"] } } }] }],
    ["button @click=go(1).x", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go(1).x", params: ["event"] } } }] }],
    ["button @click=go<<number>>(1)", { events: [{ event: "click", handler: { kind: "call", binding: { source: "go<<number>>(1)", params: ["event"] } } }] }],
    ["row #color=rgb(1,2,3)", { props: { color: { kind: "literal", value: "rgb(1,2,3)" } } }],
    ["row #width=(100)", { props: { width: { kind: "literal", value: "(100)" } } }],
    ["row #width=(1{2}3)", { props: { width: { kind: "literal", value: "(1{2}3)" } } }],
    ["row #width=calc(1)+2", { props: { width: { kind: "literal", value: "calc(1)+2" } } }],
  ])("`%s{` compiles as it does with a space", (head, expected) => {
    for (const block of ['{ text "in" }', '{text "in"}', '{\n      text "in"\n    }', '{ card(gap) }']) {
      const glued = compile(`${head}${block}`);
      expect([block, glued]).toEqual([block, compile(`${head} ${block}`)]);
      expect(glued.messages).not.toContain("Invalid syntax");
      const [element, after] = glued.layout.children[0].children;
      expect(element).toMatchObject(expected);
      expect(element.children).toHaveLength(1);
      expect(textOf(after)).toBe("after");
    }
  });

  test("a table right after a call's arguments is a block, with and without a space", () => {
    const glued = compile("button @click=go(1){ id = 3 }");
    expect(glued.layout).toEqual(compile("button @click=go(1) { id = 3 }").layout);
    expect(glued.messages).toEqual(compile("button @click=go(1) { id = 3 }").messages);
    expect(entries("button @click=go(1){ id = 3 }")[0].events[0].handler.binding.source).toBe("go(1)");
  });

  test("a brace after an operator opens the block, with and without parentheses before the operator", () => {
    const [plain] = entries("text #x=1+{a=1}");
    const [call] = entries("text #x=f(1)+{a=1}");
    expect(plain.props).toEqual({ x: { kind: "literal", value: "1+" } });
    expect(call.props).toEqual({ x: { kind: "literal", value: "f(1)+" } });
    expect({ ...call, props: {} }).toEqual({ ...plain, props: {} });
    expect(compile("text #x=f(1)+{a=1}").messages).toEqual(compile("text #x=1+{a=1}").messages);
    for (const value of ["1+", "f(1)+"]) {
      const { layout } = compile(`text #x=${value}{ stroke }`);
      expect(layout.children[0].children[0].children.map((element: any) => element.tag)).toEqual(["stroke"]);
    }
  });

  test("the block opens on a line that continues the element, in a nested block and in a slot's list", () => {
    for (const [glued, spaced] of [
      ["row\n      @click=go(1){ text }", "row\n      @click=go(1) { text }"],
      ["row #width=(1){ text #width=(2){ stroke } }", "row #width=(1) { text #width=(2) { stroke } }"],
      ["row { button @click=go(1){ text }; text }", "row { button @click=go(1) { text }; text }"],
      ["row #gap={gap} #width=(1){ text }", "row #gap={gap} #width=(1) { text }"],
      ["slot #gap=(3){ two }", "slot #gap=(3) { two }"],
    ] as const) {
      expect([glued, compile(glued).layout]).toEqual([glued, compile(spaced).layout]);
      expect(compile(glued).messages).toEqual(compile(spaced).messages);
    }
    expect(entries("slot #gap=(3){ two }")[0].entries).toEqual(["two"]);
  });
});

describe("one rule reads every `{…}` value (I-4056)", () => {
  test("a value twelve levels deep is read, and so is the text after it", () => {
    const deep = `${"{ ".repeat(12)}1${" }".repeat(12)}`;
    const { layout, messages } = compile(`row #items={ ${deep} } .wide "over"`);
    const [row, after] = layout.children[0].children;
    expect(messages.filter((message) => !message.includes("Unrecognized prop"))).toEqual([]);
    expect(row.props.items.binding.source).toBe(`{ ${deep} }`);
    expect(row.classes).toEqual(["wide"]);
    expect(textOf(row)).toBe("over");
    expect(textOf(after)).toBe("after");
  });

  test.each([
    ["a second element", 'row #gap={gap} title "x"', ["row", "title", "text"]],
    ["a second element after a class", 'row #gap={gap} .wide title "x"', ["row", "title", "text"]],
    ["a second element after a block", 'row #gap={gap} { text } title "x"', ["row", "title", "text"]],
  ])("%s on the line stays an element of its own", (_place, line, tags) => {
    const { layout, messages } = compile(line);
    expect(layout.children[0].children.map((element: any) => element.tag)).toEqual(tags);
    expect(messages).toEqual([]);
  });

  test("code glued to the end of a value is an error and not an element", () => {
    const { layout, messages } = compile('row #gap={gap}+title(1) .wide "x"');
    expect(layout.children[0].children.map((element: any) => element.tag)).toEqual(["row", "text"]);
    expect(messages).toContain("Invalid syntax");
  });

  test.each(["{gap}", "{ { 1 } }"])("the checks on the parts after `#gap=%s` are the ones they get after `#gap=8`", (value) => {
    const parts = ['"a <bogus> b"', '"{missing}"', "#clear=no", "#advance=auto", "#bogus=1", "#image_slice=x", "@click=missing", "@bogus=go", "// don't"];
    for (const part of parts) {
      const after = compile(`text #gap=${value} ${part}`);
      const plain = compile(`text #gap=8 ${part}`);
      expect([part, after.messages, after.marked]).toEqual([part, plain.messages, plain.marked]);
      expect(after.messages).not.toEqual([]);
    }
  });

  test.each([
    ["#gap={ { 1 } }", "#gap=8"],
    ["#gap={ { { 1 } } }", "#gap=8"],
    ["@click={ local t = { { 1 } } }", "@click={ gap = 1 }"],
  ])("a quote left open after `%s` does not reach back into the value", (value, plain) => {
    for (const parts of [".wide // don't", "#width=5 // don't", '.wide "a', "// don't", '; text "a', "{ text } // don't", ".wide 'x"]) {
      const after = compile(`row ${value} ${parts}`);
      const simple = compile(`row ${plain} ${parts}`);
      const shape = (result: ReturnType<typeof compile>) => [
        result.layout.children[0].children.map((e: any) => [e.tag, e.classes, e.props.width, e.children.length]),
        result.messages,
        result.marked,
        result.elsewhere,
      ];
      expect([parts, ...shape(after)]).toEqual([parts, ...shape(simple)]);
    }
  });

  test.each(["#y=", "@click=", "#", ".", "#y= "])("`%s` after a `{…}` value, still without a value, leaves the block's `}` alone", (part) => {
    for (const value of ["#gap={gap}", "#gap={ { 1 } }", "@click={ local t = { { 1 } } }"]) {
      const { layout, elsewhere } = compile(`row { text ${value} ${part}}`);
      expect(elsewhere).toEqual([]);
      expect(layout.children.map((e: any) => e.tag)).toEqual(["column", "text"]);
      expect(layout.children[0].children.map((e: any) => e.tag)).toEqual(["row", "text"]);
    }
  });

  test("a `#clear` in a stream's template is marked alone, on either side of a `{…}` value", () => {
    const marked = (part: string) => {
      const { messages, marked } = compile(`stream { template.dialogue { text ${part} } }`);
      return marked.filter((_, i) => messages[i]!.includes("`#clear` has no effect inside a stream"));
    };
    expect(marked("#gap={gap} #clear")).toEqual(["#clear"]);
    expect(marked("#clear={gap} #width=5")).toEqual(["#clear={gap}"]);
    expect(marked("#clear={gap} .wide #clear")).toEqual(["#clear={gap}", "#clear"]);
  });

  test("the parts after a value are read once each", () => {
    const [row] = entries('row #gap={gap} #width=5 @click=go .wide "t" { text }');
    expect(row.props).toEqual({
      gap: { kind: "binding", binding: { source: "{gap}" } },
      width: { kind: "literal", value: 5 },
    });
    expect(row.events).toHaveLength(1);
    expect(row.classes).toEqual(["wide"]);
    expect(row.children).toHaveLength(1);
  });

  test("`{{fn}}` and `{{fn(args)}}` call the function, as in text", () => {
    const text = (value: string) => `store gap = 3
function twice(x)
  return x * 2
end
function size()
  return gap
end
layout hud {
  row #width=${value} .wide "t"
}
`;
    const evaluator = (value: string) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: text(value), version: 1, languageId: "sparkdown" }],
      } as never);
      const program = compiler.compile({ textDocument: { uri: URI } }).program;
      const [row] = (program.sparkle?.layouts?.["hud"] as any).children;
      expect((program.diagnostics?.[URI] ?? []).filter((d) => d.severity === 1 && d.code !== "no-start-scene")).toEqual([]);
      expect(row.classes).toEqual(["wide"]);
      expect(textOf(row)).toBe("t");
      const tree = new SparkdownDocumentRegistry(["characters"]);
      tree.set({ textDocument: { uri: URI, text: text(value), version: 1, languageId: "sparkdown" } });
      const names = new Set<string>();
      tree.tree(URI)!.iterate({ enter: (node) => void names.add(node.name) });
      return { table: names.has("LuauTable"), call: names.has("LuauFunctionCallShorthand"), source: row.props.width.binding.source };
    };
    for (const value of ["{{size}}", "{{twice(gap)}}", '{{twice(({ 1 })[1])}}']) {
      expect(evaluator(value)).toEqual({ table: value.includes("{ 1 }"), call: true, source: value });
    }
    expect(evaluator("{ { size() } }")).toEqual({ table: true, call: false, source: "{ { size() } }" });
  });

  test("an attribute whose name cannot be read does not take the next one's name", () => {
    expect(entries("row #={gap} #width=")[0].props).toEqual(entries("row #width=")[0].props);
    expect(entries("row #child-gap={gap} #width=")[0].props).toEqual(entries("row #child-gap=1 #width=")[0].props);
    expect(entries("row @on-tap={ gap = { { 1 } } } @click=go")[0].events).toEqual(entries("row @click=go")[0].events);
  });

  test("`#clear` counts whichever side of a `{…}` value it stands on, and `#clear={…}` is decided while the game runs", () => {
    const row = (line: string) => compile(line).struct.column.row;
    expect(row("row #clear #gap={gap}").$clear).toBe(true);
    expect(row("row #gap={gap} #clear").$clear).toBe(true);
    expect(row("row #clear={gap} #open=true").$clear).toBeUndefined();
    expect(row("row #clear #clear={gap}").$clear).toBeUndefined();
  });

  test("the warning on a bound picture covers the value and nothing after it", () => {
    const bound = "`image` takes a written picture, not a bound value.";
    expect(compile("image #image={gap} #gap=2").messages).toEqual([bound]);
    expect(compile("image #gap={gap} #image=none").messages).toEqual([]);
  });

  test("braces that hold nothing are reported", () => {
    expect(compile("row #gap={}").messages).toEqual([
      "This prop's braces hold no expression; write its value between `{` and `}`.",
    ]);
  });

  test.each(["{}", "{ }", "{\n  }"])("empty braces %j are one mistake with one message", (braces) => {
    const empty = "This prop's braces hold no expression; write its value between `{` and `}`.";
    expect(compile(`image #image=${braces}`).messages).toEqual([empty]);
    expect(compile(`row #clear=${braces}`).messages).toEqual([CLEAR_VALUE]);
    expect(compile(`stream #advance=${braces}`).messages).toEqual([STREAM_PROP_VALUES.advance]);
    expect(compile(`row #advance=${braces}`).messages).toEqual([onlyOnStream("advance")]);
  });
});

describe("a value that is still being typed (I-4056)", () => {
  test.each([
    ['row #gap={"a', []],
    ["row #gap={'a", []],
    ["row #gap={`a", []],
    ["row #gap={[[a", []],
    ['row #gap={gap} "a', []],
    ["row #gap={gap} 'a", []],
    ["row #gap={gap and }", []],
    ["row #gap={f(gap}", []],
    ["row #gap={gap", ["Expected the end of the expression, got 'text'"]],
    ["row #gap={f(1", ["Expected ')' (to close '(' at line 4), got 'text'"]],
    ["row #gap={gap[1", ["Expected ']' (to close '[' at line 4), got 'text'"]],
    ["image #image={gap", ["Expected the end of the expression, got 'text'"]],
  ])("`%s` gives the lines after it the errors %j", (line, expected) => {
    expect(compile(line).elsewhere.filter((message) => !message.includes("missing its closing `}`"))).toEqual(expected);
  });

  test.each([
    "if gap then",
    "if gap then go()",
    "if gap then go({ id = 3 })",
    "for i = 1, 2 do",
    "while gap do",
    "do",
    "repeat",
    "function()",
    "local f = function()",
  ])("an unfinished `%s` in a handler on one line leaves the lines after it alone", (code) => {
    const { layout, messages, elsewhere } = compile(`button @click={ ${code} }`);
    expect(messages).not.toEqual([]);
    expect(elsewhere).toEqual([]);
    expect(layout.children.map((element: any) => element.tag)).toEqual(["column", "text"]);
    expect(layout.children[0].children.map((element: any) => element.tag)).toEqual(["button", "text"]);
  });

  test.each(["gap ]", "gap end", "gap )", "match true | true => 1 | other => 2 end"])("`{%s}` holds code that its value does not take, which is an error", (code) => {
    const { messages } = compile(`row #gap={${code}}`);
    expect(messages.filter((message) => message.startsWith("Expected the end of the expression"))).toHaveLength(1);
  });

  test("a note after a value is reported once, also when it holds an apostrophe", () => {
    const messages = compile("row #gap={gap} // don't").messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("`//` is not read here");
  });
});
