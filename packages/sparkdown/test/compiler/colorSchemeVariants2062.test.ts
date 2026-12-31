import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const compile = (prefix = "") => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${prefix}scene A\n  Hi.\nend\n`, version: 1, languageId: "sparkdown" },
    ],
  });
  const program: any = compiler.compile({ textDocument: { uri: URI } }).program;
  return { styles: program.styles ?? {}, config: program.context?.config ?? {} };
};

const prop = (block: any, name: string) => block?.[name] ?? block?.[name.replace(/-/g, "_")];

const DARK = "@theme(dark)";

const ROLES = {
  textstream: { "background-color": ["neutral99", "neutral10"], "text-color": ["slate20", "slate90"], "color-scheme": ["light", "dark"] },
  accent: { "text-color": ["orange30", "orange80"] },
  muted: { "text-color": ["slate60", "slate70"] },
  alert: { "text-color": ["red40", "red80"] },
} as const;

const roleOf = (styles: any, role: string) => (role === "textstream" ? styles.textstream : styles.textstream[`>> ${role}`]);

describe("the game's colour scheme setting (#2062)", () => {
  test("ui.color_scheme defaults to system", () => {
    expect(compile().config.ui?.color_scheme).toBe("system");
  });

  test("a game can pin it", () => {
    expect(compile(`define config.ui {\n  color_scheme = "dark"\n}\n\n`).config.ui?.color_scheme).toBe("dark");
  });
});

describe("the text page's colours have dark values (#2062)", () => {
  const { styles } = compile();

  for (const [role, properties] of Object.entries(ROLES)) {
    for (const [property, [light, dark]] of Object.entries(properties)) {
      test(`${role} keeps ${light} as its ${property} and gives ${dark} under @theme(dark)`, () => {
        expect(prop(roleOf(styles, role), property)).toBe(light);
        expect(prop(roleOf(styles, role)[DARK], property)).toBe(dark);
      });
    }
  }

  test("no other built-in style has a scheme variant", () => {
    const withVariant = Object.entries(styles)
      .filter(([, style]) => JSON.stringify(style).includes("@theme("))
      .map(([name]) => name)
      .sort();
    expect(withVariant).toEqual(["textstream"]);
    const parts = Object.entries(styles.textstream)
      .filter(([key, part]) => key.startsWith(">>") && JSON.stringify(part).includes("@theme("))
      .map(([key]) => key)
      .sort();
    expect(parts).toEqual([">> accent", ">> alert", ">> muted"]);
  });
});

describe("a game that sets the page's own colours keeps them in both schemes (#2062)", () => {
  test.each(["color", "text_color"])("the text colour written with %s drops the built-in dark text colour and keeps the dark ground", (spelling) => {
    const { styles } = compile(`override style.textstream {\n  ${spelling} = "red50"\n}\n\n`);
    expect(prop(styles.textstream, spelling)).toBe("red50");
    expect(prop(styles.textstream[DARK], "text-color")).toBeUndefined();
    expect(prop(styles.textstream[DARK], "color")).toBeUndefined();
    expect(prop(styles.textstream[DARK], "background-color")).toBe("neutral10");
  });

  test("the ground written with the background shorthand drops the built-in dark ground", () => {
    const { styles } = compile("override style.textstream {\n  background = \"red50\"\n}\n\n");
    expect(prop(styles.textstream[DARK], "background-color")).toBeUndefined();
    expect(prop(styles.textstream[DARK], "text-color")).toBe("slate90");
  });

  test("a colour of the page left alone still follows the scheme beside one the game sets", () => {
    const { styles } = compile("override style.textstream {\n  (>> accent) {\n    text_color = \"red50\"\n  }\n}\n\n");
    expect(prop(styles.textstream[">> accent"], "text-color")).toBe("red50");
    expect(prop(styles.textstream[">> accent"][DARK], "text-color")).toBeUndefined();
    expect(prop(styles.textstream[">> alert"][DARK], "text-color")).toBe("red80");
    expect(prop(styles.textstream[DARK], "background-color")).toBe("neutral10");
  });

  test("a game's own dark value replaces the built-in one", () => {
    const { styles } = compile("override style.textstream {\n  text_color = \"red50\"\n  (@theme(dark)) {\n    text_color = \"red90\"\n  }\n}\n\n");
    expect(prop(styles.textstream, "text-color")).toBe("red50");
    expect(prop(styles.textstream[DARK], "text-color")).toBe("red90");
  });

  test("a game's own style opts into the dark scheme with @theme(dark)", () => {
    const { styles } = compile("override style.chat {\n  (>> note) {\n    text_color = \"slate20\"\n    (@theme(dark)) {\n      text_color = \"slate90\"\n    }\n  }\n}\n\n");
    expect(prop(styles.note[DARK], "text-color")).toBe("slate90");
  });
});
