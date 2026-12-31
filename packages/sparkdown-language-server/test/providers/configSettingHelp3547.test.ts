import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { type CompletionItem, type MarkupContent } from "vscode-languageserver";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const config = {
  definitions: {
    descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
    optionals: DEFAULT_OPTIONAL_DEFINITIONS,
    schemas: DEFAULT_SCHEMA_DEFINITIONS,
  },
};

const SETTINGS: Record<string, Record<string, string>> = {
  ui: {
    styles_element_name: '"styles"',
    layouts_element_name: '"layouts"',
    layouts_initial: "{}",
    breakpoints: "{ xs = 600, sm = 960, md = 1152, lg = 1536, xl = 1920 }",
    scale_with_screen_size: "true",
    reference_resolution: "{ width = 1920, height = 1080 }",
    screen_match_mode: '"match"',
    match: "1",
    color_scheme: '"system"',
    ending_transition: '"fade"',
  },
  interpreter: {
    directives: '{ title = "^", heading = "$", transitional = "%", action = "" }',
    fallbacks: '{ layer = "portrait", channel = "sound", text = "parenthetical", text_cue = "speakerparen" }',
  },
  typecheck: { mode: '"nonstrict"' },
  movie: { stop_music: "true" },
  assets: {
    predict_distance: "32",
    predict_cache_size: "300",
    load_cache_size: "0",
    trim_layers: "true",
    load_distance: "0",
    beat_timeout: "8",
    load_timeout: "30",
    loading_min: "0.5",
    loading_transition: '"fade"',
  },
};

let program: SparkProgram;

const at = (source: string) => complete(source, { program, config });

const settingsIn = (items: CompletionItem[]) =>
  items.filter((item) => item.label !== "declare" && item.label !== "...").map((item) => item.label);

const textOf = (item: CompletionItem | undefined) => (item?.documentation as MarkupContent | undefined)?.value ?? "";

const hoverAt = async (marked: string) => {
  const offset = marked.indexOf("@1");
  const text = marked.replace("@1", "");
  const uri = "file:///settings.sd";
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    program,
    config,
    document.positionAt(offset),
  );
  return hover && { value: (hover.contents as MarkupContent).value, marked: document.getText(hover.range) };
};

describe("the settings of a built-in config define (#3547)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject("override config.assets {\n  beat_timeout = 3\n}\n");
  }, 300000);

  it("covers every setting the built-ins compile to", () => {
    const compiled = program.context?.["config"] ?? {};
    const names = (value: object) => Object.keys(value).filter((key) => !key.startsWith("$")).sort();
    expect(names(compiled)).toEqual(Object.keys(SETTINGS).sort());
    for (const [name, settings] of Object.entries(SETTINGS)) {
      expect(names(compiled[name]), name).toEqual(Object.keys(settings).sort());
    }
  });

  for (const [name, settings] of Object.entries(SETTINGS)) {
    it(`offers every setting of config.${name} on an empty line, with its default and description`, () => {
      const { items } = at(`override config.${name} {\n  @1\n}\n`);
      expect(settingsIn(items).sort()).toEqual(Object.keys(settings).sort());
      for (const [key, value] of Object.entries(settings)) {
        const item = items.find(({ label }) => label === key);
        expect(item?.insertText, key).toBe(`${key} = ${value}`);
        expect(item?.labelDetails?.description, key).toBe(value);
        expect(textOf(item), key).toContain(`Default \`${value}\`.`);
        expect(textOf(item).split("\n\n").length, key).toBe(3);
      }
    });

    it(`explains every setting of config.${name} on hover`, async () => {
      for (const [key, value] of Object.entries(settings)) {
        const hover = await hoverAt(`override config.${name} {\n  ${key.slice(0, 2)}@1${key.slice(2)} = ${value}\n}\n`);
        expect(hover?.marked, key).toBe(key);
        expect(hover?.value, key).toContain(`Default \`${value}\`.`);
        expect(hover?.value.split("\n\n").length, key).toBe(3);
      }
    });
  }

  it("offers a setting while its name is typed", () => {
    const item = at("override config.assets {\n  beat@1\n}\n").items.find(({ label }) => label === "beat_timeout");
    expect(item?.insertText).toBe("beat_timeout = 8");
  });

  it("says what 0 means for the timeouts", async () => {
    expect((await hoverAt("override config.assets {\n  beat_@1timeout = 3\n}\n"))?.value).toContain("`0` means never time out");
    expect((await hoverAt("override config.assets {\n  load_@1timeout = 3\n}\n"))?.value).toContain("`0` means never give up");
  });

  it("does not offer a setting the define already sets", () => {
    const written = "  beat_timeout = 3\n  trim_layers = false\n";
    for (const source of [
      `override config.assets {\n${written}  @1\n}\n`,
      `override config.assets {\n  @1\n${written}}\n`,
      `override config.assets {\n${written}  be@1\n}\n`,
      `override config.assets {\n  be@1\n${written}}\n`,
    ]) {
      const { labels } = at(source);
      expect(labels, source).not.toContain("beat_timeout");
      expect(labels, source).not.toContain("trim_layers");
      expect(labels, source).toContain("load_timeout");
    }
  });

  it("offers the setting whose name is being edited, and keeps its value", () => {
    const item = at("override config.assets {\n  beat_time@1 = 3\n}\n").items.find(({ label }) => label === "beat_timeout");
    expect(item?.insertText).toBe("beat_timeout");
  });

  it("offers and explains what a setting holds, in a block and in a table", async () => {
    for (const [opening, closing] of [
      ["fallbacks {\n    ", "\n  }"],
      ["fallbacks = { ", " }"],
      ["fallbacks = {\n    ", "\n  }"],
    ]) {
      const inside = (body: string) => `override config.interpreter {\n  ${opening}${body}${closing}\n}\n`;
      const { items } = at(inside('layer = "face", @1'));
      expect(settingsIn(items).sort(), opening).toEqual(["channel", "text", "text_cue"]);
      expect(items.find(({ label }) => label === "channel")?.insertText, opening).toBe('channel = "sound"');
      const hover = await hoverAt(inside('la@1yer = "face"'));
      expect(hover?.marked, opening).toBe("layer");
      expect(hover?.value, opening).toContain('Default `"portrait"`.');
    }
  });

  it.each(["override", "replace"])("offers and explains the settings in the body of `%s config.ui`", async (word) => {
    const inside = (...body: string[]) => `${word} config.ui {\n${body.map((line) => `  ${line}\n`).join("")}}\n`;
    const itemIn = (source: string, key: string) => at(source).items.find(({ label }) => label === key);
    for (const source of [inside("match = 0", "@1"), inside("@1", "match = 0"), inside("match = 0", "ma@1")]) {
      const { items } = at(source);
      expect(settingsIn(items).sort(), source).toEqual(Object.keys(SETTINGS["ui"]!).filter((key) => key !== "match").sort());
      const item = items.find(({ label }) => label === "color_scheme");
      expect(item?.insertText, source).toBe('color_scheme = "system"');
      expect(textOf(item).split("\n\n").length, source).toBe(3);
    }
    expect(itemIn(inside("color_sch@1 = 1"), "color_scheme")?.insertText).toBe("color_scheme");
    const sizes = at(inside("breakpoints {", "  xs = 1", "  @1", "}")).items;
    expect(settingsIn(sizes).sort()).toEqual(["lg", "md", "sm", "xl"]);
    expect(sizes.find(({ label }) => label === "sm")?.insertText).toBe("sm = 960");
    const hover = await hoverAt(inside('color_@1scheme = "dark"'));
    expect(hover).toEqual(await hoverAt('override config.ui {\n  color_@1scheme = "dark"\n}\n'));
    expect(hover?.value).toContain('Default `"system"`.');
  });

  it("offers no setting where a value or a new property's name is written", () => {
    for (const source of [
      "override config.assets {\n  beat_timeout = @1\n}\n",
      "override config.assets {\n  loading_transition = \"@1\"\n}\n",
      "override config.assets {\n  declare be@1\n}\n",
      "override config.assets {\n  -- be@1\n}\n",
    ]) {
      expect(at(source).labels, source).not.toContain("load_timeout");
    }
  });

  it("leaves a config define of the project's own, and other keys, alone", async () => {
    expect(at("define config.mine {\n  @1\n}\n").labels).not.toContain("beat_timeout");
    expect(await hoverAt("define config.mine {\n  beat_@1timeout = 3\n}\n")).toBeNull();
    expect(await hoverAt("override config.assets {\n  unkn@1own = 3\n}\n")).toBeNull();
    expect(await hoverAt("override config.assets {\n  beat_timeout = @13\n}\n")).toBeNull();
  });
});
