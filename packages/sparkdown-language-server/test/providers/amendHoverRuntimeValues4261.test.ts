// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, type ProjectAsset } from "./completionHarness";

const URI = "file:///proj/main.sd";

const OVER = "  -- keeps the rest";

const HEAD = `store base = 3
store v = base + 4
store seven = 7
store tint = "red"
store mine = { a = 1, b = 2 }
const a = 3
const c = a + 4

define ware {
  price = 1
  size = 2
}

define item {
  price = v
  size = 2
}

define item.plain {
}

`;

const define = (body: string) => `define ware.other {\n  ${body}\n}`;
const override = (body: string) => `override ware.other {\n  ${body}\n}`;

const shown = async (body: string, target = "ware.other", assets: ProjectAsset[] = []): Promise<string[]> => {
  const header = `override ${target} {\n}\n`;
  const text = `${HEAD}${body}\n\n${header}`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const position = document.positionAt(text.length - header.length + 1);
  const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), compileProject(text, assets), undefined, position);
  const lines = (hover!.contents as { value: string }).value.split("\n");
  const from = lines.indexOf(`${target} {`);
  expect(from).toBeGreaterThan(0);
  const properties: string[] = [];
  for (const line of lines.slice(from + 1, lines.indexOf("}", from))) {
    if (/^ {2}[^\s}]/.test(line)) properties.push(line.slice(2));
    else properties.push(`${properties.pop()}\n${line}`);
  }
  return properties;
};

const messages = (text: string, assets: ProjectAsset[] = []) =>
  Object.values(compileProject(`${HEAD}${text}\n\nscene start\n  Hello.\nend\n`, assets).diagnostics ?? {})
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));

describe("the hover on an `override` header prints keys a script accepts (#4279)", { timeout: 300000 }, () => {
  it.each([
    ["ware.other", '["background-color"] = "blue"'],
    ["ware.other", '["my key"] = 2'],
    ["ware.other", '["end"] = 2'],
    ["ware.other", 'price = { ["background-color"] = "blue", ["my key"] = { ["end"] = 2, plain = 3 } }'],
    ["style.mine", '["background-color"] = "blue"'],
    ["style.mine", '["@hovered, @pressed"] = { color = "red", [":where(&)"] = { ["my-key"] = "a" } }'],
  ])("shows in `%s` the key of `%s`", async (target, line) => {
    expect(await shown(`define ${target} {\n  ${line}\n}`, target)).toContain(line);
  });

  it.each([
    ["style.mine", ['["background-color"] = "blue"', '["my key"] = "a"', '[":where(&)"] = { ["font-size"] = "2px" }']],
    ["ware.other", ['declare ["background-color"] = "blue"', 'declare ["my key"] = 2', 'declare extra = { ["my key"] = { ["a-b"] = 1 } }']],
  ])("prints a `%s` that compiles again without a message", async (target, body) => {
    const block = (lines: string[]) => `define ${target} {\n${lines.map((line) => `  ${line}`).join("\n")}\n}`;
    expect(messages(block(body))).toEqual([]);
    const lines = await shown(block(body), target);
    const again = lines.map((line) => (target.startsWith("ware") && !/^(?:price|size) /.test(line) ? `declare ${line}` : line));
    expect(lines).toEqual(expect.arrayContaining(body.map((line) => line.replace("declare ", ""))));
    expect(messages(block(again))).toEqual([]);
  });

  it("prints a built-in style that compiles again without a message", async () => {
    const lines = await shown("", "style.button");
    expect(lines.some((line) => line.startsWith('[":where(&)"]') || line.startsWith('["@'))).toBe(true);
    expect(messages(`define style.mine {\n${lines.map((line) => `  ${line}`).join("\n")}\n}`)).toEqual([]);
  });
});

describe("the hover on a transition leaves out a duration known only when the story runs (#4278)", { timeout: 300000 }, () => {
  const plays = async (body: string) => {
    const text = `${HEAD}define animation.late {
  timing {
    duration = v
  }
}

define animation.known {
  timing {
    duration = 9
  }
}

define transition.tr {
  ${body}
}

scene start
  [[show backdrop sky using tr]]
end
`;
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(URI)!;
    const program = compileProject(text, [{ type: "image", name: "sky", ext: "png" }]);
    const position = document.positionAt(text.indexOf("tr]]") + 1);
    const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), program, undefined, position);
    return (hover!.contents as { value: string }).value.split("\n").filter((line) => line.startsWith("- "));
  };

  it.each([
    ["on_show = animation.late", "- arrives by `late`"],
    ["on_hide = animation.late", "- leaves by `late`"],
    ["screen = animation.late", "- plays `late` on `screen`"],
    ["on_show = animation.known", "- arrives by `known` (9)"],
    ["on_hide = animation.known", "- leaves by `known` (9)"],
    ["screen = animation.known", "- plays `known` (9) on `screen`"],
  ])("reads `%s`", async (body, line) => {
    expect(await plays(body)).toContain(line);
  });
});

describe("the hover on an `override` header shows what the script wrote for a run-time value (#4261)", { timeout: 300000 }, () => {
  it.each([
    ["price = 7", "price = 7"],
    ["price = seven", "price = 7"],
    ["price = { a = seven, b = 2 }", "price = { a = 7, b = 2 }"],
    ["price = nil", "price = 1"],
    ["price = item.plain", "price = item.plain"],
    ["price = { at = item.plain }", "price = { at = item.plain }"],
    ["price = { item.plain, 2 }", "price = { item.plain, 2 }"],
  ])("shows the known value of `%s` as `%s`", async (written, line) => {
    expect(await shown(define(written))).toEqual([line, "size = 2"]);
  });

  it.each([
    "price = v",
    "price = c",
    "price = -v",
    "price = function() return 3 end",
    "price = { a = v, b = 2 }",
    "price = { a = v * 2, b = (v) }",
    "price = { 1, v, { a = v, b = tostring(v) } }",
    "price = { 1, { a = v, b = 2 } }",
    "price = { [v] = 1, b = 2 }",
    "price {\n    a = v * 2\n    b = 2\n  }",
  ])("shows `%s` as it is written", async (written) => {
    expect(await shown(define(written))).toEqual([written, "size = 2"]);
  });

  it.each([
    ["the value a later `override` writes", `${define("price = 7")}\n\n${override("price = v")}`, ["price = v", "size = 2"]],
    ["the value of an `override` above the definition", `${override("price = v")}\n\n${define("price = 7")}`, ["price = v", "size = 2"]],
    ["a literal a later `override` writes", `${define("price = v")}\n\n${override("price = 9")}`, ["price = 9", "size = 2"]],
    ["the default again when an `override` writes `nil`", `${define("price = 7")}\n\n${override("price = nil")}`, ["price = 1", "size = 2"]],
    ["the default again when an `override` writes `(nil)`", `${define("price = 7")}\n\n${override("price = (nil)")}`, ["price = 1", "size = 2"]],
    ["the default again when an `override` writes `nil` over a run-time value", `${define("price = v")}\n\n${override("price = nil")}`, ["price = 1", "size = 2"]],
    ["a run-time value of the parent under a `nil`", `define ware.dad {\n  price = v\n}\n\ndefine ware.other as dad {\n  price = 7\n}\n\n${override("price = nil")}`, ["price = v", "size = 2"]],
    ["a run-time value written after a `nil`", `${define("price = 7")}\n\n${override("price = nil")}\n\n${override("price = v")}`, ["price = v", "size = 2"]],
    ["the default again after a `replace`", `${define("price = v")}\n\nreplace ware.other {\n  size = 4\n}`, ["price = 1", "size = 4"]],
    ["a value of the parent", "define ware.dad {\n  price = v\n}\n\ndefine ware.other as dad {\n}", ["price = v", "size = 2"]],
    ["a literal written over the parent's value", `define ware.dad {\n  price = v\n}\n\ndefine ware.other as dad {\n  price = 5\n}`, ["price = 5", "size = 2"]],
    ["a value an `override` gives the kind", "override ware {\n  price = v\n}\n\ndefine ware.other {\n}", ["price = v", "size = 2"]],
    ["that a run-time table joins a known one", `${define("size = { a = 1, b = 2 }")}\n\n${override("size = { b = v }")}`, ["price = 1", `size = { b = v }${OVER}`]],
    ["that a block joins the table of a variable", `${define("size = mine")}\n\n${override("size { a = 3 }")}`, ["price = 1", `size { a = 3 }${OVER}`]],
    ["that a block joins the table of the parent's variable", "define ware.dad {\n  size = mine\n}\n\ndefine ware.other as dad {\n  size { a = 3 }\n}", ["price = 1", `size { a = 3 }${OVER}`]],
    ["that a variable's table joins the definition's own block", `${define("size { a = 3 }")}\n\n${override("size = mine")}`, ["price = 1", `size = mine${OVER}`]],
    ["that a variable's table replaces the parent's block", "define ware.dad {\n  size { a = 3 }\n}\n\ndefine ware.other as dad {\n  size = mine\n}", ["price = 1", "size = mine"]],
    ["that a variable's table replaces the parent's block in an `override` too", `define ware.dad {\n  size { a = 3 }\n}\n\ndefine ware.other as dad {\n}\n\n${override("size = mine")}`, ["price = 1", "size = mine"]],
    ["that a known table joins a run-time one", `${define("size = { a = v, b = 2 }")}\n\n${override("size = { b = 3 }")}`, ["price = 1", `size = { b = 3 }${OVER}`]],
  ])("shows %s", async (_name, body, lines) => {
    expect((await shown(body)).sort()).toEqual(lines);
  });

  it("shows the numbered items of the definition's own body, and what the script wrote for a run-time one (I-4842)", async () => {
    expect((await shown(define("[1] = 7\n  [2] = v"))).sort()).toEqual(['["1"] = 7', "[2] = v", "price = 1", "size = 2"]);
    expect((await shown(define("[1] = v") + "\n\n" + override("[1] = 9"))).sort()).toEqual(['["1"] = 9', "price = 1", "size = 2"]);
  });

  it("keeps a run-time value of the kind in the list", async () => {
    expect((await shown("", "item")).sort()).toEqual(["price = v", "size = 2"]);
    expect((await shown("", "item.plain")).sort()).toEqual(["price = v", "size = 2"]);
  });

  it("shows the variable a built-in kind's property reads", async () => {
    expect(await shown("define style.mine {\n  opacity = 1\n  color = tint\n}", "style.mine")).toEqual(["color = tint", 'opacity = "1"']);
    expect(await shown("override style.button {\n  background_color = tint\n}", "style.button")).toContain("background_color = tint");
    const timing = "timing {\n    duration = v\n    delay = 2\n  }";
    expect(await shown(`define animation.mine {\n  ${timing}\n}`, "animation.mine")).toContain(`${timing}${OVER}`);
  });

  it.each([
    ["background_color", '["background-color"]'],
    ['["background-color"]', "background_color"],
  ])("reads `%s` and `%s` of a style as one property", async (first, second) => {
    const style = (keyword: string, body: string) => `${keyword} style.mine {\n  ${body}\n}\n\n`;
    const literal = await shown(style("define", `${first} = tint`) + style("override", `${second} = "blue"`), "style.mine");
    expect(literal).toEqual([`${second} = "blue"`]);
    expect(await shown(style("define", `${first} = "blue"`) + style("override", `${second} = tint`), "style.mine")).toEqual([`${second} = tint`]);
  });

  it("keeps the fields a file gives beside a run-time value", async () => {
    const picture: ProjectAsset = { type: "image", name: "sky", ext: "png" };
    for (const keyword of ["define", "override"]) {
      const lines = await shown(`${keyword} image.sky {\n  note = v\n}`, "image.sky", [picture]);
      expect(lines, keyword).toEqual(expect.arrayContaining(["note = v", 'src = "/proj/sky.png"', 'ext = "png"']));
    }
  });
});
