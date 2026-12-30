// @vitest-environment node
import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject } from "./completionHarness";

const URI = "file:///proj/main.sd";

const DEFINITIONS = {
  optionals: DEFAULT_OPTIONAL_DEFINITIONS,
  schemas: DEFAULT_SCHEMA_DEFINITIONS,
  descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
};

const compile = (text: string) =>
  compileProject(`define ware {\n  price = 1\n}\n\n${text}\n\nlayout a {\n  text "Hi"\n}\n\nscene start\n  Hello.\nend\n`, [], DEFINITIONS);

const messages = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));

const boxIn = async (program: SparkProgram, target: string): Promise<string | undefined> => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text: `override ${target} {\n}\n`, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), program, undefined, document.positionAt(1));
  return /```sparkdown\n([\s\S]*?)\n```/.exec((hover?.contents as { value: string } | undefined)?.value ?? "")?.[1];
};

const entryAt = (program: SparkProgram, target: string) => {
  const [type, name] = target.split(".");
  return program.context![type!]![name!];
};

const printed = async (target: string, body: string): Promise<string> => {
  const definition = `define ${target} {\n  ${body}\n}`;
  const program = compile(definition);
  expect(messages(program)).toEqual([]);
  const box = (await boxIn(program, target))!;
  const again = compile(`${definition}\n\noverride ${box}`);
  expect(messages(again)).toEqual([]);
  expect(entryAt(again, target)).toEqual(entryAt(program, target));
  return box;
};

const lines = (...body: string[]) => body.join("\n  ");

describe("the hover on an `override` header prints a nested rule of a style as an author writes it (#4952)", { timeout: 300000 }, () => {
  it.each([
    '(>> thread) { gap = "12px" }',
    '(> text) { color = "red" }',
    '(> text.headline) { text_size = "24px", text_weight = "bold" }',
    '(+ incoming) { color = "red" }',
    '(&.secondary) { color = "red" }',
    '(@hovered) { color = "red" }',
    '(@hovered) { (@before) { opacity = "0.3" } }',
    '(@hovered) { color = color.red, (@before) { opacity = "0.3" }, opacity = "1" }',
    '(@screen_size(sm)) { color = "red" }',
    '(@hovered @screen_size(sm)) { color = "red" }',
    '(@showing(a)) { color = "red" }',
    '(@media print) { (@hovered) { color = "red" } }',
    '(@media (min-width: 600px), print) { (@hovered) { color = "red" } }',
    '(#variant=x) { color = "red" }',
    '(@hovered @before, @pressed @before) { color = "red" }',
    '(:where(&)) { position = "relative" }',
    "(> image) {}",
    'a { (@hovered) { color = "red" } }',
  ])("for `%s`", async (rule) => {
    expect(await printed("style.mine", lines('height = "10px"', rule))).toBe(`style.mine {\n  height = "10px"\n  ${rule}\n}`);
  });

  it("over several lines when the rule is long", async () => {
    const rule = lines(
      "(>> message) {",
      '  background_color = "rgba(255, 255, 255, 0.5)"',
      '  border_radius = "12px"',
      '  margin_bottom = "24px"',
      '  (@initial) { opacity = "0" }',
      "  (#variant=send) {",
      '    background_color = "rgba(255, 255, 255, 0.5)"',
      '    border_radius = "12px"',
      '    margin_bottom = "24px"',
      "  }",
      "}",
    );
    expect(await printed("style.mine", rule)).toBe(`style.mine {\n  ${rule}\n}`);
  });

  it.each([
    ["style.mine", '["a"] = { color = "red" }', 'a = { color = "red" }'],
    ["style.mine", 'stops = { 1, { ["> x"] = { color = "red" } } }', 'stops = { "1", { ["> x"] = { color = "red" } } }'],
    ["style.mine", '["> x"] = "red"', '["> x"] = "red"'],
    ["ware.mine", 'declare ["> x"] = { price = 1 }', '["> x"] = { price = 1 }'],
    ["ware.mine", 'declare ["@name"] = { ["#kind=a"] = { price = 1 } }', '["@name"] = { ["#kind=a"] = { price = 1 } }'],
  ])("and keeps the table form in `%s` for `%s`", async (target, body, line) => {
    expect(await printed(target, body)).toContain(`\n  ${line}\n`);
  });

  it.each([
    ["a selector a condition's key cannot hold", '["a\\\\ b @media print"] = { color = "red" }'],
    ["a comma list with a condition on one selector", '["@hovered, @screen_size(sm)"] = { color = "red" }'],
    ["a name with a hyphen", '["&.big-one"] = { color = "red" }'],
    ["a state the player does not know", '["@glowing"] = { color = "red" }'],
    ["a key a header reads short", '["a) = b"] = { color = "red" }'],
    ["a key with a space at its end", '["> x "] = { color = "red" }'],
    ["a key with a line break", '["> x\\ny"] = { color = "red" }'],
  ])("and keeps the bracket form for %s", async (_, line) => {
    expect(await printed("style.mine", line)).toContain(`\n  ${line}\n`);
  });

  it("and keeps the bracket form of a state that its place refuses", async () => {
    const rule = '(> x) { ["@showing(a)"] = { color = "red" } }';
    expect(await printed("style.mine", rule)).toContain(`\n  ${rule}\n`);
  });

  it("in the built-in button", async () => {
    const box = await boxIn(compile(""), "style.button");
    expect(box).toContain('\n  (:where(&)) { position = "relative" }');
    expect(box).toContain("\n  (@type_submit, @type_reset, @type_button) {");
  });

  it("in every built-in style", async () => {
    const program = compile("");
    const names = Object.keys(program.context!["style"]!).filter((name) => /^\w+$/.test(name));
    const rules: string[] = [];
    for (const name of names) {
      const box = (await boxIn(program, `style.${name}`)) ?? "";
      expect(box, name).not.toMatch(/\["[^"]*"\] = \{/);
      rules.push(...(box.match(/^ +\(.*\) \{/gm) ?? []));
    }
    expect(rules.length).toBeGreaterThan(100);
  });
});
