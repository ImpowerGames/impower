import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getDeclarationScopes } from "../../src/utils/annotations/getDeclarationScopes";
import { complete, labelsAt } from "./completionHarness";

const offers = (source: string, name: string) =>
  Object.fromEntries(
    [...source.matchAll(/@(\d)/g)].map(([, at]) => [
      at!,
      labelsAt(source, { at: at! }).filter((label) => label === name).length,
    ]),
  );

describe("a for loop's variables are offered in its body (I-3996)", () => {
  test.each([
    ["generic", "store list = {1}\nfunction f()\n  local b = i@1\n  for item in list do\n    local a = it@2\n  end\n  local c = i@3\nend\n"],
    ["numeric", "function f()\n  local b = i@1\n  for item = 1, 2 do\n    local a = it@2\n  end\n  local c = i@3\nend\n"],
    ["story-level", "store list = {1}\nscene s\n  You {i@1}.\n  for item in list do\n    You {it@2}.\n  end\n  You {i@3}.\nend\n"],
    ["layout", "store list = {1}\nlayout L {\n  text \"{i@1}\"\n  for item in list do\n    text \"{it@2}\"\n  end\n  text \"{i@3}\"\n}\n"],
    ["component", "store list = {1}\ncomponent C {\n  text \"{i@1}\"\n  for item in list do\n    text \"{it@2}\"\n  end\n  text \"{i@3}\"\n}\n"],
  ])("a %s loop offers its variable in its body only", (_form, source) => {
    expect(offers(source, "item")).toEqual({ 1: 0, 2: 1, 3: 0 });
  });

  test("a loop on one line offers its variable in its body only", () => {
    const source = "function f()\n  for item = 1, 2 do local a = it@1 end\n  local b = i@2\nend\n";
    expect(offers(source, "item")).toEqual({ 1: 1, 2: 0 });
  });

  test("a loop offers its variable on an empty line of its body", () => {
    expect(labelsAt("function f()\n  for item = 1, 2 do\n    @1\n  end\nend\n")).toContain("item");
  });

  test("a loop that has no end yet offers its variable", () => {
    expect(labelsAt("function f()\n  for item = 1, 2 do\n    local a = it@1\n")).toContain("item");
  });

  test.each([
    ["`for each` in a function", "function f(rows)\n  for each item in rows do\n    local a = it@1\n  end\nend\n"],
    ["`for each` in a scene", "scene s(rows)\n  for each item in rows do\n    You {it@1}.\n  end\nend\n"],
    ["`for each` in a layout", "layout L {\n  for each item in rows do\n    text \"{it@1}\"\n  end\n}\n"],
    ["a semicolon between variables", "function f(rows)\n  for key; item in rows do\n    local a = it@1\n  end\nend\n"],
    ["no `do`", "function f(rows)\n  for item in rows\n    local a = it@1\n  end\nend\n"],
    ["a colon for `do`", "layout L {\n  for item in rows:\n    text \"{it@1}\"\n  end\n}\n"],
    ["neither `in` nor `=`", "function f(rows)\n  for item do\n    local a = it@1\n  end\nend\n"],
  ])("a header written with %s offers no loop variable", (_mistake, source) => {
    const { labels } = complete(source);
    for (const name of ["each", "key", "item"]) expect(labels).not.toContain(name);
  });

  test("an explicit loop on one line offers its variable after `for` and not after `while`", () => {
    const source = "scene s\n  & for item = 1, 2 do print(it@1) end\n  & while item = 1 do print(it@2) end\nend\n";
    expect(offers(source, "item")).toEqual({ 1: 1, 2: 0 });
  });

  test("every variable of a header is offered, and none of the names its list reads", () => {
    const source = "function f(rows)\n  for key: number, value in pairs(rows) do\n    local a = @1\n  end\nend\n";
    const { labels, detail } = complete(source);
    expect(labels).toEqual(expect.arrayContaining(["key", "value", "rows"]));
    expect(detail("key")).toBe("var");
    expect(detail("value")).toBe("var");
    expect(detail("rows")).toBe("param");
  });

  test.each([
    ["generic", "store list = {1}\nfunction f()\n  for item in i@1 do\n  end\nend\n"],
    ["numeric", "function f()\n  for item = i@1, 2 do\n  end\nend\n"],
    ["numeric limit", "function f()\n  for item = 1, i@1 do\n  end\nend\n"],
    ["story-level", "scene s\n  for item in i@1 do\n    Hi.\n  end\nend\n"],
    ["layout", "layout L {\n  for item in i@1 do\n    text \"a\"\n  end\n}\n"],
  ])("a %s header does not offer its own variable", (_form, source) => {
    expect(labelsAt(source)).not.toContain("item");
  });

  test("a layout loop's else does not offer the variable, and an else inside its body does", () => {
    const source = "store list = {1}\nlayout L {\n  for item in list do\n    if list then\n      text \"{it@1}\"\n    else\n      text \"{it@2}\"\n    end\n  else\n    text \"{it@3}\"\n  end\n}\n";
    expect(offers(source, "item")).toEqual({ 1: 1, 2: 1, 3: 0 });
  });

  test.each([
    ["const", "function f()\n  const item = 1"],
    ["param", "function f(item)"],
    ["function", "function item() end\nfunction f()"],
  ])("a loop variable shadows an outer %s once, and restores it after the loop", (outer, header) => {
    const source = `${header}\n  for item = 1, 2 do\n    local a = it@1\n  end\n  local b = it@2\nend\n`;
    expect(offers(source, "item")).toEqual({ 1: 1, 2: 1 });
    expect(complete(source, { at: "1" }).detail("item")).toBe("var");
    expect(complete(source, { at: "2" }).detail("item")).toBe(outer);
  });

  test("a local function in a loop's body shadows the loop variable", () => {
    const source = "function f()\n  for item = 1, 2 do\n    local a = it@1\n    local function item() end\n    local b = it@2\n  end\nend\n";
    expect(offers(source, "item")).toEqual({ 1: 1, 2: 1 });
    expect(complete(source, { at: "1" }).detail("item")).toBe("var");
    expect(complete(source, { at: "2" }).detail("item")).toBe("function");
  });

  test.each([
    ["generic", "function f(rows)\n  for i, table in rows do\n    local a = table.@1\n  end\n  local b = table.@2\nend\n"],
    ["numeric", "function f()\n  for table = 1, 2 do\n    local a = table.@1\n  end\n  local b = table.@2\nend\n"],
    ["story-level", "scene s(rows)\n  for i, table in rows do\n    Hello {table.@1}.\n  end\n  Hello {table.@2}.\nend\n"],
    ["layout", "layout L {\n  for i, table in rows do\n    text \"{table.@1}\"\n  end\n  text \"{table.@2}\"\n}\n"],
  ])("a %s loop variable named table hides the library in its body only", (_form, source) => {
    expect(offers(source, "insert")).toEqual({ 1: 0, 2: 1 });
    expect(offers(source.replace(/table(?!\.)/g, "tables"), "insert")).toEqual({ 1: 1, 2: 1 });
  });

  test("another script's loop variables and component parameters are not in scope", () => {
    const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
    const texts = {
      "file:///main.sd": "function f()\n  local a = 1\nend\n",
      "file:///other.sd": "function g()\n  for item = 1, 2 do\n  end\nend\nreplace component card(size) {\n}\nexternal ring(bell)\n",
    };
    for (const [uri, text] of Object.entries(texts)) {
      documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    }
    const scripts = new Map(Object.keys(texts).map((uri) => [uri, {
      annotations: documents.annotations(uri),
      tree: documents.tree(uri),
      read: (from: number, to: number) => documents.get(uri)!.read(from, to),
    }]));
    const scopes = getDeclarationScopes(scripts, { uri: "file:///main.sd", offset: 27 });
    expect(Object.values(scopes).flatMap((scope) => Object.values(scope).flat()).sort()).toEqual(["a", "card", "f", "g", "ring"]);
  });

  test.each(["item", " in rows", "in", " do", "for ", "rows", "it\n  end"])("typing %j into the script offers the variable", (typed) => {
    const source = "function f(rows)\n  for item in rows do\n    local a = it@1\n  end\nend\n";
    const text = source.replace("@1", "");
    const at = text.lastIndexOf(typed);
    const editedFrom = text.slice(0, at) + text.slice(at + typed.length);
    expect(labelsAt(source, { editedFrom })).toContain("item");
  });

  test.each(["value", "table"])("typing the comma before a line break offers the variable %s on the next line", (name) => {
    const source = `function f(rows)\n  for item,\n    ${name}\n    in rows do\n    local a = @1\n  end\nend\n`;
    const editedFrom = source.replace("@1", "").replace("item,", "item");
    expect(complete(source, { editedFrom }).detail(name)).toBe("var");
  });
});

describe("a component's parameters are offered in the component only (I-3998)", () => {
  test("a component's parameter is offered inside its braces and nowhere else", () => {
    const source = [
      "replace component card(size) {",
      "  text \"{s@1}\"",
      "  if s@2 then",
      "    text \"a\"",
      "  end",
      "}",
      "scene start",
      "  You {s@3}.",
      "end",
      "function f()",
      "  local a = s@4",
      "end",
      "component other(name) {",
      "  text \"{s@5}\"",
      "}",
      "layout L {",
      "  text \"{s@6}\"",
      "}",
      "",
    ].join("\n");
    expect(offers(source, "size")).toEqual({ 1: 1, 2: 1, 3: 0, 4: 0, 5: 0, 6: 0 });
    expect(complete(source, { at: "1" }).detail("size")).toBe("param");
  });

  test("a component's parameter shadows a top-level name inside the component only", () => {
    const source = "const size = 1\nreplace component card(size) {\n  text \"{s@1}\"\n}\nfunction f()\n  local a = s@2\nend\n";
    expect(offers(source, "size")).toEqual({ 1: 1, 2: 1 });
    expect(complete(source, { at: "1" }).detail("size")).toBe("param");
    expect(complete(source, { at: "2" }).detail("size")).toBe("const");
  });

  test("a component's parameter named table hides the library inside the component only", () => {
    const source = "replace component card(table) {\n  text \"{table.@1}\"\n}\nfunction f()\n  local a = table.@2\nend\n";
    expect(offers(source, "insert")).toEqual({ 1: 0, 2: 1 });
  });

  test("a component that has no body yet offers its parameter nowhere", () => {
    expect(labelsAt("component card(size)\nfunction f()\n  local a = s@1\nend\n")).not.toContain("size");
  });

  test("a component written after an open scene keeps its parameter to itself", () => {
    const source = "scene start\n  Hi.\ncomponent card(size) {\n  text \"{s@1}\"\n}\nscene next\n  You {s@2}.\nend\n";
    expect(offers(source, "size")).toEqual({ 1: 1, 2: 0 });
  });

  test("an external function's parameters are offered nowhere", () => {
    const source = "external ring(bell)\nscene start\n  You {b@1}.\nend\nfunction f()\n  local a = b@2\nend\n";
    expect(offers(source, "bell")).toEqual({ 1: 0, 2: 0 });
    expect(labelsAt("external ring(bell)\nfunction f()\n  local a = r@1\nend\n")).toContain("ring");
  });

  test("a scene's and a branch's parameters stay offered in their sections", () => {
    const source = "scene start(size)\n  You {s@1}.\n  branch part(step)\n    You {s@2}.\n  end\nend\nscene other\n  You {s@3}.\nend\n";
    expect(offers(source, "size")).toEqual({ 1: 1, 2: 1, 3: 0 });
    expect(offers(source, "step")).toEqual({ 1: 0, 2: 1, 3: 0 });
  });
});
