import { describe, expect, test } from "vitest";
import { compilerOf, edit, found, lines, missing, programOf, reported, textOf } from "./undeclaredNameReports";

const LIMIT = 240_000;

const line = (handler: string) => `  button "x" @click=${handler}`;
const block = (handler: string) => `  button @click=${handler} {\n    text "x"\n  }`;

const script = (button: string) =>
  lines(
    "store bag = { go = function() end }",
    "store kept = function() end",
    "function own(x)",
    "end",
    "layout shop {",
    button,
    "}",
    "scene start",
    "  A.",
    "end",
  );

const noFunction = (at: string, name: string) =>
  `${at} ${name} missing-handler: Cannot find function \`${name}\` for this handler — define \`function ${name}() … end\`, or use an inline handler \`{ … }\``;
const onlyCalled = (at: string, name: string) =>
  `${at} ${name} missing-handler: \`${name}\` is a library function, which a handler runs only as a call — write \`${name}(…)\`, or use an inline handler \`{ … }\``;

describe.each([
  ["on a line", line, 20],
  ["before a block", block, 16],
] as const)("a handler %s", (_, button, column) => {
  const at = (offset: number) => `5:${column + offset}`;

  test.each<[string, string[]]>([
    ["print(1)", []],
    ["print(nowhere)", [missing(at(6))]],
    ["print(tostring(nowhere))", [missing(at(15))]],
    ["print(gone())", [missing(at(6), "gone")]],
    ["print(1, nowhere, gone)", [missing(at(9)), missing(at(18), "gone")]],
    ["table.insert(bag, nowhere)", [missing(at(18))]],
    ["bag:go(nowhere)", [missing(at(7))]],
    ["own(nowhere)", [missing(at(4))]],
    ["own", []],
    ["kept()", []],
    ["{ print(nowhere) }", [missing(at(8))]],
    ["{ foo(nowhere) }", [missing(at(2), "foo"), missing(at(6))]],
  ])("%s warns only of what nothing declares", { timeout: LIMIT }, async (handler, expected) => {
    expect(await found(script(button(handler)))).toEqual(expected);
  });

  test.each<[string, string[]]>([
    ["foo", [noFunction(at(0), "foo")]],
    ["foo(1)", [noFunction(at(0), "foo")]],
    ["foo(nowhere)", [noFunction(at(0), "foo"), missing(at(4))]],
    ["foo(tostring(nowhere))", [noFunction(at(0), "foo"), missing(at(13))]],
    ["kept", [noFunction(at(0), "kept")]],
    ["print", [onlyCalled(at(0), "print")]],
  ])("%s warns on the handler's own name", { timeout: LIMIT }, async (handler, expected) => {
    expect(await found(script(button(handler)))).toEqual(expected);
  });
});

test("a function passed to a component, or held by a loop's variable, can be called", { timeout: LIMIT }, async () => {
  const text = lines(
    "component card(act) {",
    line("act()"),
    "  for i, each in ipairs({ act }) do",
    `  ${line("each(i)")}`,
    "  end",
    "}",
    "layout shop {",
    "  card(print)",
    "}",
    "scene start",
    "  A.",
    "end",
  );
  expect(await found(text)).toEqual([]);
});

test("a handler's warning goes once the edit makes its name a library function, and comes back", { timeout: LIMIT }, () => {
  const compiler = compilerOf(script(line("foo(nowhere)")));
  const reports = () => {
    const program = programOf(compiler);
    return reported(textOf(compiler), program);
  };
  expect(reports()).toEqual([noFunction("5:20", "foo"), missing("5:24")]);
  edit(compiler, "=foo(", "=print(");
  expect(reports()).toEqual([missing("5:26")]);
  edit(compiler, "=print(", "=foo(");
  expect(reports()).toEqual([noFunction("5:20", "foo"), missing("5:24")]);
});
