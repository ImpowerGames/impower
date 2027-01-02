import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";
import { reportText } from "../reportText";

const REST = `
store n = 4

function _use(x)
end

scene start
  Hello.
end
`;

function compiled(source: string) {
  const text = source + REST;
  const program = programCompiler({ [MAIN_URI]: text }).compile().program as any;
  const lines = text.split("\n");
  const reports = Object.values<any[]>(program.diagnostics ?? {})
    .flat()
    .map(({ severity, code, data, message, range: { start, end } }) => ({
      severity,
      message: reportText({ code, message, data }),
      at: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : undefined,
    }));
  return { program, reports };
}

const PLACES = new Set(["from", "to", "line", "span", "range", "source", "pos", "start", "end", "id", "key", "uri"]);

const withoutPlaces = (value: any): any =>
  Array.isArray(value)
    ? value.map(withoutPlaces)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([name]) => !PLACES.has(name))
            .map(([name, inner]) => [name, withoutPlaces(inner)]),
        )
      : value;

const tree = (source: string, kind = "layouts") => withoutPlaces(compiled(source).program.sparkle[kind].hud.children);

describe("a comment in an interface body", () => {
  test.each([
    ["layout", "layouts"],
    ["component", "components"],
  ])("stands on a line of its own in a %s body", (keyword, kind) => {
    const source = `${keyword} hud {\n  // note here\n  text "Hi"\n}\n`;
    expect(compiled(source).reports).toEqual([]);
    expect(tree(source, kind).map((child: any) => child.tag)).toEqual(["text"]);
  });

  test.each([
    ["on a line of its own in an element's block", 'row {\n    // note\n    text "Hi"\n  }', "// note"],
    ["with no space after it", '//note here\n  text "Hi"', "//note here"],
    ["with nothing after it", '//\n  text "Hi"', "//"],
    ["with braces in it", '// shows {name} here, then {n}\n  text "Hi"', "// shows {name} here, then {n}"],
    ["after an element", 'text "Hi" // tail\n  text "Bye"', "// tail"],
    ["after an element, glued to its text", 'text "Hi" //tail here\n  text "Bye"', "//tail here"],
    ["after an element, before a colon", 'text "Hi" // see:\n  text "Bye"', "// see:"],
    ["after an event's handler", 'button "A" @click=_use // note\n  text "Bye"', "// note"],
    ["after an event's call", 'button "A" @click=_use(n \\ 2) // note\n  text "Bye"', "// note"],
    ["after `then`", 'if n > 1 then // note\n    text "Hi"\n  end', "// note"],
    ["after `else`", 'if n > 1 then\n    text "Hi"\n  else // note\n    text "Bye"\n  end', "// note"],
    ["after the `do` of a `for`", 'for i = 1, 3 do // note\n    text "Hi"\n  end', "// note"],
    ["after the `do` of a `match`", 'match n do // note\n    case 1\n      text "Hi"\n  end', "// note"],
    ["after the `{` of a block", 'row { // note\n    text "Hi"\n  }', "// note"],
    ["between the lines of one element", 'text\n    // note\n    "Hi"', "// note"],
    ["`/* */` after a prop, before the element's `{`", 'row #child_gap=16 /* 2 */ {\n    text "Hi"\n  }\n  text "Bye"', "/* 2 */"],
    ["`/* */` after a prop with parentheses, before the `{`", 'row #width=calc(1px) /* 2 */ {\n    text "Hi"\n  }', "/* 2 */"],
    ["`/* */` with braces of its own, before the `{`", 'row #child_gap=16 /* {n} */ {\n    text "Hi"\n  }', "/* {n} */"],
    ["`/* */` before the `{` of a one-line block", 'row /* 2 */ { text "Hi" }\n  text "Bye"', "/* 2 */"],
    ["`/* */` over lines, on lines of its own", '/* one\n  two */\n  text "Hi"', "/* one\n  two */"],
  ])("is read %s, and the rest compiles as if it were not there", (_, body, comment) => {
    const source = `layout hud {\n  ${body}\n}\n`;
    expect(compiled(source).reports).toEqual([]);
    expect(tree(source)).toEqual(tree(source.replace(comment, comment.replace(/[^\n]/g, " "))));
  });

  test("goes on over lines inside an element's head", () => {
    const source = 'layout hud {\n  row /* one\n    two */ #child_gap=16 {\n    text "Hi"\n  }\n}\n';
    expect(compiled(source).reports).toEqual([]);
    const [row] = tree(source);
    expect(row.children.map((child: any) => child.tag)).toEqual(["text"]);
    expect(Object.keys(row.props)).toHaveLength(1);
  });

  test("takes the `{` and the `}` after a `//` on its line", () => {
    expect(compiled('layout hud {\n  row // 2 {\n  text "Hi"\n}\n').reports).toEqual([]);
    expect(compiled('layout hud { text "Hi" // tail }\n').reports).not.toEqual([]);
  });
});

test.each([
  ["a URL", "image #src=https://example.com/a.png", "https:"],
  ["a URL before another part", "image #src=https://example.com/a.png .wide", "https:"],
  ["a URL that ends in its `//`", "image #src=https:// .wide", "https:"],
  ["a path", "image #src=a//b.png", "a"],
  ["a path of single slashes", "image #src=a/b/c.png", "a/b/c.png"],
])("a `//` in %s ends an attribute's unquoted value", (_, line, value) => {
  const source = `layout hud {\n  ${line}\n  text "Bye"\n}\n`;
  expect(compiled(source).reports).toEqual([]);
  const [image, text] = tree(source);
  expect(image.props.src.value).toBe(value);
  expect(text.tag).toBe("text");
});

test("a quoted value keeps its `//` and `/*`", () => {
  const [image] = tree('layout hud {\n  image #src="https://example.com/a/*b*/.png"\n}\n');
  expect(image.props.src.value).toBe("https://example.com/a/*b*/.png");
});

test("`\\` in an expression of an interface body is floor division", () => {
  const source =
    'layout hud {\n  if n \\ 2 > 1 then\n    row #child_gap={n \\ 2} {\n      text "Half {n \\ 2 /* note */}"\n    }\n  end\n}\n';
  expect(compiled(source).reports).toEqual([]);
});

test("`--` and `--[[ ]]` are comments in an interface body", () => {
  const source =
    'layout hud {\n  -- note\n  --[[ block ]]\n  text "Hi" -- tail\n  row --[[ mid ]] {\n    text "Bye" --[[ tail ]]\n  }\n}\n';
  expect(compiled(source).reports).toEqual([]);
  expect(tree(source)).toEqual(tree('layout hud {\n  text "Hi"\n  row {\n    text "Bye"\n  }\n}\n'));
});

describe("a comment in a `define` body", () => {
  test.each([
    ["`//` and `/* */`", "// note", "/* block */", "// tail", "/* tail */"],
    ["`--` and `--[[ ]]`", "-- note", "--[[ block ]]", "-- tail", "--[[ tail ]]"],
  ])("is read with %s", (_, own, block, tail, end) => {
    const { reports, program } = compiled(
      `override style.card {\n  ${own}\n  ${block}\n  color = "red" ${tail}\n  gap = 8 ${end}\n}\n`,
    );
    expect(reports).toEqual([]);
    expect(program.styles.card.color).toBe("red");
    expect(program.styles.card.gap).toBe("8");
  });
});
