import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { runToStop, vmOf } from "@impower/sparkdown/test/vm/storyVmHarness";
import { describe, expect, test, vi } from "vitest";
import type { CompletionItem, MarkupContent } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { getHover } from "../../src/utils/providers/getHover";
import { SCRIPT, typedDocument } from "./typedCompletionHarness";

vi.setConfig({ testTimeout: 120_000 });

const MAIN = "file:///proj/main.sd";
const OTHER = "file:///proj/other.sd";
const LUAU = "file:///proj/main.sdm";
const definitions = {
  optionals: DEFAULT_OPTIONAL_DEFINITIONS,
  schemas: DEFAULT_SCHEMA_DEFINITIONS,
};

const ITEM = `define item {
  sharp = 1
  title = "Axe"
  timing {
    duration = 1
    delay = 2
  }
  layers = {
    { size = 1, tint = "red" }
  }
  tags = { "old", "worn" }
}
define item.sword {
  declare edge = 3
}
`;
const NAMES = ["sharp", "title", "timing", "layers", "tags"];
const UNWRITTEN = NAMES.filter((name) => name !== "sharp");
const TIMING = ["duration", "delay"];
const LAYER = ["size", "tint"];

const openAt = (marked: string, others: Record<string, string> = {}, uri = MAIN) => {
  const offset = marked.indexOf("¦");
  if (offset < 0) throw new Error("no cursor in the source");
  const text = marked.replace("¦", "");
  const files = Object.entries({ [uri]: text, ...others }).map(([file, text]) => {
    const [, name, ext] = /([^/]+)\.(\w+)$/.exec(file)!;
    return { uri: file, type: "script", name, ext, text, version: 1, languageId: ext === "sdm" ? "sparkdown-luau" : "sparkdown" };
  });
  const compiler = new SparkdownCompiler();
  compiler.configure({ definitions, files } as never);
  const { program } = compiler.compile({ textDocument: { uri: MAIN in others ? MAIN : uri } } as never);
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  for (const { uri, text, languageId } of files) documents.set({ textDocument: { uri, text, version: 1, languageId } });
  const document = documents.get(uri)!;
  const tree = documents.tree(uri)!;
  const scripts = new Map(
    files.map(({ uri }) => [
      uri,
      {
        annotations: documents.annotations(uri),
        tree: documents.tree(uri)!,
        read: (from: number, to: number) => documents.get(uri)!.read(from, to),
      },
    ]),
  );
  const position = document.positionAt(offset);
  return {
    items: () => getCompletions(document, tree, scripts, program, compiler.config as never, position, undefined) ?? [],
    hover: async () => {
      const hover = await getHover(document, tree, documents.annotations(uri), program, compiler.config as never, position, undefined, () => scripts);
      const { value } = (hover?.contents ?? {}) as MarkupContent;
      return hover?.range ? { value, text: document.getText(hover.range) } : undefined;
    },
  };
};

const namesOf = (items: readonly CompletionItem[]) => items.map(({ label }) => label).filter((label) => label !== "declare");
const offered = (...at: Parameters<typeof openAt>) => namesOf(openAt(...at).items());
const inserted = (label: string, marked: string) => openAt(marked).items().find((item) => item.label === label)?.insertText;
const inFunction = (code: string) => `function main()\n  ${code}\nend\n`;
const inScene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;
const PROPERTY_NAMES = [...NAMES, ...TIMING, ...LAYER, "edge"];
const none = (names: string[]) => names.filter((name) => PROPERTY_NAMES.includes(name));

describe("property names inside new KIND { … } (I-4490)", () => {
  test.each<[string, string, string[]]>([
    ["an empty table", "local a = new item { ¦ }", NAMES],
    ["an empty table without blanks", "local a = new item {¦}", NAMES],
    ["a word", "local a = new item { sh¦ }", NAMES],
    ["the middle of a name that has a value", "local a = new item { sh¦arp = 2 }", NAMES],
    ["after a comma", "local a = new item { sharp = 2, ¦ }", UNWRITTEN],
    ["after a semicolon", "local a = new item { sharp = 2; ¦ }", UNWRITTEN],
    ["before another entry", "local a = new item { ¦, sharp = 2 }", UNWRITTEN],
    ["on a line of its own", "local a = new item {\n    sharp = 2,\n    ¦\n  }", UNWRITTEN],
    ["before another entry, without a comma", "local a = new item { ¦ sharp = 2 }", UNWRITTEN],
    ["before an entry with a key in brackets, without a comma", 'local a = new item { ¦ ["sharp"] = 2 }', UNWRITTEN],
    ["above another entry, further in", "local a = new item {\n      ¦\n    sharp = 2,\n  }", UNWRITTEN],
    ["above another entry, with a comment between", "local a = new item {\n    ¦ -- the axe\n    sharp = 2,\n  }", UNWRITTEN],
    ["above another entry, with a long comment between", `local a = new item {\n    ¦ --[[${" the axe".repeat(200)} ]]\n    sharp = 2,\n  }`, UNWRITTEN],
    ["the middle of a name, before other entries", 'local a = new item { sh¦arp = 2, title = "Axe", tags = {} }', ["sharp", "timing", "layers"]],
    ["the middle of a name, above another entry", 'local a = new item {\n    sh¦arp = 2,\n    title = "Axe",\n  }', ["sharp", "timing", "layers", "tags"]],
    ["the middle of a name in a nested block", "local a = new item { timing = { du¦ration = 1, delay = 2 } }", ["duration"]],
    ["after a comment", "local a = new item { -- the axe\n    ¦\n  }", NAMES],
    ["parentheses", "local a = new item({ ¦ })", NAMES],
    ["parentheses, after a comma", "local a = new item({ sharp = 2, ti¦ })", UNWRITTEN],
    ["a line break before the braces", "local a = new item\n  { ¦ }", NAMES],
    ["a nested block", "local a = new item { timing = { ¦ } }", TIMING],
    ["a nested block, after a comma", "local a = new item { timing = { delay = 1, du¦ } }", ["duration"]],
    ["a nested block under a key in brackets", 'local a = new item { ["timing"] = { ¦ } }', TIMING],
    ["a nested block in parentheses", "local a = new item({ timing = ({ ¦ }) })", TIMING],
    ["a list item", "local a = new item { layers = { { ¦ } } }", LAYER],
    ["a later list item", "local a = new item { layers = { { size = 1 }, { size = 2, ¦ } } }", ["tint"]],
    ["a list item given by its number", "local a = new item { layers = { [1] = { ¦ } } }", LAYER],
    ["a definition", "local a = new item.sword { ¦ }", [...NAMES, "edge"]],
    ["a definition's nested block", "local a = new item.sword { timing = { ¦ } }", TIMING],
    ["a kind in a local", "local kind = item\n  local a = new kind { ¦ }", NAMES],
    ["a definition in a local", "local kind = item.sword\n  local a = new kind { ¦ }", [...NAMES, "edge"]],
    ["a definition of a kind in a local", "local kind = item\n  local a = new kind.sword { ¦ }", [...NAMES, "edge"]],
    ["an argument of a call", "main(new item { ¦ })", NAMES],
    ["what is made in a value of another", "local a = new item { title = new item { timing = { ¦ } } }", TIMING],
    ["braces that are not closed", "local a = new item { ¦", NAMES],
    ["braces that are not closed, with a word", "local a = new item { sharp = 2, ti¦", UNWRITTEN],
    ["braces that are not closed, with code below", "local a = new item {\n    ¦\n\n  print(1)", NAMES],
    ["braces that are not closed, with a kind in a local", "local kind = item\n  local a = new kind { ¦", NAMES],
    ["parentheses that are not closed", "local a = new item({ ¦", NAMES],
    ["a nested block that is not closed", "local a = new item { timing = { ¦", TIMING],
    ["a string that interpolates", "local a = `{(new item { ¦ }).sharp}`", NAMES],
  ])("%s", (_name, code, names) => {
    expect(offered(ITEM + inFunction(code)).sort()).toEqual([...names].sort());
  });

  test.each<[string, string]>([
    ["a marked statement", inScene("& local a = new item { ¦ }", "Hello.")],
    ["a marked statement that is not closed", inScene("& local a = new item { ¦", "Hello.")],
    ["a story line", inScene("Sharp {(new item { ¦ }).sharp}.")],
    ["a choice", inScene("* Take {(new item { ¦ }).title}", "  Taken.")],
    ["a local of the scene as the kind", inScene("& local kind = item", "Sharp {(new kind { ¦ }).sharp}.")],
    ["a store", "store a = new item { ¦ }\n"],
    ["a function in a definition", "define tool {\n  length = 1\n  function made()\n    return new item { ¦ }\n  end\n}\n"],
    ["a value of a definition", "define tool {\n  held = new item { ¦ }\n}\n"],
    ["a value of a definition, with a word", "define tool {\n  held = new item { sh¦ }\n}\n"],
    ["a value of a definition, below its name", "define tool {\n  held = new item\n  { ¦ }\n}\n"],
    ["a value of a definition, beside a function with a local of the kind's name", "function other()\n  local item = 1\nend\ndefine tool {\n  held = new item { ¦ }\n}\n"],
  ])("in %s", (_name, code) => {
    expect(offered(ITEM + code).sort()).toEqual([...NAMES].sort());
  });

  const EDITED = 'new item { sh¦arp = 2, title = "Axe" }';
  const WITHOUT_TITLE = NAMES.filter((name) => name !== "title");
  test.each<[string, string, string[]]>([
    ["an apostrophe", inScene(`It's {(${EDITED}).sharp}.`), WITHOUT_TITLE],
    ["an apostrophe, before another entry", "scene start\n  It's {(new item { ¦ sharp = 2 }).sharp}.", UNWRITTEN],
    ["two hyphens", inScene(`Wait -- {(${EDITED}).sharp}!`), WITHOUT_TITLE],
    ["an open quote", inScene(`She said "Hi {(${EDITED}).sharp}"`), WITHOUT_TITLE],
    ["two open brackets in an earlier scene", `scene intro\n  [Note: [[draft]\nend\n${inFunction(`local a = ${EDITED}`)}`, WITHOUT_TITLE],
    ["two open brackets in an earlier scene, before another entry", `scene intro\n  [Note: [[draft]\nend\n${inFunction("local a = new item { ¦ sharp = 2 }")}`, UNWRITTEN],
  ])("the names written after the cursor, when the story has %s", (_name, code, names) => {
    expect(offered(ITEM + code).sort()).toEqual([...names].sort());
  });

  test("in a `.sdm` file", () => {
    expect(offered("local a = new item { ¦ }\n", { [MAIN]: `run "main"\n\n${ITEM}` }, LUAU).sort()).toEqual([...NAMES].sort());
  });

  test("in a value of a definition of a `.sdm` file, for a kind in a local of the file", () => {
    const code = "local kind = item\ndefine tool {\n  held = new kind { ¦ }\n}\n";
    expect(offered(code, { [MAIN]: `run "main"\n\n${ITEM}` }, LUAU).sort()).toEqual([...NAMES].sort());
  });

  test("a kind of another file", () => {
    expect(offered(inFunction("local a = new item { ¦ }"), { [OTHER]: ITEM }).sort()).toEqual([...NAMES].sort());
  });

  test.each<[string, string]>([
    ["the value of a property", "local a = new item { sharp = ¦ }"],
    ["a word in a value", "local a = new item { sharp = sh¦ }"],
    ["after a value without a comma", "local a = new item { sharp = 2 ¦ }"],
    ["a line below a value without a comma", "local a = new item {\n    sharp = 2\n    ¦\n  }"],
    ["a list of plain values", "local a = new item { tags = { ¦ } }"],
    ["a list between its items", "local a = new item { layers = { ¦ } }"],
    ["a key in brackets", "local a = new item { [¦] = 1 }"],
    ["a quoted key", 'local a = new item { ["sh¦"] = 1 }'],
    ["a string", 'local a = new item { title = "sh¦" }'],
    ["a comment", "local a = new item { -- sh¦\n }"],
    ["a block comment", "local a = new item { --[[ sh¦ ]] }"],
    ["a table given to a call in the braces", "local a = new item { sharp = main({ ¦ }) }"],
    ["a function in the braces", "local a = new item { sharp = function() ¦ end }"],
    ["a member of a name", "local a = new item { main.¦ }"],
    ["a number", "local a = new item { 5¦ }"],
    ["a second argument", "local a = new item({}, { ¦ })"],
    ["parentheses without a table", "local a = new item(¦)"],
    ["after the closing brace", "local a = new item { sharp = 2 }¦"],
    ["a table that is not given to new", "local a = { ¦ }"],
    ["a table of a call", "local a = item({ ¦ })"],
    ["a table below a new without one", "local a = new item()\n  local b = { ¦ }"],
    ["a local that is assigned again", "local kind = item\n  kind = main\n  local a = new kind { ¦ }"],
    ["a parameter", "local function made(kind)\n    return new kind { ¦ }\n  end"],
    ["a local that has the kind's name", "local item = main\n  local a = new item { ¦ }"],
    ["a parameter that has the kind's name", "local function made(item)\n    return new item { ¦"],
    ["a kind that nothing defines", "local a = new sheath { ¦ }"],
    ["a definition that nothing defines", "local a = new item.club { ¦ }"],
  ])("not in %s", (_name, code) => {
    expect(none(offered(ITEM + inFunction(code)))).toEqual([]);
  });

  test("not in a value of a definition for a kind in a local of a function", async () => {
    const other = (kind: string) => `function other()\n  local held = ${kind}\nend\n`;
    expect(none(offered(`${ITEM}${other("item")}define tool {\n  held = new held { ¦ }\n}\n`))).toEqual([]);
    expect(await openAt(`${other("synth")}define tool {\n  held = new held { vol¦ume = 1 }\n}\n`).hover()).toBeUndefined();
  });

  test.each<[string, string]>([
    ["assigns the kind's name", "function setup()\n  item = 3\nend\n"],
    ["has a store of the kind's name", "store item = 3\n"],
    ["has a function of the kind's name", "function item()\nend\n"],
  ])("not where another file %s", (_name, other) => {
    expect(none(offered(ITEM + inFunction("local a = new item { ¦ }"), { [OTHER]: other }))).toEqual([]);
  });

  test("a property of the kind's name in another file changes nothing", () => {
    const other = "function setup()\n  local a = { item = 3 }\nend\n";
    expect(offered(ITEM + inFunction("local a = new item { ¦ }"), { [OTHER]: other }).sort()).toEqual([...NAMES].sort());
  });

  test.each<[string, string]>([
    ["a kind of the script", "local a = new item { timing = { duration = 1, delay = 2, ¦ } }"],
    ["a block of a synth", "local a = new synth { delay = { on = true, length = 0.1, strength = 0.5, feedback = 0.5, ¦ } }"],
    ["a list item of a synth", "local a = new synth { envelope = { points = { { time = 0.1, level = 0.5, ¦ } } } }"],
    ["a list of a synth", "local a = new synth { envelope = { points = { ¦ } } }"],
  ])("nothing where every name is written: %s", async (_name, code) => {
    expect(openAt(ITEM + inFunction(code)).items()).toEqual([]);
    expect((await (await typedDocument(ITEM + inFunction(code.replace("¦", "@1")), SCRIPT)).at("1")).labels).toEqual([]);
  });

  test("a name is written with what a table needs after it", () => {
    const at = (given: string) => ITEM + inFunction(`local a = new item { ${given} }`);
    expect(inserted("sharp", at("¦"))).toBe("sharp = ");
    expect(inserted("sharp", at("¦, title = 'a'"))).toBe("sharp = ");
    expect(inserted("sharp", at("¦ -- how sharp"))).toBe("sharp = ");
    expect(inserted("sharp", at("sh¦arp = 2"))).toBe("sharp");
    expect(inserted("timing", at("¦"))).toBe("timing = { $0 }");
  });
});

describe("with the type checker's answer (I-4490)", () => {
  test.each<[string, string, string[]]>([
    ["an empty table", "local a = new item { @1 }", NAMES],
    ["a word", "local a = new item { sh@1 }", NAMES],
    ["a nested block", "local a = new item { timing = { @1 } }", TIMING],
    ["parentheses", "local a = new item({ sharp = 2, @1 })", UNWRITTEN],
  ])("%s has only the names of the kind", async (_name, code, names) => {
    const { labels } = await (await typedDocument(ITEM + inFunction(code), SCRIPT)).at("1");
    expect(labels.filter((label) => label !== "declare").sort()).toEqual([...names].sort());
  });
});

describe("a kind with an init (I-4490)", () => {
  const INIT = "  function init(self, t)\n    self.sharp = t.sharp\n  end\n";
  const WITH_INIT = `define item {\n  sharp = 1\n${INIT}}\n`;
  const PLAIN = "define item {\n  sharp = 1\n}\n";
  const MADE = inFunction("local a = new item { ¦ }");

  test.each<[string, string, Record<string, string>?]>([
    ["in the kind", WITH_INIT + MADE],
    ["in the kind, for a definition", `${WITH_INIT}define item.sword {\n  sharp = 2\n}\n${inFunction("local a = new item.sword { ¦ }")}`],
    ["in the definition", `${PLAIN}define item.sword {\n${INIT}}\n${inFunction("local a = new item.sword { ¦ }")}`],
    ["in the definition it is built on", `${PLAIN}define item.sword {\n${INIT}}\ndefine item.saber as sword {\n  sharp = 3\n}\n${inFunction("local a = new item.saber { ¦ }")}`],
    ["in an override", `${PLAIN}override item {\n${INIT}}\n${MADE}`],
    ["in the kind of another file", MADE, { [OTHER]: WITH_INIT }],
    ["given by a statement", `${PLAIN}function setup()\n  item.init = function(self, t) end\nend\n${MADE}`],
    ["given by a statement of another file", PLAIN + MADE, { [OTHER]: "function setup()\n  item.init = function(self, t) end\nend\n" }],
    ["given by a function of another file", PLAIN + MADE, { [OTHER]: "function item.init(self, t)\nend\n" }],
  ])("%s", (_name, code, others) => {
    expect(none(offered(code, others))).toEqual([]);
  });

  test("the kind keeps its names when only one definition has the init", () => {
    expect(offered(`${PLAIN}define item.sword {\n${INIT}}\n${MADE}`)).toEqual(["sharp"]);
  });
});

const KINDS = [
  "animation", "camera", "character", "config", "ease", "filteredimage", "font", "framing", "gradient", "graphic",
  "image", "layeredaudio", "layeredimage", "morph", "shadow", "synth", "texteffect", "theme", "transition", "typewriter", "video",
];
const defined = (kind: string, body: string) => `${ITEM}define ${kind}.mine {\n  ${body}\n}\n`;
const made = (kind: string, given: string) => ITEM + inFunction(`local a = new ${kind} { ${given} }`);

describe("a built-in kind has the names of a definition (I-4490)", () => {
  test.each(KINDS)("%s", (kind) => {
    const names = offered(defined(kind, "¦"));
    const inNew = offered(made(kind, "¦"));
    expect(names.length > 0 ? inNew.sort() : inNew.filter((name) => names.includes(name))).toEqual(names.sort());
  });

  test.each([
    ["synth", "envelope = { ¦ }"],
    ["synth", "volume = 1, envelope = { attack = 1, ¦ }"],
    ["synth", "harmonics = { ¦ }"],
    ["synth", "envelope = { points = { { ¦ } } }"],
    ["shadow", "layers = { { ¦ } }"],
    ["gradient", "stops = { { ¦ } }"],
    ["animation", "timing = { ¦ }"],
    ["animation", "keyframes = { ¦ }"],
    ["morph", "timing = { ¦ }"],
    ["morph", "keyframes = { ¦ }"],
    ["morph", "replay = { ¦ }"],
    ["texteffect", "timing = { ¦ }"],
    ["texteffect", "keyframes = { ¦ }"],
  ])("inside a block of %s: %s", (kind, given) => {
    const names = offered(defined(kind, given.replace("volume = 1, ", "")));
    expect(names).not.toEqual([]);
    expect(offered(made(kind, given)).sort()).toEqual(names.sort());
  });

  test("the settings of a built-in config", () => {
    const names = offered("override config.assets {\n  ¦\n}\n");
    expect(names).not.toEqual([]);
    expect(offered(inFunction("local a = new config.assets { ¦ }")).sort()).toEqual(names.sort());
  });

  test("a custom property of a style", () => {
    expect(offered(made("style", "__theme_c¦"))).toContain("__theme_color_black");
  });
});

describe("hover text on a property name inside new KIND { … } (I-4490)", () => {
  test.each([
    ["synth", "vol¦ume = 1"],
    ["synth", "envelope = { att¦ack = 1 }"],
    ["morph", "tim¦ing = { duration = 1 }"],
    ["morph", "timing = { dur¦ation = 1 }"],
    ["morph", "replay = { cha¦nce = 1 }"],
    ["style", 'ima¦ge = "box"'],
    ["style", '__fo¦o = "1px"'],
  ])("%s shows what a definition shows: %s", async (kind, given) => {
    const shown = await openAt(defined(kind, given)).hover();
    expect(shown?.value).toBeTruthy();
    const inNew = await openAt(made(kind, given)).hover();
    expect(inNew?.text).toBe(shown!.text);
    if (!given.startsWith("__")) expect(inNew!.value).toBe(shown!.value);
    expect(await openAt(ITEM + inFunction(`local a = new ${kind}({ ${given} })`)).hover()).toEqual(inNew);
    expect(await openAt(ITEM + inFunction(`local held = ${kind}\n  local a = new held { ${given} }`)).hover()).toEqual(inNew);
    expect(await openAt(ITEM + inScene(`& local a = new ${kind} { ${given} }`)).hover()).toEqual(inNew);
  });

  test("a setting of a built-in config", async () => {
    const shown = await openAt("override config.assets {\n  load_dis¦tance = 2\n}\n").hover();
    expect(shown?.value).toContain("setting");
    expect(await openAt(inFunction("local a = new config.assets { load_dis¦tance = 2 }")).hover()).toEqual(shown);
  });

  test("a list item", async () => {
    const given = "envelope = { points = { { ti¦me = 0.1 } } }";
    const shown = await openAt(defined("synth", given)).hover();
    expect(shown?.value).toBeTruthy();
    expect(await openAt(made("synth", given)).hover()).toEqual(shown);
  });

  test.each([
    ["the value", 'shape = "si¦ne"'],
    ["a table in a call", "volume = main({ vol¦ume = 1 })"],
    ["a name the kind does not have", "vol¦um = 1"],
  ])("nothing on %s", async (_name, given) => {
    expect(await openAt(made("synth", given)).hover()).toBeUndefined();
  });

  test("a kind of the script has no text in a definition, and none here", async () => {
    expect(await openAt(defined("item", "sha¦rp = 2")).hover()).toBeUndefined();
    expect(await openAt(made("item", "sha¦rp = 2")).hover()).toBeUndefined();
  });

  test("a value of a definition, beside a function with a local of the kind's name", async () => {
    const other = "function other()\n  local synth = 1\nend\n";
    expect((await openAt(`${other}define tool {\n  held = new synth { vol¦ume = 1 }\n}\n`).hover())?.text).toBe("volume");
  });

  test("nothing for a kind with an init", async () => {
    const init = "override synth {\n  function init(self, t)\n  end\n}\n";
    expect(await openAt(init + made("synth", "vol¦ume = 1")).hover()).toBeUndefined();
  });
});

describe("a story sets every name that is offered (I-4490)", () => {
  test.for<[string, (name: string) => string, (name: string) => string]>([
    ["at the first level", (given) => `{ ${given} }`, (name) => `a.${name}`],
    ["in a nested block", (given) => `{ timing = { ${given} } }`, (name) => `a.timing.${name}`],
    ["in a list item", (given) => `{ layers = { { ${given} } } }`, (name) => `a.layers[1].${name}`],
  ])("%s", ([_place, table, read]) => {
    const names = offered(ITEM + inFunction(`local a = new item.sword ${table("¦")}`));
    expect(names).not.toEqual([]);
    const given = names.map((name, index) => `${name} = ${index + 70}`).join(", ");
    const shown = names.map((name) => `{${read(name)}}`).join(" ");
    const { texts } = runToStop(vmOf(ITEM + inScene(`& local a = new item.sword ${table(given)}`, shown)).vm);
    expect(texts.map((text) => text.trim())).toEqual([names.map((_, index) => index + 70).join(" ")]);
  });
});
