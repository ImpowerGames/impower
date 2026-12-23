import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const STRAY_SLASH =
  "`//` is not read here. Start a comment with `--`, or put a value to compute in `{ }`, such as `#child_gap={n // 2}`.";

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
    .map(({ severity, message, range: { start, end } }) => ({
      severity,
      message: message.value ?? message,
      at: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : undefined,
    }));
  return { program, reports };
}

const stray = (...texts: string[]) => texts.map((at) => ({ severity: 1, message: STRAY_SLASH, at }));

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

const tree = (source: string, kind = "views") => withoutPlaces(compiled(source).program.sparkle[kind].hud.children);

describe("a `//` no interface body reads", () => {
  test.each([
    ["layout", "views"],
    ["view", "views"],
    ["component", "components"],
    ["screen", "screens"],
  ])("is an error on a line of its own in a %s body", (keyword, kind) => {
    const source = `${keyword} hud {\n  // note here\n  text "Hi"\n}\n`;
    expect(compiled(source).reports).toEqual(stray("// note here"));
    expect(tree(source, kind).map((child: any) => child.tag)).toEqual(["text"]);
  });

  test.each([
    ["on a line of its own in an element's block", 'row {\n    // note\n    text "Hi"\n  }', "// note"],
    ["with no space after it", '//note here\n  text "Hi"', "//note here"],
    ["with nothing after it", '//\n  text "Hi"', "//"],
    ["before braces inside the text", '// shows {name} here, then {n}\n  text "Hi"', "// shows {name} here, then {n}"],
    ["after an element", 'text "Hi" // tail\n  text "Bye"', "// tail"],
    ["after an element, glued to its text", 'text "Hi" //tail here\n  text "Bye"', "//tail here"],
    ["after an element, before a colon", 'text "Hi" // see:\n  text "Bye"', "// see:"],
    ["after an event's handler", 'button "A" @click=_use // note\n  text "Bye"', "// note"],
    ["after an event's call", 'button "A" @click=_use(n // 2) // note\n  text "Bye"', "// note"],
    ["after `then`", 'if n > 1 then // note\n    text "Hi"\n  end', "// note"],
    ["after `else`", 'if n > 1 then\n    text "Hi"\n  else // note\n    text "Bye"\n  end', "// note"],
    ["after the `do` of a `for`", 'for i = 1, 3 do // note\n    text "Hi"\n  end', "// note"],
    ["after the `do` of a `match`", 'match n do // note\n    case 1\n      text "Hi"\n  end', "// note"],
    ["before a `--` comment", 'row // 2 -- note {\n  text "Hi"', "// 2"],
    ["between the lines of one element", 'text\n    // note\n    "Hi"', "// note"],
    ["after a prop, before the element's `{`", 'row #child_gap=16 // 2 {\n    text "Hi"\n  }\n  text "Bye"', "// 2"],
    ["after a prop with parentheses, before the `{`", 'row #width=calc(1px) // 2 {\n    text "Hi"\n  }', "// 2"],
    ["with braces of its own, before the `{`", 'row #child_gap=16 // {n} {\n    text "Hi"\n  }', "// {n}"],
    ["before the `{` of a one-line block", 'row // 2 { text "Hi" }\n  text "Bye"', "// 2"],
  ])("is an error %s, and the rest compiles as if it were not there", (_, body, at) => {
    const source = `layout hud {\n  ${body}\n}\n`;
    expect(compiled(source).reports).toEqual(stray(at));
    expect(tree(source)).toEqual(tree(source.replace(at, " ".repeat(at.length))));
  });

  test("leaves the `{` after it to open the element's block", () => {
    const [row, text] = tree('layout hud {\n  row #child_gap=16 // 2 {\n    text "Hi"\n  }\n  text "Bye"\n}\n');
    expect(row.tag).toBe("row");
    expect(row.children.map((child: any) => child.tag)).toEqual(["text"]);
    expect(text.tag).toBe("text");
  });

  test("leaves the `}` of a body written on its line", () => {
    const source = 'layout hud { text "Hi" // tail }\n';
    expect(compiled(source).reports).toEqual(stray("// tail"));
  });
});

test.each([
  ["a URL", "image #src=https://example.com/a.png", "https://example.com/a.png"],
  ["a URL before another part", "image #src=https://example.com/a.png .wide", "https://example.com/a.png"],
  ["a URL with no scheme", "image #src=//example.com/a.png", "//example.com/a.png"],
  ["a URL that ends in its `//`", "image #src=https:// .wide", "https://"],
  ["a path", "image #src=a//b.png", "a//b.png"],
])("a `//` in %s is text of an attribute's unquoted value", (_, line, value) => {
  const source = `layout hud {\n  ${line}\n  text "Bye"\n}\n`;
  expect(compiled(source).reports).toEqual([]);
  const [image, text] = tree(source);
  expect(image.props.src.value).toBe(value);
  expect(text.tag).toBe("text");
});

test("a `//` in an expression of an interface body is floor division", () => {
  const source =
    'layout hud {\n  if n // 2 > 1 then\n    row #child_gap={n // 2} {\n      text "Half {n // 2}"\n    }\n  end\n}\n';
  expect(compiled(source).reports).toEqual([]);
});

test("`--` and `--[[ ]]` are comments in an interface body", () => {
  const source =
    'layout hud {\n  -- note\n  --[[ block ]]\n  text "Hi" -- tail\n  row --[[ mid ]] {\n    text "Bye" --[[ tail ]]\n  }\n}\n';
  expect(compiled(source).reports).toEqual([]);
  expect(tree(source)).toEqual(tree('layout hud {\n  text "Hi"\n  row {\n    text "Bye"\n  }\n}\n'));
});

describe("a `//` in a `define` body", () => {
  const NOT_A_VALUE = "Initial value must be a number, string, boolean, or reference";

  test("is floor division in a value, and takes no brace", () => {
    const { reports, program } = compiled("define style.card {\n  padding = {n // 2}\n  gap = 8\n}\n");
    expect(reports).toEqual([{ severity: 1, message: NOT_A_VALUE, at: "n // 2" }]);
    expect(program.styles.card.gap).toBe("8");
  });

  test("is no comment after a value", () => {
    expect(compiled('define style.card {\n  color = "red" // tail\n  gap = 8\n}\n').reports).toEqual([
      { severity: 1, message: NOT_A_VALUE, at: '"red" // tail' },
    ]);
  });

  test("is no comment on a line of its own", () => {
    const { reports, program } = compiled("define style.card {\n  // note\n  gap = 8\n}\n");
    expect(reports).toEqual([
      { severity: 1, message: "Expected a field here: `key = value`, `key { … }` or `(key) { … }`.", at: "// note" },
    ]);
    expect(program.styles.card.gap).toBe("8");
  });

  test("leaves `--` and `--[[ ]]` the comments", () => {
    const { reports, program } = compiled(
      'define style.card {\n  -- note\n  --[[ block ]]\n  color = "red" -- tail\n  gap = 8 --[[ tail ]]\n}\n',
    );
    expect(reports).toEqual([]);
    expect(program.styles.card.color).toBe("red");
    expect(program.styles.card.gap).toBe("8");
  });
});
