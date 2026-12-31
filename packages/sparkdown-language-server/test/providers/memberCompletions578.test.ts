import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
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
    ["a layout's text", 'replace layout main {\n  text "{limits.@1}"\n}\n'],
    ["a layout's handler", 'replace layout main {\n  button "Go" @click={ limits.@1 }\n}\n'],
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

  test("a named define offers its own and its kind's fields, and a block its own", () => {
    expect(members(inMain("weapon.sword."))).toEqual(["grip", "length", "power", "sharpen"]);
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

describe("inherited members of a define (I-578)", () => {
  const DEFINES = `define weapon {
  power = 1
  swing = function() end
  grip {
    size = 2
  }
}
define weapon.sword {
  length = 4
  function sharpen() end
}
define weapon.katana as sword {
  curve = 1
  grip {
    wrap = 3
  }
}
define Bird {
  wings = 2
  function fly() end
}
`;

  const inMain = (body: string) => `${DEFINES}function main()\n  ${body}\nend\n`;

  test.each([
    ["its kind's, after a dot", "return weapon.sword.@1", ["grip", "length", "power", "sharpen", "swing"]],
    ["its kind's methods, after a colon", "weapon.sword:@1", ["sharpen", "swing"]],
    ["its `as` parent's and its kind's", "return weapon.katana.@1", ["curve", "grip", "length", "power", "sharpen", "swing"]],
    ["its `as` parent's methods, after a colon", "weapon.katana:@1", ["sharpen", "swing"]],
    ["a block only its kind writes", "return weapon.sword.grip.@1", ["size"]],
    ["its own block in place of its kind's", "return weapon.katana.grip.@1", ["wrap"]],
  ])("a named define offers %s", (_name, body, expected) => {
    expect(members(inMain(body))).toEqual(expected);
  });

  test("a method of a named define offers its kind's members on self", () => {
    const axe = (body: string) => `${DEFINES}define weapon.axe {\n  heft = 9\n  function go()\n    ${body}\n  end\n}\n`;
    expect(members(axe("return self.@1"))).toEqual(["go", "grip", "heft", "power", "swing"]);
    expect(members(axe("self:@1"))).toEqual(["go", "swing"]);
  });

  test("defines that name each other as parents still offer both's fields", () => {
    const cycle = "define weapon.a as b {\n  x = 1\n}\ndefine weapon.b as a {\n  y = 1\n}\n";
    expect(members(`${cycle}function main()\n  return weapon.a.@1\nend\n`)).toEqual(["x", "y"]);
  });

  test.each([
    ["a define", "local b = new Bird()\n  return b.@1", ["fly", "wings"]],
    ["a define, after a colon", "local b = new Bird()\n  b:@1", ["fly"]],
    ["a define, with a field it was given", "local b = new Bird()\n  b.nest = 1\n  return b.@1", ["fly", "nest", "wings"]],
    ["a kind, without the defines under it", "local w = new weapon()\n  return w.@1", ["grip", "power", "swing"]],
    ["a named define, after a colon", "local w = new weapon.katana()\n  w:@1", ["sharpen", "swing"]],
    ["a define held in a table", "local t = { pet = new Bird() }\n  return t.pet.@1", ["fly", "wings"]],
  ])("an instance offers the members of %s", (_name, body, expected) => {
    expect(members(inMain(body))).toEqual(expected);
  });

  test("the compiled program adds no define names to an instance of a kind", () => {
    const program = compileProject(DEFINES);
    const labels = labelsAt(inMain("local w = new weapon()\n  return w.@1"), { program }).sort();
    expect(labels).toEqual(["grip", "power", "swing"]);
  });
});

describe("every way a define writes a key (I-578)", () => {
  const BAG = `define bag {
  ["Item/Foo"] = 42
  ("Item/Bar") = 1
  plain = 2
  ["box"] {
    lid = 1
  }
  [3] = 4
  open()
    return 1
  end
}
`;

  test("bracketed and parenthesized keys are offered in a quoted index", () => {
    expect(members(`${BAG}function main()\n  return bag['@1']\nend\n`)).toEqual([
      '"Item/Bar"',
      "Item/Foo",
      "box",
      "open",
      "plain",
    ]);
    expect(members(`${BAG}function main()\n  return bag["@1"]\nend\n`)).toEqual(["Item/Foo", "box", "open", "plain"]);
  });

  test("a bracketed key that is a plain name is offered after a dot, with its block's fields", () => {
    expect(members(`${BAG}function main()\n  return bag.@1\nend\n`)).toEqual(["box", "open", "plain"]);
    expect(members(`${BAG}function main()\n  return bag.box.@1\nend\n`)).toEqual(["lid"]);
    expect(members(`${BAG}function main()\n  bag:@1\nend\n`)).toEqual(["open"]);
  });
});

describe("a table named like an asset kind (I-578)", () => {
  const files = [{ name: "office", ext: "png", type: "image" as const }];
  const program = compileProject("store hero = { hp = 1 }\n", files);
  const offered = (source: string) => labelsAt(source, { program }).sort();

  test.each([
    ["a define's function", "define card {\n  function go()\n    local image = { width = 1 }\n    return image.@1\n  end\n}\n"],
    ["a define's method", "define card {\n  go()\n    local image = { width = 1 }\n    return image.@1\n  end\n}\n"],
    ["a layout's handler", 'replace layout main {\n  button "Go" @click={ local image = { width = 1 }; return image.@1 }\n}\n'],
  ])("a local offers its own fields in %s", (_name, source) => {
    expect(offered(source)).toEqual(["width"]);
  });

  test("a global offers its fields beside the project's assets", () => {
    const source = "store image = { width = 1 }\ndefine card {\n  go()\n    return image.@1\n  end\n}\n";
    expect(offered(source)).toEqual(["office", "width"]);
  });

  test("a define's value still offers the project's assets", () => {
    expect(offered("define card {\n  face = image.@1\n}\n")).toEqual(["office"]);
  });
});

describe("wrong and unfinished input after a table (I-578)", () => {
  const HERO = "store hero = { hp = 10, stats = { str = 1 } }\nstore score = 1\n";
  const inMain = (body: string) => `${HERO}function main()\n  ${body}\nend\n`;

  test.each([
    ["a type assertion", "return hero::@1"],
    ["a colon after a number", "score:@1"],
    ["a colon after a number field", "hero.hp:@1"],
    ["a dot after a number", "return score.@1"],
    ["a name in the wrong case", "return Hero.@1"],
  ])("%s offers nothing", (_name, body) => {
    expect(members(inMain(body))).toEqual([]);
  });

  test("a concatenation offers names and no fields", () => {
    const labels = members(inMain("return hero..@1"));
    expect(labels).toContain("score");
    expect(labels).not.toContain("hp");
  });

  test.each([
    ["a field", "return hero.h@1p", ["hp", "stats"]],
    ["a field that is not written yet", "hero.fre@1sh = 5", ["hp", "stats"]],
    ["a field spelled like a keyword", "local a = { done = 1 }\n  return a.d@1o", ["done"]],
    ["a method", "local t = {}\n  function t:go() end\n  t:g@1o()", ["go"]],
    ["a quoted key", 'return hero["h@1p"]', ["hp", "stats"]],
  ])("a cursor inside %s still offers the members", (_name, body, expected) => {
    expect(members(inMain(body))).toEqual(expected);
  });

  test("a table left unclosed offers only its own fields", () => {
    expect(members("store other = 1\nstore hero = { hp = 10, mp = 20\nfunction main()\n  return hero.@1\nend\n")).toEqual(["hp", "mp"]);
  });

  test("spaces before a quoted index keep the table's fields", () => {
    expect(members(inMain('return hero  ["@1"]'))).toEqual(["hp", "stats"]);
  });
});

test("a define inherits members its kind and parent write in another script (I-578)", () => {
  const other = "define weapon {\n  swing()\n  end\n}\ndefine weapon.blade {\n  parry()\n  end\n  weight = 2\n}\n";
  const source = "define weapon.sword as blade {\n  length = 4\n}\nfunction main()\n  return weapon.sword.@1\nend\n";
  expect(membersIn(source, other, [MAIN, OTHER])).toEqual(["length", "parry", "swing", "weight"]);
  expect(membersIn(source, other, [MAIN])).toEqual(["length"]);
});

describe("a table that a statement only reads (I-578)", () => {
  const inMain = (body: string) => `function main()\n  local t = { a = 1 }\n  local other = {}\n  ${body}\n  return t.@1\nend\n`;

  test.each([
    ["a local's type", "local x: typeof(t.ghost) = 1"],
    ["a type alias", "type T = typeof(t.ghost)"],
    ["another table's index", "other[t.ghost] = 1"],
    ["a call in another table's index", "other[f(t.ghost)] = 1"],
    ["its own index", "t[t.ghost] = 1"],
    ["the arguments of a call that is assigned to", "f(t.ghost).x = 1"],
  ])("gains no field from %s", (_name, body) => {
    expect(members(inMain(body))).toEqual(["a"]);
  });

  test.each([
    ["a parameter's type", "function obj.f(x: typeof(t)) end"],
    ["a return type", "function obj.f(): typeof(t) end"],
  ])("gains no method from %s", (_name, declaration) => {
    const source = `store t = { a = 1 }\nstore obj = {}\n${declaration}\nfunction main()\n  return t.@1\nend\n`;
    expect(members(source)).toEqual(["a"]);
  });
});

describe("a compound assignment (I-578)", () => {
  const inMain = (body: string) => `function main()\n  local t = { hp = 10, name = "a", run = function() end }\n  ${body}\nend\n`;

  test.each(["t.hp += 5", 't.name ..= "!"', "t.mp += 1"])("%s leaves the field out after a colon", (statement) => {
    expect(members(inMain(`${statement}\n  t:@1`))).toEqual(["run"]);
  });

  test("adds the field it names after a dot", () => {
    expect(members(inMain("t.mp += 1\n  return t.@1"))).toEqual(["hp", "mp", "name", "run"]);
  });
});

describe("self that a function names itself (I-578)", () => {
  const HERO = "store hero = { hp = 1 }\n";

  test("a local self offers its own fields, and adds none to the method's table", () => {
    const method = (body: string) => `${HERO}function hero:heal()\n  local self = { other = 2 }\n  self.extra = 1\n  ${body}\nend\n`;
    expect(members(method("return self.@1"))).toEqual(["extra", "other"]);
    expect(members(`${method("return 1")}function main()\n  return hero.@1\nend\n`)).toEqual(["heal", "hp"]);
  });

  test("a parameter whose type reads self leaves the method's self as it is", () => {
    expect(members(`${HERO}function hero:heal(other: typeof(self))\n  return self.@1\nend\n`)).toEqual(["heal", "hp"]);
  });

  test("a method's self hides a local self outside it", () => {
    const source = `${HERO}function main()\n  local self = { other = 2 }\n  function hero:heal()\n    return self.@1\n  end\nend\n`;
    expect(members(source)).toEqual(["heal", "hp"]);
  });

  test("a self parameter offers what the function writes to it", () => {
    expect(members("function main(self)\n  self.x = 1\n  return self.@1\nend\n")).toEqual(["x"]);
  });
});

describe("members in the values of style-like defines (I-578)", () => {
  const PALETTE = 'store palette = { accent = "#f00", bg = "#000", pick = function() end }\n';

  test.each([
    ["a style", "override style.card {\n  color = palette.@1\n}\n"],
    ["a style's block", "override style.card {\n  hovered {\n    color = palette.@1\n  }\n}\n"],
    ["a call in a style", "override style.card {\n  color = rgb(palette.@1)\n}\n"],
    ["a style's string", 'override style.card {\n  color = "{palette.@1}"\n}\n'],
    ["a quoted index in a style", 'override style.card {\n  color = palette["@1"]\n}\n'],
    ["an animation", "define animation.fade {\n  duration = palette.@1\n}\n"],
    ["a theme", "define theme.dark {\n  colors {\n    primary = palette.@1\n  }\n}\n"],
    ["a framing", "define framing.close {\n  zoom = palette.@1\n}\n"],
    ["a morph", "define morph.blink {\n  duration = palette.@1\n}\n"],
    ["a text effect", "define texteffect.shake {\n  duration = palette.@1\n}\n"],
  ])("are offered in %s", (_name, source) => {
    expect(members(PALETTE + source)).toEqual(["accent", "bg", "pick"]);
  });

  test("are not offered in a style's plain text", () => {
    expect(members(`${PALETTE}override style.card {\n  color = "palette.@1"\n}\n`)).toEqual([]);
  });
});

describe("fields written to a global named like an asset kind (I-578)", () => {
  const files = [{ name: "office", ext: "png", type: "image" as const }];
  const program = compileProject("store hero = { hp = 1 }\n", files);
  const card = (path: string) => `define card {\n  go()\n    return ${path}@1\n  end\n}\n`;

  test.each([
    ["a function", "function image.helper() end\n", "image.", ["helper", "office"]],
    ["an assigned field", "function init()\n  image.width = 1\nend\n", "image.", ["office", "width"]],
    ["a nested field", "function init()\n  image.sub.a = 1\nend\n", "image.sub.", ["a"]],
    ["a define's field", "override image {\n  declare width = 1\n}\n", "image.", ["office", "width"]],
  ])("%s is offered in a define's method", (_name, source, path, expected) => {
    expect(labelsAt(source + card(path), { program }).sort()).toEqual(expected);
  });

  test("a style's value offers them beside the project's assets", () => {
    const source = "function image.helper() end\noverride style.card {\n  background_image = image.@1\n}\n";
    expect(labelsAt(source, { program }).sort()).toEqual(["helper", "office"]);
  });
});

describe("receivers and keys written less usually (I-578)", () => {
  const inMain = (body: string) => `function main()\n  local a = { b = { c = { d = 1 } } }\n  ${body}\nend\n`;

  test("a parenthesized receiver is read through its fields and across spaces", () => {
    expect(members(inMain("return (a).b.@1"))).toEqual(["c"]);
    expect(members(inMain("return (a).b.c.@1"))).toEqual(["d"]);
    expect(members(inMain('return (a)  ["@1"]'))).toEqual(["b"]);
    expect(members(inMain("return (a)().@1"))).toEqual([]);
  });

  test("a string that holds code is no key to complete", () => {
    expect(members(inMain('return a["b{x}@1"]'))).toEqual([]);
  });

  test("a call on one line of a define's body is no method", () => {
    const source = "define Hero {\n  open()\n    return 1\n  end\n  helper()\n}\nfunction main()\n  return Hero.@1\nend\n";
    expect(members(source)).toEqual(["open"]);
  });

  test("an unfinished new offers nothing", () => {
    expect(members(inMain("local w = new\n  return w.@1"))).toEqual([]);
  });

  test("an instance reaches a define filed under its kind", () => {
    const source = "define weapon {\n  power = 1\n}\ndefine weapon.sword {\n  length = 4\n}\nfunction main()\n  local w = new weapon()\n  return w.sword.@1\nend\n";
    expect(members(source)).toEqual(["length", "power"]);
  });
});

describe("a function named through self (I-578)", () => {
  const HERO = "store hero = { hp = 1 }\n";

  test("inside a method it belongs to the method's table", () => {
    const nested = (body: string) => `${HERO}function hero:heal()\n  function self:sub()\n    ${body}\n  end\nend\n`;
    expect(members(nested("return self.@1"))).toEqual(["heal", "hp", "sub"]);
    expect(members(`${nested("return 1")}function main()\n  return hero.@1\nend\n`)).toEqual(["heal", "hp", "sub"]);
  });

  test("inside a function with a self parameter it belongs to the parameter", () => {
    expect(members("function main(self)\n  self.x = 1\n  function self:sub()\n    return self.@1\n  end\nend\n")).toEqual(["sub", "x"]);
  });

  test("outside any method it leaves other tables' completions working", () => {
    expect(members("function self:sub()\n  return self.@1\nend\n")).toEqual([]);
    expect(members(`${HERO}function self:sub()\n  return 1\nend\nfunction main()\n  return hero.@1\nend\n`)).toEqual(["hp"]);
  });
});

describe("a field that a declaration of several names reads (I-578)", () => {
  const main = "function main()\n  return t.@1\nend\n";

  test.each([
    ["local", "function main()\n  local t = { a = 1 }\n  local x, y = 1, t.ghost\n  return t.@1\nend\n"],
    ["local, read deeper", "function main()\n  local t = { a = 1 }\n  local x, y = 1, t.ghost.deep\n  return t.@1\nend\n"],
    ["store", `store t = { a = 1 }\nstore x, y = 1, t.ghost\n${main}`],
    ["const", `const t = { a = 1 }\nconst x, y = 1, t.ghost\n${main}`],
    ["explicit local", `store t = { a = 1 }\nscene s\n  & local x, y = 1, t.ghost\nend\n${main}`],
    ["explicit typed local", `store t = { a = 1 }\nscene s\n  & local x: typeof(t.ghost) = 1\nend\n${main}`],
  ])("is not offered after a %s", (_name, source) => {
    expect(members(source)).toEqual(["a"]);
  });

  test("fields that explicit statements write are offered", () => {
    const writes = "scene s\n  & t.b = 2\n  & t.c, t.d = 3, 4\n  & t.e += 1\nend\n";
    expect(members(`store t = { a = 1 }\n${writes}${main}`)).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("every statement on an explicit line counts", () => {
    expect(members(`store t = { a = 1 }\nscene s\n  & t.b = 2; t.c = 3\nend\n${main}`)).toEqual(["a", "b", "c"]);
  });

  test("a field whose value is not written yet is offered", () => {
    expect(members("function main()\n  local t = { a = 1 }\n  t.b =\n  return t.@1\nend\n")).toEqual(["a", "b"]);
  });
});

describe("a parenthesis before a member (I-578)", () => {
  const inMain = (body: string) =>
    `function main()\n  local a = { b = { c = 1, go = function() end } }\n  local q = { x = { wrong = 1 } }\n  ${body}\nend\n`;
  const inScene = (body: string) =>
    `store a = { b = { c = 1, go = function() end } }\nstore q = { x = { wrong = 1 } }\nscene s\n  & ${body}\nend\n`;

  test.each([
    "(a).b:@1",
    "(a).b:g@1",
    "return (a).b:g@1",
    "return (a) .b:g@1",
    "return (a.b) :g@1",
    "local n = (a).b:@1",
    "return a.b\n    :g@1",
    "return a.b\n    :@1",
    "return (a).b --[[ note ]]:@1",
  ])("offers methods in %j", (body) => {
    expect(members(inMain(body))).toEqual(["go"]);
  });

  test.each([
    "return (a) .b.@1",
    "return (a) . b . @1",
    "local n = (a) .b.@1",
    'local n = (a) ["b"].@1',
    "return { k = (a) .b.@1 }",
    "return not (a) .b.@1",
    "match (a).b.@1 do\n  end",
    "return (a)\n    .b.@1",
    "return a\n    .b.@1",
    "print(q)\n  (a).b.@1",
    'return a\n    ["b"].@1',
    "return --[[ note ]](a).b.@1",
    "return a -- note\n    .b.@1",
  ])("offers fields in %j", (body) => {
    expect(members(inMain(body))).toEqual(["c", "go"]);
  });

  test.each([
    ["local n = (a).b.@1", ["c", "go"]],
    ["local n = (a) .b.@1", ["c", "go"]],
    ["local n = (a).b:@1", ["go"]],
    ["(a).b:g@1", ["go"]],
  ])("is read in the explicit statement %j", (body, expected) => {
    expect(members(inScene(body))).toEqual(expected);
  });

  test.each([
    "a.b.go(q).@1",
    "a.b.go(q).x.@1",
    "a.b.go (q).x.@1",
    "a.b:go(q).x.@1",
    "(a).b.go(q).x.@1",
    "(a).b:go(q).x.@1",
    "(a.b.go)(q).x.@1",
    '(a).b.go(q)["x"].@1',
    'a.b.go(q)["@1"]',
    "print(q)\n    .x.@1",
    "a.b.go(q):a@1",
    "(a).b.go(q):a@1",
    "(a.b.go)(q):a@1",
    "print --[[ note ]](q).x.@1",
  ])("is no receiver when it holds a call's arguments, as in %j", (body) => {
    expect(members(inMain(body))).toEqual([]);
  });

  test("is no receiver when it holds an explicit call's arguments", () => {
    expect(members(inScene("a.b.go(q).x.@1"))).toEqual([]);
  });
});

describe("a global named like an asset kind inside a define's values (I-578)", () => {
  const program = compileProject("store hero = { hp = 1 }\n", [{ name: "office", ext: "png", type: "image" }]);
  const offered = (source: string) => labelsAt(source, { program }).sort();

  test.each([
    ["a nested table of a style", "store image = { sub = { a = 1 } }\noverride style.card {\n  background_image = image.sub.@1\n}\n", ["a"]],
    ["a call in a style", "store image = { accent = 1 }\noverride style.card {\n  color = rgb(image.@1)\n}\n", ["accent"]],
    ["a string in a style", 'store image = { accent = 1 }\noverride style.card {\n  color = "{image.@1}"\n}\n', ["accent"]],
    ["a morph", "store image = { fast = 1 }\ndefine morph.blink {\n  duration = image.@1\n}\n", ["fast"]],
  ])("offers its own fields in %s", (_name, source, expected) => {
    expect(offered(source)).toEqual(expected);
  });

  test("offers the project's assets after a space too", () => {
    const source = "store image = { width = 1 }\ndefine card {\n  go()\n    return image. @1\n  end\n}\n";
    expect(offered(source)).toEqual(["office", "width"]);
  });

  test("offers assets for the word typed so far, and none inside a word", () => {
    const face = (value: string) => `define card {\n  go()\n    return ${value}\n  end\n}\n`;
    expect(offered(face("image.of@1"))).toEqual(["office"]);
    expect(offered(face("image.of@1fice"))).toEqual([]);
  });
});

describe("a colon after a value and a colon that gives a type (I-578)", () => {
  const inMain = (body: string) =>
    `function main()\n  local a = { b = { c = 1, go = function() end }, run = function() end }\n  local q = { x = 1 }\n  ${body}\nend\n`;
  const inScene = (body: string) =>
    `scene s\n  & local a = { b = { c = 1, go = function() end }, run = function() end }\n  & local q = { x = 1 }\n  & ${body}\nend\n`;

  test.each(["a.b.go{}:g@1", 'a.b.go"x":g@1', '"hello":g@1', "local n = {}:g@1", "local n = 5:g@1", "local n = a.b[1]:g@1"])(
    "offers nothing for a value whose methods are unknown, as in %j",
    (body) => {
      expect(members(inMain(body))).toEqual([]);
      expect(members(inScene(body))).toEqual([]);
    },
  );

  test.each([
    "for a: r@1 = 1, 2 do end",
    "for a\n    :r@1 = 1, 2 do end",
    "for a\n    :@1 = 1, 2 do end",
    "for x, a\n    :r@1 in q do end",
    "local a\n    :r@1 = 1",
    "local x, a:r@1 = 1, 2",
    "local f = function(a\n    :r@1) end",
    "type T = { a: r@1 }",
  ])("offers no methods of a table named like the name being given a type in %j", (body) => {
    expect(members(inMain(body))).not.toContain("run");
  });

  test.each([
    "for i in a:r@1 do end",
    "for i in a\n    :r@1 do end",
    "for i = 1, a\n    :r@1 do end",
    "for i: number in a:r@1 do end",
    "local x: number = a\n    :r@1",
    "local x, y = 1, a:r@1",
    "local x, y = 1, a:@1",
    "local x, y = 1, a\n    :r@1",
    "const x, y = 1, a:r@1",
  ])("offers the methods of the value read in %j", (body) => {
    expect(members(inMain(body))).toEqual(["run"]);
  });

  test("offers the members of a later value in a list", () => {
    expect(members(inMain("local x, y = 1, a.b:g@1"))).toEqual(["go"]);
    expect(members(inMain("local x, y = 1, (a).b:g@1"))).toEqual(["go"]);
    expect(members(inMain("local x, y = 1, a\n    .b.@1"))).toEqual(["c", "go"]);
    expect(members(inScene("local x, y = 1, a:r@1"))).toEqual(["run"]);
    expect(members("store a = { run = function() end }\nstore x, y = 1, a:r@1\n")).toEqual(["run"]);
  });
});

describe("a parenthesis that follows something other than a callee on its line (I-578)", () => {
  const inMain = (body: string) =>
    `function main()\n  local a = { b = { c = 1, go = function() end } }\n  ${body}\nend\n`;

  test.each([
    "function f() (a).b.@1 end",
    "function f(x: number) (a).b.@1 end",
    "local f = function(x: number, y: { z: number }) (a).b.@1 end",
    "local f = function(x): { number } (a).b.@1 end",
    "local n: number = (a).b.@1",
    "local n = 5 (a).b.@1",
    "local n = {} (a).b.@1",
    'local n = "s" (a).b.@1',
    "local n = @/abc/g (a).b.@1",
    "local n: (number) -> (string) (a).b.@1",
    "local n = a :: number (a).b.@1",
    "local n = a :: Foo (a).b.@1",
    "local n = a :: () -> () (a).b.@1",
    'local n = a :: "s" (a).b.@1',
    "type T = Foo (a).b.@1",
    "type T = () -> () (a).b.@1",
    "goto done (a).b.@1",
  ])("is read as a receiver in %j", (body) => {
    expect(members(inMain(body))).toEqual(["c", "go"]);
  });

  test("is read before a colon in a function written on one line", () => {
    expect(members(inMain("function f() (a).b:g@1 end"))).toEqual(["go"]);
  });

  test("is read in a define's method written on one line", () => {
    const store = "store a = { b = { c = 1 } }\n";
    expect(members(`${store}define card {\n  f(x: number) (a).b.@1 end\n}\n`)).toEqual(["c"]);
  });

  test.each([
    "go{} (a).b.@1",
    'go"s" (a).b.@1',
    "a.b.go{} (a).b.@1",
    "a.b.go`s` (a).b.@1",
    "local n = a[1] (a).b.@1",
    "go<<number>> (a).b.@1",
    "a.b.go<<number>> (a).b.@1",
    "(a).b:go (a).b.@1",
    "new weapon.sword (a).b.@1",
  ])("holds a call's arguments in %j", (body) => {
    expect(members(inMain(body))).toEqual([]);
  });

  test.each(["f", "a.b.go", "a.b:go", "(f)", "f(1)", "f { k = 1 }"])(
    "holds a call's arguments after a table or a string on the line below %j",
    (callee) => {
      for (const argument of ["{ k = 1 }", "{\n    k = 1\n  }", '"hi"', "'hi'", "[[hi]]"]) {
        expect(members(inMain(`local x = ${callee}\n  ${argument}(a).b.@1`)), argument).toEqual([]);
      }
      expect(members(inMain(`local x = ${callee}\n  (a).b.@1`))).toEqual(["c", "go"]);
    },
  );

  test("is told from a call's arguments in explicit statements too", () => {
    const inScene = (body: string) => `scene s\n  & local a = { b = { c = 1 } }\n  & ${body}\nend\n`;
    expect(members(inScene("local n = a :: number (a).b.@1"))).toEqual(["c"]);
    expect(members(inScene("go<<number>> (a).b.@1"))).toEqual([]);
    expect(members(inScene("(a).b:go (a).b.@1"))).toEqual([]);
  });
});

describe("a value of a style, animation or morph whose receiver has no fields (I-578)", () => {
  const globals = 'store accent = "#f00"\nstore palette = { hp = 1 }\n';
  const config = {
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
  } as NonNullable<Parameters<typeof labelsAt>[1]>["config"];
  const program = compileProject(globals);
  const offered = (source: string) => labelsAt(globals + source, { config, program }).sort();
  const timing = (kind: string, field: string) => `override ${kind} {\n  timing {\n    ${field}\n  }\n}\n`;

  test.each([
    ["a style after a space", "override style.card {\n  color = unknown. @1\n}\n"],
    ["a style after a colon and a space", "override style.card {\n  color = palette: @1\n}\n"],
    ["a style's choices", "override style.card {\n  text_align = unknown.@1\n}\n"],
    ["a call in a style", "override style.card {\n  color = rgb(unknown. @1)\n}\n"],
    ["a string in a style", 'override style.card {\n  color = "{unknown. @1}"\n}\n'],
    ["an animation's duration", timing("animation.spin", "duration = unknown. @1")],
    ["an animation's iterations", timing("animation.spin", "iterations = unknown. @1")],
    ["an animation's easing", timing("animation.spin", "easing = unknown.@1")],
    ["a morph's duration", "define morph.blink {\n  duration = unknown. @1\n}\n"],
    ["a call's result", "override style.card {\n  color = make(). @1\n}\n"],
  ])("offers no variables or choices in %s", (_name, source) => {
    expect(offered(source)).toEqual([]);
  });

  test("still offers the number constants after the global math", () => {
    expect(offered(timing("animation.spin", "duration = math.@1"))).toContain("pi");
    expect(offered(timing("animation.spin", "duration = 1 + math.p@1"))).toContain("pi");
    expect(offered(timing("animation.spin", "duration = math. @1"))).toEqual([]);
  });
});

describe("a defined asset that is only part of a style-like define's value (I-578)", () => {
  const kinds = ["image", "audio", "font", "video", "layeredimage", "filteredimage"];
  const assets = kinds.map((kind) => `define ${kind}.hero {\n}\n`).join("");
  const globals = `store z = 1\n${assets}`;
  const config = {
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS },
  } as NonNullable<Parameters<typeof labelsAt>[1]>["config"];
  const program = compileProject(globals);
  const offered = (source: string) => labelsAt(globals + source, { config, program });
  const style = (value: string) => `override style.card {\n  image = ${value}\n}\n`;
  const places: Record<string, (value: string) => string> = {
    style,
    "a state of a style": (value) => `override style.card {\n  hovered {\n    image = ${value}\n  }\n}\n`,
    animation: (value) => `override animation.spin {\n  timing {\n    iterations = ${value}\n  }\n}\n`,
    theme: (value) => `define theme.dark {\n  colors {\n    x = ${value}\n  }\n}\n`,
    framing: (value) => `define framing.close {\n  zoom = ${value}\n}\n`,
    morph: (value) => `define morph.blink {\n  duration = ${value}\n}\n`,
    texteffect: (value) => `define texteffect.wave {\n  duration = ${value}\n}\n`,
  };

  test.each([
    "image.he@1:x()",
    "image.@1:x()",
    "image.he@1 :x()",
    "image.he@1.x",
    "image.he@1[1]",
    "image.he@1()",
    'image.he@1"s"',
    "image.he@1 + 1",
    "1 + image.he@1",
    "image.he@1 .. z",
    "z .. image.he@1",
    "image.he@1 == z",
    "z or image.he@1",
    "not image.he@1",
    "-image.he@1",
    "f(image.he@1)",
    "(image.he@1):x()",
    '"{image.he@1}"',
    "image.he@1 :: Foo",
    "if z then image.he@1 else z",
    'image["he@1"]',
    "image['@1']",
  ])("is not offered in %j", (value) => {
    const offering = Object.keys(places).filter((place) => offered(places[place]!(value)).includes("hero"));
    expect(offering).toEqual([]);
  });

  test.each(kinds)("is offered as a whole value and not as a part, for the kind %s", (kind) => {
    expect(offered(style(`${kind}.he@1`))).toContain("hero");
    for (const part of [`${kind}.he@1:x()`, `${kind}.he@1[1]`, `${kind}.he@1 .. z`, `f(${kind}.he@1)`, `${kind}["he@1"]`]) {
      expect(offered(style(part)), part).not.toContain("hero");
    }
  });

  test("leaves the fields written to a global of that name on offer", () => {
    const store = "store image = { accent = 1 }\ndefine image.hero {\n}\n";
    const compiled = compileProject(store);
    for (const part of ["image.@1:x()", "rgb(image.@1)", "image.@1 .. 1", 'rgb(image["@1"])']) {
      expect(labelsAt(store + style(part), { config, program: compiled }), part).toEqual(["accent"]);
    }
  });
});

describe("a global named like an asset kind that holds a define (I-578)", () => {
  const kinds = ["image", "audio", "font", "video", "layeredimage", "filteredimage"];
  const defines =
    'define character.ALICE {\n  name = "Alice"\n}\ndefine weapon {\n  power = 1\n}\ndefine weapon.sword {\n  length = 4\n}\ndefine image.hero {\n  width = 10\n}\n';
  const program = compileProject(defines);
  const inStyle = (value: string) => `override style.card {\n  color = ${value}\n}\n`;
  const inMethod = (value: string) => `define card {\n  go()\n    return ${value}\n  end\n}\n`;
  const offered = (store: string, place: string) => labelsAt(defines + store + place, { program }).sort();

  test.each(kinds)("offers the inherited fields and the defines of a kind for %s", (kind) => {
    for (const place of [(value: string) => inStyle(`rgb(${value})`), inMethod]) {
      const instance = offered(`store ${kind} = new character.ALICE()\n`, place(`${kind}.@1`));
      expect(instance).toEqual(expect.arrayContaining(["aliases", "avatar", "name"]));
      const group = offered(`store ${kind} = weapon\n`, place(`${kind}.@1`));
      expect(group).toEqual(expect.arrayContaining(["power", "sword"]));
      const nested = offered(`store ${kind} = { sub = new character.ALICE() }\n`, place(`${kind}.sub.@1`));
      expect(nested).toEqual(["aliases", "avatar", "name"]);
    }
  });

  test("a defined asset offers its own and its built-in fields in a style too", () => {
    expect(offered("", inStyle("image.hero.@1"))).toEqual(["data", "src", "width"]);
    expect(offered("", inMethod("image.hero.@1"))).toEqual(["data", "src", "width"]);
    expect(offered("", inStyle("rgb(image.@1)"))).toEqual([]);
  });
});

describe("a member on the line after its dot or colon (I-578)", () => {
  const HERO = "store hero = { hp = 10, go = function() end }\nstore score = 1\n";
  const inMain = (body: string) => `${HERO}function main()\n  ${body}\nend\n`;

  test.each([
    ["a field", inMain("return hero.\n    h@1"), ["go", "hp"]],
    ["a field not yet typed", inMain("return hero.\n    @1"), ["go", "hp"]],
    ["a method", inMain("hero:\n    g@1()"), ["go"]],
    ["an argument", inMain("foo(hero.\n    h@1)"), ["go", "hp"]],
    ["a table's field", inMain("local t = {\n    a = hero.\n      h@1\n  }"), ["go", "hp"]],
    ["a define's method", `${HERO}define card {\n  go()\n    return hero.\n      h@1\n  end\n}\n`, ["go", "hp"]],
  ])("is offered for %s", (_name, source, expected) => {
    expect(members(source)).toEqual(expected);
  });

  test.each([
    ["a keyword that ends the block", inMain("hero.").replace("\nend", "\ne@1nd")],
    ["a type", inMain("local n:\n    h@1")],
    ["the story line after a marked statement", `${HERO}scene s\n  & x = hero.\n  h@1\nend\n`],
    ["the line after a store", `${HERO}store x = hero.\n  h@1\n`],
    ["the next field of a define", `${HERO}define card {\n  x = hero.\n  h@1\n}\n`],
    ["the next field of a style", `${HERO}override style.card {\n  color = hero.\n  h@1\n}\n`],
  ])("is not read for %s", (_name, source) => {
    expect(members(source)).not.toContain("hp");
  });

  test("is offered in a Luau file outside any function", () => {
    const uri = "file:///proj/lib.sdm";
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    const text = "local hero = { hp = 10 }\nreturn hero.\n  h";
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const scripts = getAnnotatedScripts(uri, { [uri]: 1 }, {
      document: (each: string) => documents.get(each),
      annotations: (each: string) => documents.annotations(each),
      tree: (each: string) => documents.tree(each),
    });
    const items = getCompletions(document, documents.tree(uri), scripts, undefined, undefined, document.positionAt(text.length), undefined);
    expect((items ?? []).map((item) => item.label)).toEqual(["hp"]);
  });
});
