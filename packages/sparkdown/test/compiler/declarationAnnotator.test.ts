import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

interface Decl {
  type: string;
  text: string;
}

function collectDeclarations(source: string): Decl[] {
  const reg = new SparkdownDocumentRegistry(["declarations"]);
  const uri = "file:///decl.sd";
  reg.set({
    textDocument: { uri, text: source, version: 1, languageId: "sparkdown" },
  });
  const annotations = reg.annotations(uri);
  if (!annotations) throw new Error("no annotations");
  const out: Decl[] = [];
  const cur = annotations.declarations.iter();
  while (cur.value) {
    out.push({ type: cur.value.type as string, text: source.slice(cur.from, cur.to).trim() });
    cur.next();
  }
  return out;
}

function has(decls: Decl[], type: string, text: string): boolean {
  return decls.some((d) => d.type === type && d.text === text);
}

describe("DeclarationAnnotator · current Luau grammar", () => {
  test("functions, params, store/const/local variables, defines", () => {
    const decls = collectDeclarations(`store FOO = 1
function greet(who, times)
  const BAR = 2
  local msg = "hi"
end
layout hud {
  text
}
`);
    expect(has(decls, "var", "FOO")).toBe(true);
    expect(has(decls, "function", "greet")).toBe(true);
    expect(has(decls, "param", "who")).toBe(true);
    expect(has(decls, "param", "times")).toBe(true);
    expect(has(decls, "const", "BAR")).toBe(true);
    expect(has(decls, "var", "msg")).toBe(true);
    expect(has(decls, "define", "hud")).toBe(true);
  });

  test("narrative beats: scene / branch / label (already live, must stay)", () => {
    const decls = collectDeclarations(`scene main
  branch after
    choose
      * Hi
    then (gathered)
      done
    end
  end
end
`);
    expect(has(decls, "scene", "main")).toBe(true);
    expect(has(decls, "branch", "after")).toBe(true);
    expect(has(decls, "label", "gathered")).toBe(true);
    expect(decls.filter((d) => d.type === "end").length).toBe(2);
  });

  test("an end is marked only where it closes a scene or branch", () => {
    const decls = collectDeclarations(`scene main
  if true then
    Yes.
  end
  function helper()
    return 1
  end
  branch after
    Inside.
  end
  Later.
end
`);
    expect(decls.map((d) => `${d.type} ${d.text}`)).toEqual([
      "scene main",
      "function helper",
      "branch after",
      "end end",
      "end end",
    ]);
  });

  test("reassignment is not a declaration (only the `store` definition is)", () => {
    const decls = collectDeclarations(`store score = 0
function bump()
  score = score + 1
end
`);
    expect(decls.filter((d) => d.text === "score").length).toBe(1);
    expect(has(decls, "var", "score")).toBe(true);
  });

  test("a local with no initializer that another statement follows on its line is a declaration", () => {
    const decls = collectDeclarations(`function main()
  local first return first
  local second if second then end
  local third, fourth return third
end
`);
    expect(has(decls, "var", "first")).toBe(true);
    expect(has(decls, "var", "second")).toBe(true);
    expect(has(decls, "var", "third")).toBe(true);
    expect(has(decls, "var", "fourth")).toBe(true);
    expect(decls.filter((d) => d.text === "first").length).toBe(1);
  });

  test("a word after a comment in a block body declares nothing", () => {
    const decls = collectDeclarations(`define style.banner {
--[[ note ]] "accidental"
}
layout hud {
  text "hi"
--[[ note ]] stray
}
component card(title) {
  --[[ note ]] other
}
screen menu {
--[[ note ]] extra
}
define animation.fade {
--[[ note ]] "spare"
}
external message(text) --[[ note ]] more
`);
    const defines = decls.filter((d) => d.type === "define").map((d) => d.text);
    expect(defines).toEqual(["banner", "hud", "card", "menu", "fade"]);
    const functions = decls.filter((d) => d.type === "function").map((d) => d.text);
    expect(functions).toEqual(["message"]);
  });

  test.each([
    ["generic", "function f(list)\n  for item, count in pairs(list) do\n    local a = item\n  end\nend\n"],
    ["numeric", "function f(list)\n  for item: number, count = list, 2 do\n    local a = item\n  end\nend\n"],
    ["story-level", "scene s(list)\n  for item: number, count in list do\n    You {item}.\n  end\nend\n"],
    ["explicit", "scene s(list)\n  & for item, count in list do print(item) end\nend\n"],
    ["layout", "layout L {\n  for item, count in list do\n    text \"{item}\"\n  else\n    text \"{list}\"\n  end\n}\n"],
  ])("a %s loop declares the variables of its header and nothing it reads", (_form, source) => {
    const loops = collectDeclarations(source).filter((d) => d.type === "loop");
    expect(loops.map((d) => d.text)).toEqual(["item", "count"]);
  });

  test("a loop variable named like a library is declared", () => {
    const decls = collectDeclarations("function f(t)\n  for i, table in t do\n    print(string, table)\n  end\nend\n");
    expect(decls.filter((d) => d.type === "loop").map((d) => d.text)).toEqual(["i", "table"]);
  });

  test("every name in a header is declared, separated by a comma or not", () => {
    const decls = collectDeclarations("function f(t)\n  for each item in t do\n  end\nend\n");
    expect(decls.filter((d) => d.type === "loop").map((d) => d.text)).toEqual(["each", "item"]);
  });

  test("a while condition declares no loop variable", () => {
    const decls = collectDeclarations(
      "function f(a)\n  while a do\n    a = b\n  end\nend\nscene s\n  while a do\n    Hi.\n  end\n  & while a do print(a) end\n  & while a = 1 do print(a) end\nend\n",
    );
    expect(decls.filter((d) => d.type === "loop")).toEqual([]);
  });

  test("a component's and an external function's parameters are declared as parameters", () => {
    const decls = collectDeclarations("component card(size) {\n}\nexternal ring(bell)\n");
    expect(decls.map((d) => `${d.type} ${d.text}`)).toEqual([
      "define card",
      "param size",
      "function ring",
      "param bell",
    ]);
  });
});
