import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test, vi } from "vitest";
import { getAnnotatedScripts } from "../../src/utils/annotations/getAnnotatedScripts";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { compileProject, complete, labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";
const OTHER = "file:///proj/other.sd";

const members = (source: string, at?: string) => labelsAt(source, { at }).sort();

const membersIn = (source: string, other: string, scripts: string[]) => {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  const texts = { [MAIN]: source.replace("@1", ""), [OTHER]: other };
  for (const [uri, text] of Object.entries(texts)) {
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  }
  const document = documents.get(MAIN)!;
  const items = getCompletions(
    document,
    documents.tree(MAIN),
    getAnnotatedScripts(MAIN, Object.fromEntries(scripts.map((uri) => [uri, 1])), {
      document: (uri: string) => documents.get(uri),
      annotations: (uri: string) => documents.annotations(uri),
      tree: (uri: string) => documents.tree(uri),
    }),
    undefined,
    undefined,
    document.positionAt(source.indexOf("@1")),
    undefined,
  );
  return (items ?? []).map((item) => String(item.label)).sort();
};

const accept = (source: string, label: string) => {
  const text = source.replace("@1", "");
  const item = complete(source).items.find((candidate) => candidate.label === label);
  const edit = item?.textEdit;
  if (!edit || !("range" in edit)) throw new Error(`no ranged edit for ${label}`);
  const lines = text.split("\n");
  const offsetAt = ({ line, character }: { line: number; character: number }) =>
    lines.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0) + character;
  return text.slice(0, offsetAt(edit.range.start)) + edit.newText + text.slice(offsetAt(edit.range.end));
};

const TICKET = `store tbl = { abc = { def = 1234, egh = false } }

function main()
  return tbl.abc.d@2
end

function other()
  local t = {}
  function t:m() end
  t:@3
end

function third()
  tbl.abc.@1
end
`;

describe("member completion (I-578)", () => {
  test("the ticket's script offers each table's own members", () => {
    expect(members(TICKET, "1")).toEqual(["def", "egh"]);
    expect(members(TICKET, "2")).toEqual(["def", "egh"]);
    expect(members(TICKET, "3")).toEqual(["m"]);
  });

  test("lines after an unfinished member access stay in their function", () => {
    const source = "function main()\n  local t = { x = 1 }\n  t.@1\n  local z = { y = 1 }\n  return z.@2\nend\n";
    expect(members(source, "1")).toEqual(["x"]);
    expect(members(source, "2")).toEqual(["y"]);
  });

  test.each([
    ["an if expression", "local t = if ok then { a = 1 } else { b = 2 }", ["a", "b"]],
    ["a default with or", "local t = given or { a = 1 }", ["a"]],
    ["a type assertion", "local t = { a = 1 } :: any", ["a"]],
    ["a value on the next line", "local t =\n    { a = 1 }", ["a"]],
    ["several names at once", "local s, t = { b = 1 }, { a = 1 }", ["a"]],
    ["an indexed key", 'local t = {}\n  t["a"] = 1', ["a"]],
    ["another table's field", "local s = { inner = { a = 1 } }\n  local t = s.inner", ["a"]],
    ["a nested assignment", "local t = {}\n  t.a = {}\n  t.a.b = 1", ["a"]],
  ])("a table from %s offers its fields", (_name, body, expected) => {
    expect(members(`function main()\n  ${body}\n  return t.@1\nend\n`)).toEqual(expected);
  });

  test.each([
    ["a self-referring name", "local t = t.next\n  t = t.next"],
    ["names that refer to each other's fields", "local t = u.a\n  local u = t.b\n  t = u.b\n  u = t.a"],
    ["a call's result", "local t = make()"],
    ["a number", "local t = 1"],
  ])("%s offers nothing", (_name, body) => {
    expect(members(`function main()\n  ${body}\n  return t.@1\nend\n`)).toEqual([]);
  });

  test("a parameter hides the global table of the same name", () => {
    expect(members("store t = { a = 1 }\nfunction main(t)\n  return t.@1\nend\n")).toEqual([]);
  });

  test("a local of another function adds nothing", () => {
    const source =
      "function one()\n  local t = { a = 1 }\n  t.b = 1\nend\nfunction two()\n  local t = { c = 1 }\n  return t.@1\nend\n";
    expect(members(source)).toEqual(["c"]);
  });

  test("a field being typed as an assignment target is not its own suggestion", () => {
    expect(members("function main()\n  local t = { a = 1 }\n  t.fresh@1 = 5\nend\n")).toEqual(["a"]);
  });

  test("a name that has to be written with an index is not offered after a dot", () => {
    expect(members('function main()\n  local t = { ["a b"] = 1, ["end"] = 2, c = 3 }\n  return t.@1\nend\n')).toEqual(["c"]);
  });
});

describe("members after a colon (I-578)", () => {
  test("only what can be called is offered", () => {
    const source =
      "function main()\n  local t = { hp = 1, inner = {}, run = function() end, made = make() }\n  t:@1\nend\n";
    expect(members(source)).toEqual(["made", "run"]);
  });

  test.each([
    ["an unknown receiver", "function main()\n  local accent = 1\n  local x = obj:a@1\nend\n"],
    ["a call's result", "function main()\n  local accent = 1\n  make():a@1\nend\n"],
    ["a line below an unfinished expression", 'store accent = 1\nfunction main()\n  local x = "a" ..\n  cursor = obj:a@1\nend\n'],
    ["a parenthesised receiver", "function main()\n  local accent = 1\n  (obj):a@1\nend\n"],
  ])("%s offers no names in scope", (_name, source) => {
    expect(members(source)).toEqual([]);
  });

  test("naming a function offers no members", () => {
    expect(members("store t = { a = 1 }\nfunction t.b@1() end\n")).toEqual([]);
    expect(members("store t = { a = 1 }\nfunction t:b@1() end\n")).toEqual([]);
  });

  test("a type annotation's colon is not a member access", () => {
    expect(members("function main()\n  local t: @1\n  t = { a = 1 }\nend\n")).not.toContain("a");
  });
});

describe("an unfinished member access in every place an expression goes (I-578)", () => {
  const TABLE = "store t = { run = function() end }\n";

  const IN_FUNCTION = [
    "R", "return R", "local x = R", "x = R", "a.x = R", "x ..= R", "x = a, R", "return a, R", "R\n  local z = 1",
    "foo(R)", "foo(R", "foo(a, R)", "a:go(R)", "a:go(1, R, 2)", "x = (R)", "x = a[R]", "x = `v {R}`",
    "local x = { R }", "local x = { k = R }", "x = function() return R end",
    "if R then\n  end", "if R", "if a and R then end", "if a then\n  elseif R then\n  end",
    "while R do end", "while R", "repeat until R", "for i = 1, R do end", "for k, v in R do end",
    "x = a + R", "x = a .. R", "x = not R", "x = #R", "x = -R", "x = a == R", "x = a or R",
    "x = if R then 1 else 2", "x = if a then R else 2", "x = if a then 1 else R",
  ].map((statement) => `function main(a, b)\n  ${statement}\nend\n`);

  const OUTSIDE_FUNCTIONS = [
    "scene start\n  Hi {R}\nend\n",
    "scene start\n  & R\nend\n",
    "scene start\n  & x = R\nend\n",
    "scene start\n  & foo(R)\nend\n",
    "scene start\n  & if R then\n  Hi\n  & end\nend\n",
    "scene start\n  local x = R\nend\n",
    "define P {\n  x = R\n}\n",
    "store x = R\n",
  ];

  test.each([":", ": ", ":r", ":do", ".", ". ", ".r", ".do"])("t%s offers the table's function and nothing else", (typed) => {
    const wrong = [...IN_FUNCTION, ...OUTSIDE_FUNCTIONS].filter(
      (source) => members(TABLE + source.replace("R", `t${typed}@1`)).join() !== "run",
    );
    expect(wrong).toEqual([]);
  });

  test.each([":", ": ", ":r", ": r"])("a name being given a type with t%s offers no members", (typed) => {
    const wrong = [
      ...[
        "local t@1", "local a, t@1", "local t@1, a", "const t@1", "for t@1", "for a, t@1", "for a, t@1 in b do end",
        "for t@1 = 1, 2 do end", "local a, t@1 = 1, 2", "local x: { t@1 }", "x = function(t@1", "local function f(a, t@1",
      ].map((statement) => `function main(a, b)\n  ${statement}\nend\n`),
      "store t@1\n",
      "scene s(t@1)\nend\n",
      "type X = { t@1 }\n",
    ].filter((source) => members(TABLE + source.replace("t@1", `t${typed}@1`)).includes("run"));
    expect(wrong).toEqual([]);
  });
});

describe("members of self (I-578)", () => {
  test("a table's method offers the table's members, with the fields other methods assign", () => {
    const source =
      "store hero = { hp = 1 }\nfunction hero:hurt()\n  self.wounds = 1\nend\nfunction hero:heal()\n  return self.@1\nend\n";
    expect(members(source)).toEqual(["heal", "hp", "hurt", "wounds"]);
    expect(members(source.replace("self.@1", "hero.@1"))).toEqual(["heal", "hp", "hurt", "wounds"]);
  });

  test("a function declared with a dot has no self", () => {
    expect(members("store hero = { hp = 1 }\nfunction hero.heal()\n  return self.@1\nend\n")).toEqual([]);
  });

  test.each([
    ["function hero.heal(self)\n  return self.@1\nend"],
    ["function hero:heal()\n  local each = function(self)\n    return self.@1\n  end\nend"],
  ])("a parameter named self is not the table: %s", (method) => {
    expect(members(`store hero = { hp = 1 }\n${method}\n`)).toEqual([]);
  });

  test("a define's method offers the define's members", () => {
    expect(members("define Point {\n  x = 3\n  function go()\n    return self.@1\n  end\n}\n")).toEqual(["go", "x"]);
  });
});

describe("members of a quoted index (I-578)", () => {
  const index = (text: string) => `store t = { alpha = 1, ["it's"] = 2, ["é"] = 3 }\nfunction main()\n  return t[${text}]\nend\n`;

  test.each(['"', "'"])("accepting a key replaces only the text between %s quotes", (quote) => {
    expect(accept(index(`${quote}a@1l${quote}`), "alpha")).toBe(index(`${quote}alpha${quote}`));
    expect(accept(index(`${quote}@1${quote}`), "é")).toBe(index(`${quote}é${quote}`));
  });

  test("a key that holds the quote it is typed in is not offered", () => {
    expect(members(index('"@1"'))).toEqual(["alpha", "it's", "é"]);
    expect(members(index("'@1'"))).toEqual(["alpha", "é"]);
  });

  test.each([
    ['"a@1" .. suffix'],
    ['"a@1" .. "x"'],
    ["prefix .. 'a@1'"],
    ['"a@1" --[[ note ]] .. suffix'],
    ['"a@1" :: string'],
    ['make("a@1")'],
  ])("a computed index offers no keys: %s", (text) => {
    expect(members(index(text))).not.toContain("alpha");
  });

  test("accepting a key in an unclosed quote keeps the text after the cursor", () => {
    const source = 'store t = { alpha = 1 }\nfunction main()\n  return t["a@1]\nend\n';
    expect(accept(source, "alpha")).toBe('store t = { alpha = 1 }\nfunction main()\n  return t["alpha]\nend\n');
  });
});

describe("members of a global table wherever Luau is written (I-578)", () => {
  const LIMITS = "const limits = { low = 1 }\n";

  const places: [string, string][] = [
    ["a function", "function main()\n  return limits.@1\nend\n"],
    ["story text", "scene start\n  At {limits.@1} now.\nend\n"],
    ["a statement in a scene", "scene start\n  & limits.@1\nend\n"],
    ["a value in a scene", "scene start\n  local x = limits.@1\nend\n"],
    ["a define's field", "define Point {\n  x = limits.@1\n}\n"],
    ["a choice", "scene start\n  * [Go {limits.@1}]\nend\n"],
    ["a layout's text", 'layout main {\n  text "{limits.@1}"\n}\n'],
    ["a layout's handler", 'layout main {\n  button "Go" @click={ limits.@1 }\n}\n'],
    ["a string's braces", 'function main()\n  return "{limits.@1}"\nend\n'],
    ["a define's method", "define Point {\n  function go()\n    return limits.@1\n  end\n}\n"],
  ];

  test.each(places)("%s", (_name, source) => {
    expect(members(LIMITS + source)).toEqual(["low"]);
    expect(members(source + LIMITS)).toEqual(["low"]);
  });

  test.each(places)("%s, with the table in another script", (_name, source) => {
    expect(membersIn(source, LIMITS, [MAIN, OTHER])).toEqual(["low"]);
    expect(membersIn(source, LIMITS, [OTHER, MAIN])).toEqual(["low"]);
  });

  test("another script's locals add nothing", () => {
    const other = "function helper()\n  local limits = { high = 1 }\n  limits.higher = 1\nend\n";
    expect(membersIn(`${LIMITS}function main()\n  return limits.@1\nend\n`, other, [MAIN, OTHER])).toEqual(["low"]);
  });

  test("fields another script assigns are offered", () => {
    const other = "function helper()\n  limits.high = 1\nend\n";
    expect(membersIn(`${LIMITS}function main()\n  return limits.@1\nend\n`, other, [MAIN, OTHER])).toEqual(["high", "low"]);
  });

  test("a full stop in prose offers no fields", () => {
    expect(members(`${LIMITS}scene start\n  He knew his limits.@1\nend\n`)).not.toContain("low");
    expect(members(`${LIMITS}scene start\n  He knew his limits. @1\nend\n`)).not.toContain("low");
  });
});

describe("the branches and labels of a scene named in Luau (I-578)", () => {
  const SCENES = `scene start
  branch intro
    label greeting
    Hello
  end
  branch outro
    Bye
  end
end
`;

  test.each([
    ["story text", "scene other\n  Seen {start.@1}\nend\n", ["intro", "outro"]],
    ["story text, with a name begun", "scene other\n  Seen {start.in@1}\nend\n", ["intro", "outro"]],
    ["a function", "function main()\n  return start.@1\nend\n", ["intro", "outro"]],
    ["a function, one level down", "function main()\n  return start.intro.@1\nend\n", ["greeting"]],
  ])("are offered after a dot in %s", (_name, source, expected) => {
    expect(members(SCENES + source)).toEqual(expected);
  });

  test("are not offered for a local of the same name or after a colon", () => {
    expect(members(`${SCENES}function main(start)\n  return start.@1\nend\n`)).toEqual([]);
    expect(members(`${SCENES}function main()\n  local start = { hp = 1 }\n  return start.@1\nend\n`)).toEqual(["hp"]);
    expect(members(`${SCENES}function main()\n  return start:@1\nend\n`)).toEqual([]);
  });
});

describe("members of a define (I-578)", () => {
  const DEFINES = `define weapon {
  power = 1
  grip {
    size = 2
  }
}
define weapon.sword {
  length = 4
  sharpen = function() end
}
define character.ALICE {
  name = "Alice"
}
`;

  const inMain = (path: string) => `${DEFINES}function main()\n  return ${path}@1\nend\n`;

  test("a kind offers its own fields and the names defined under it", () => {
    expect(members(inMain("weapon."))).toEqual(["grip", "power", "sword"]);
    expect(members(inMain("character."))).toEqual(["ALICE"]);
  });

  test("a named define offers its fields, and a block its own", () => {
    expect(members(inMain("weapon.sword."))).toEqual(["length", "sharpen"]);
    expect(members(inMain("weapon.grip."))).toEqual(["size"]);
    expect(members(inMain("weapon.sword:"))).toEqual(["sharpen"]);
  });

  test("the compiled program adds inherited and built-in fields", () => {
    const program = compileProject(DEFINES);
    const sword = labelsAt(inMain("weapon.sword."), { program }).sort();
    expect(sword).toEqual(["grip", "length", "power", "sharpen"]);
    const alice = labelsAt(inMain("character.ALICE."), { program });
    expect(alice).toEqual(expect.arrayContaining(["name", "avatar"]));
    expect(alice.some((label) => label.startsWith("$"))).toBe(false);
  });

  test("a kind no script defines offers nothing outside a define's own values", () => {
    const program = compileProject("store x = 1\n", [{ name: "office", ext: "png", type: "image" }]);
    expect(labelsAt("function main()\n  return image.@1\nend\n", { program })).toEqual([]);
  });

  test("a stored table named like a built-in kind offers its own fields only", () => {
    const program = compileProject("store game = { round = 1 }\n");
    expect(labelsAt("store game = { round = 1 }\nfunction main()\n  return game.@1\nend\n", { program })).toEqual(["round"]);
  });
});
