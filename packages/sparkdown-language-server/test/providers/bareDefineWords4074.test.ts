// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept } from "./braceCompletionHarness";
import { type ProjectAsset, compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const URI = "file:///proj/main.sd";
const FACE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path id="face" d="M0,0 L10,10Z"/></svg>';

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///proj/mia_face.svg", type: "image", name: "mia_face", ext: "svg", data: FACE },
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const hoverOnFace = async (text: string) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const line = text.split("\n").findIndex((row) => row.includes("mia_face"));
  const character = text.split("\n")[line]!.indexOf("mia_face") + 2;
  const hover = await getHover(documents.get(URI), documents.tree(URI), documents.annotations(URI), compile(text), undefined, { line, character });
  return JSON.stringify(hover ?? null);
};

describe("a bare word in a define value beside a picture with that name (I-4074)", () => {
  test.each([
    ["a character's avatar (I-3351)", (value: string) => `define character.mia {\n  avatar = ${value}\n}\n`],
    ["a filteredimage's image", (value: string) => `define filteredimage.warm {\n  image = ${value}\n}\n`],
    ["a layeredimage's list", (value: string) => `define layeredimage.stack {\n  assets = { ${value} }\n}\n`],
    ["a style's image", (value: string) => `override style.card {\n  background_image = ${value}\n}\n`],
  ])("shows no picture on hover in %s, and the typed name shows it", async (_place, source) => {
    expect(await hoverOnFace(source("mia_face"))).not.toMatch(/svg|<img|!\[/);
    expect(await hoverOnFace(source("image.mia_face"))).toMatch(/svg/);
  });

  test.each([
    ["after `image = `", "image = |"],
    ["after `image =`", "image =|"],
    ["after a typed word", "image = mi|"],
    ["inside a written word", "image = mi|a_fac"],
  ])("completion %s in a filteredimage inserts the name with its kind", (_where, field) => {
    const source = `define filteredimage.warm {\n  ${field}\n}\n`;
    const program = compileProject(source.replace("|", ""), [{ name: "mia_face", ext: "svg", type: "image" }]);
    const picture = complete(source.replace("|", "@0"), { program, config }).items.find((item) => item.label === "mia_face");
    expect(picture).toBeDefined();
    expect(accept(source, picture!).text).toBe("define filteredimage.warm {\n  image = image.mia_face\n}\n");
  });

  test("completion of a look's image offers another look and not the look being written", () => {
    const text = "define filteredimage.cool {\n  image = image.mia_face\n}\ndefine filteredimage.warm {\n  image = |\n}\n";
    const program = compileProject(text.replace("|", ""), [{ name: "mia_face", ext: "svg", type: "image" }]);
    const { items, labels } = complete(text.replace("|", "@0"), { program, config });
    expect(labels).toContain("cool");
    expect(labels).not.toContain("warm");
    expect(accept(text, items.find((item) => item.label === "cool")!).text).toBe(text.replace("|", "filteredimage.cool"));
  });

  const AVA: ProjectAsset = { name: "ava", ext: "png", type: "image" };
  const LAYERED = "define layeredimage.ava {\n  assets = { base = image.ava }\n}\n";
  const LOOK = 'define filteredimage.ava {\n  image = image.ava\n  attributes = { "lids.on" }\n}\n';
  const FLAT = "define filteredimage.ava {\n  image = image.ava\n}\n";
  const WINK = "define filteredimage.wink {\n  image = |\n}\n";
  const OWN = "define filteredimage.ava {\n  image = |\n}\n";
  const FIELD = "define creature {\n  picture = image.ava\n}\ndefine creature.goblin {\n  picture = |\n}\n";

  test.each([
    ["a file alone", WINK, "image", [AVA]],
    ["a file with layer files beside it", WINK, "layeredimage", [AVA, { ...AVA, name: "ava lids.on" }]],
    ["a layered picture over a file", LAYERED + WINK, "layeredimage", [AVA]],
    ["a look over a file", LOOK + WINK, "filteredimage", [AVA]],
    ["a look over a layered picture", LAYERED + LOOK + WINK, "filteredimage", [AVA]],
    ["a look of the file beside a layered picture", LAYERED + FLAT + WINK, "filteredimage", [AVA]],
    ["the look being written, over a file", OWN, "image", [AVA]],
    ["the look being written, over a layered picture", LAYERED + OWN, "layeredimage", [AVA]],
    ["a layered picture, in a field that takes a picture", LAYERED + FIELD, "layeredimage", [AVA]],
  ])("completion of a name that is %s inserts the kind it shows", (_what, source, kind, assets) => {
    const program = compileProject(source.replace("|", ""), assets);
    const item = complete(source.replace("|", "@0"), { program, config }).items.find(({ label }) => label === "ava");
    expect(item).toMatchObject({ labelDetails: { description: kind }, data: { type: kind, name: "ava" } });
    const accepted = accept(source, item!).text;
    expect(accepted).toBe(source.replace("|", `${kind}.ava`));
    expect(Object.values(compileProject(accepted + "scene start\n  Hello.\nend\n", assets).diagnostics ?? {}).flat().map(({ message }) => message)).toEqual([]);
  });

  test.each([
    ["a direct value", "size = |"],
    ["a list", "list = { | }"],
    ["a nested block", "a {\n    b = |\n  }"],
    ["an expression", "size = 1 + |"],
  ])("completion in %s offers variables and kinds, and no definition's bare name", (_place, field) => {
    const kinds = "const mild = 1\ndefine creature {\n  size = 1\n}\ndefine creature.mia {\n  size = 2\n}\n";
    const at = (typed: string) => {
      const text = `${kinds}define creature.goblin {\n  ${field.replace("|", `${typed}|`)}\n}\n`;
      return complete(text.replace("|", "@0"), { program: compileProject(text.replace("|", "")), config }).labels;
    };
    expect(at("mi")).toContain("mild");
    expect(at("mi")).not.toContain("mia");
    expect(at("cr")).toContain("creature");
  });

  test("completion in a define's function still offers what it offered", () => {
    const text = "define creature.mia {\n  size = 2\n}\ndefine creature.goblin {\n  function grow()\n    local a = mi|\n  end\n}\n";
    expect(complete(text.replace("|", "@0"), { program: compileProject(text.replace("|", "")), config }).labels).toContain("mia");
  });

  test.each(["image = 1 + mi|", "image = f(mi|)", "attributes = { mi| }", 'image = "mi|"'])("completion in `%s` offers no picture", (field) => {
    const source = `define filteredimage.warm {\n  ${field}\n}\n`;
    const program = compileProject(source.replace("|", ""), [{ name: "mia_face", ext: "svg", type: "image" }]);
    expect(complete(source.replace("|", "@0"), { program, config }).labels).not.toContain("mia_face");
  });
});
