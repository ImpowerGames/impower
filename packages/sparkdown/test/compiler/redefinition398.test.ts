import { describe, expect, test } from "vitest";
import type { SparkdownCompilerConfig } from "../../src/compiler/types/configTypes";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { REDEFINITION_CODES } from "../../src/compiler/validators/statement/redefinitions";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { describeRoot, errorsOf, MAIN_URI, programCompiler, recordedScript, scriptFiles, warningsOf } from "../program/programHarness";
import { coded, reportText } from "../reportText";

type Texts = Record<string, string>;

const OTHER_URI = "inmemory:///scripts/other.sd";

const SCENE = "\nscene start\n  Hello.\n  fin\nend\n";

const compile = (given: string | Texts, config: SparkdownCompilerConfig = {}): SparkProgram => {
  const texts = typeof given === "string" ? { [MAIN_URI]: given } : given;
  return programCompiler(
    { ...texts, [MAIN_URI]: `${texts[MAIN_URI] ?? ""}${SCENE}` },
    { seedBuiltinsIntoStory: true, ...config },
  ).compile().program;
};

const report = (uri: string, diagnostic: SparkDiagnostic): string => {
  const { severity, range: { start, end } } = diagnostic;
  const level = severity === 1 ? "error" : "warning";
  return `${uri.split("/").at(-1)} ${start.line}:${start.character}-${end.line}:${end.character} ${level} ${reportText(diagnostic)}`;
};

const redefinitions = (program: SparkProgram): string[] =>
  Object.entries(program.diagnostics ?? {}).flatMap(([uri, diagnostics]) =>
    diagnostics.filter(({ code }) => typeof code === "string" && REDEFINITION_CODES.has(code)).map((diagnostic) => report(uri, diagnostic)),
  );

const builtin = (shown: string, suggestion: string, purpose: string) =>
  coded(purpose === "replace" ? "redefined-builtin-element" : "redefined-builtin", { definition: shown, form: suggestion });

describe("a declaration of something built in is an error on its target", () => {
  test.each([
    ["define config.assets {\n  predict_distance = 10\n}\n", "0:7-0:20", "config `assets`", "override config.assets { … }", "change"],
    ["define style.button {\n  opacity = 1\n}\n", "0:7-0:19", "style `button`", "override style.button { … }", "change"],
    ["define animation.pulse {\n}\n", "0:7-0:22", "animation `pulse`", "override animation.pulse { … }", "change"],
    ["define color.red {\n}\n", "0:7-0:16", "color `red`", "override color.red { … }", "change"],
    ["define config {\n}\n", "0:7-0:13", "`config`", "override config { … }", "change"],
    ["define style {\n}\n", "0:7-0:12", "`style`", "override style { … }", "change"],
    ["define morph {\n}\n", "0:7-0:12", "`morph`", "override morph { … }", "change"],
    ['layout main {\n  text "x"\n}\n', "0:0-0:11", "layout `main`", "replace layout main { … }", "replace"],
    ['layout dialogue  {\n  text "x"\n}\n', "0:0-0:15", "layout `dialogue`", "replace layout dialogue { … }", "replace"],
    ['layout loading {\n  text "x"\n}\n', "0:0-0:14", "layout `loading`", "replace layout loading { … }", "replace"],
    ['layout textbox {\n  text "x"\n}\n', "0:0-0:14", "layout `textbox`", "replace layout textbox { … }", "replace"],
  ])("%s", (text, at, shown, suggestion, purpose) => {
    expect(redefinitions(compile(text))).toEqual([`main.sd ${at} error ${builtin(shown, suggestion, purpose)}`]);
  });

  test("a define with a parent also says that `override` leaves the parent out", () => {
    expect(redefinitions(compile("define style.button as text {\n}\n"))).toEqual([
      `main.sd 0:7-0:19 error ${coded("redefined-builtin-with-parent", { definition: "style `button`", form: "override style.button { … }", parent: "text" })}`,
    ]);
    const tools = "define tool {\n}\ndefine tool.big {\n}\ndefine tool.axe {\n}\n";
    expect(redefinitions(compile(`${tools}define tool.axe as big {\n}\n`))).toEqual([
      `main.sd 6:7-6:15 error ${coded("redefinition-with-parent", { definition: "tool `axe`", line: 5, form: "override tool.axe { … }", parent: "big" })}`,
    ]);
  });

  test("a header that can't be read, or that stands where no declaration may, reports only that", () => {
    for (const text of ["define config.assets.audio {\n}\n", "define config.assets\n", "define assets as config {\n}\n", "define layout.main {\n}\n"]) {
      const program = compile(text);
      expect(errorsOf(program), text).not.toEqual([]);
      expect(redefinitions(program), text).toEqual([]);
    }
    const nested = compile('scene other\n  layout main {\n    text "x"\n  }\nend\n');
    expect(errorsOf(nested)).not.toEqual([]);
    expect(redefinitions(nested)).toEqual([]);
  });
});

describe("a second definition of the project's own", () => {
  const own = (definition: string, line: number, form: string, purpose: string, path?: string) => {
    const code = purpose === "replace" ? "redefined-element" : "redefinition";
    return `error ${path === undefined ? coded(code, { definition, line, form }) : coded(`${code}-of-other-file`, { definition, line, path, form })}`;
  };

  test.each([
    ["define item {\n}\n", 7, "`item`", "item", "override item { … }", "change"],
    ["define character.mia {\n}\n", 7, "character `mia`", "character.mia", "override character.mia { … }", "change"],
    ["define style.box {\n  opacity = 1\n}\n", 7, "style `box`", "style.box", "override style.box { … }", "change"],
    ["define style.box {\n  opacity = seen\n}\n", 7, "style `box`", "style.box", "override style.box { … }", "change"],
    ["define style {\n  opacity = 1\n}\n", 7, "`style`", "style", "override style { … }", "change"],
    ["define animation.sway {\n}\n", 7, "animation `sway`", "animation.sway", "override animation.sway { … }", "change"],
    ['layout menu {\n  text "x"\n}\n', 0, "layout `menu`", "layout menu", "replace layout menu { … }", "replace"],
    ['component panel(title) {\n  text "x"\n}\n', 0, "component `panel`", "component panel", "replace component panel(title) { … }", "replace"],
  ])("%s", (text, column, shown, target, suggestion, purpose) => {
    const seen = text.includes("seen") ? "store seen = 1\n" : "";
    const builtinFirst = text.startsWith("define style {") ? 1 : 0;
    const second = text.split("\n").length;
    const range = (line: number) => `${line}:${column}-${line}:${column + target.length}`;
    const oneFile = compile(`${text}\n${text}${seen}`);
    expect(redefinitions(oneFile).slice(builtinFirst)).toEqual([
      `main.sd ${range(second)} ${own(shown, 1, suggestion, purpose)}`,
    ]);
    expect(errorsOf(oneFile)).toHaveLength(1 + builtinFirst);
    const twoFiles = compile({ [MAIN_URI]: `\n${text}${seen}`, [OTHER_URI]: text });
    expect(redefinitions(twoFiles).slice(builtinFirst)).toEqual([
      `other.sd ${range(0)} ${own(shown, 2, suggestion, purpose, "main.sd")}`,
    ]);
    expect(errorsOf(twoFiles)).toHaveLength(1 + builtinFirst);
  });

  const JOINED_TYPES = "define a {\n}\ndefine a_b {\n}\n";
  const JOINED = "define a_b.c {\n  x = 9\n}\n";
  const member = (y: number) => `define a.b_c {\n  y = ${y}\n}\n`;

  test.each([
    ["with", JOINED, 10, 8],
    ["without", "", 7, 5],
  ])("is reported once %s a definition whose kind and name join to the same text before it (#4144)", (_with, joined, line, first) => {
    const program = compile(`${JOINED_TYPES}${joined}${member(1)}${member(2)}`);
    expect(redefinitions(program)).toEqual([
      `main.sd ${line}:7-${line}:12 ${own("a `b_c`", first, "override a.b_c { … }", "change")}`,
    ]);
    expect(errorsOf(program)).toHaveLength(1);
  });

  test("two definitions whose kinds and names join to the same text keep their own values (#4144)", (context) => {
    const text = `${JOINED_TYPES}${JOINED}${member(1)}\nscene start\n  {a_b.c.x} {a.b_c.y}\n  fin\nend\n`;
    expect(errorsOf(programCompiler({ [MAIN_URI]: text }).compile().program)).toEqual([]);
    expect(recordedScript(text, context).ContinueMaximally()).toBe("9 1\n");
  });

  test("names the file by its path in the project", () => {
    const texts = { [OTHER_URI]: "define character.mia {\n}\n", "inmemory:///scripts/zoe.sd": "define character.mia {\n}\n" };
    expect(redefinitions(compile(texts))).toEqual([
      `zoe.sd 0:7-0:20 ${own("character `mia`", 1, "override character.mia { … }", "change", "scripts/other.sd")}`,
    ]);
  });

  test("of a built-in one, the first names the built-in ones and each later one the first", () => {
    const text = "define color.red {\n}\n";
    expect(redefinitions(compile(text.repeat(3)))).toEqual([
      `main.sd 0:7-0:16 error ${builtin("color `red`", "override color.red { … }", "change")}`,
      `main.sd 2:7-2:16 ${own("color `red`", 1, "override color.red { … }", "change")}`,
      `main.sd 4:7-4:16 ${own("color `red`", 1, "override color.red { … }", "change")}`,
    ]);
  });

  test("a function, a scene and a define that meets another kind of name keep their message", () => {
    for (const [text, shown] of [
      ["function f()\nend\nfunction f()\nend\n", "`f`. A function named `f`"],
      ["scene s\nend\nscene s\nend\n", "`s`. A scene named `s`"],
      ["const X = 1\ndefine X {\n}\n", "`X`. A const named `X`"],
    ]) {
      const program = compile(text!);
      expect(redefinitions(program)).toEqual([]);
      for (const [, message] of errorsOf(program)) expect(message).toContain(`Duplicate identifier ${shown}`);
      expect(errorsOf(program).length).toBeGreaterThan(0);
    }
  });
});

describe("what is never reported", () => {
  test("`override`, `replace` and a new name", () => {
    const program = compile(
      'override config.assets {\n  predict_distance = 10\n}\noverride config {\n}\nreplace style.button {\n}\nreplace layout main {\n  text "x"\n}\ndefine color.mine {\n}\ndefine character.red {\n}\ndefine item {\n}\nlayout menu {\n  text "x"\n}\n',
    );
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([]);
  });

  test("settings for a picture, a sound and a font the project imported", () => {
    const files = [
      ...scriptFiles({
        [MAIN_URI]: `define image.photo {\n}\ndefine audio.bell {\n}\ndefine font.hand {\n}\n${SCENE}`,
      }),
      { uri: "inmemory:///assets/photo.png", type: "image", name: "photo", ext: "png", src: "photo.png" },
      { uri: "inmemory:///assets/bell.mp3", type: "audio", name: "bell", ext: "mp3", src: "bell.mp3" },
      { uri: "inmemory:///assets/hand.ttf", type: "font", name: "hand", ext: "ttf", src: "hand.ttf" },
    ];
    const program = compile("", { files: files as never });
    expect(program.context!["image"]!["photo"]).toMatchObject({ src: "photo.png" });
    expect(redefinitions(program)).toEqual([]);
  });
});

describe("a definition the program drops for its place", () => {
  const STYLE = "define style.box {\n  opacity = 0.5\n}\n";
  const LAYOUT = 'layout hud {\n  text "x"\n}\n';
  const BUILTIN = "define style.dialogue {\n  opacity = 0.5\n}\n";
  const inDefine = (text: string) => `define style.span {\n${text}}\n`;
  const inBlock = (text: string) => `define style.span {\n  (> text) {\n${text}}\n}\n`;
  const FIELD = coded("unread-define-line");

  test.each([
    ["a style in a define", inDefine(STYLE), STYLE],
    ["a style in a block of a define", inBlock(STYLE), STYLE],
    ["a layout in a define", inDefine(LAYOUT), LAYOUT],
    ["two styles in a define", inDefine(STYLE + STYLE), ""],
    ["a built-in name in a define", inDefine(BUILTIN), ""],
    ["a built-in name in a block of a define", inBlock(BUILTIN), ""],
  ])("%s keeps only its own error, and is not an earlier definition", (_place, dropped, later) => {
    const program = compile(dropped + later);
    expect(redefinitions(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([]);
    expect(new Set(errorsOf(program).map(([, message]) => message))).toEqual(new Set([FIELD]));
  });

  test.each([
    ["a function", `function f()\n${STYLE}end\n`],
    ["a table", `store s = {\n${STYLE}}\n`],
    ["an `if` of a scene", `scene other\n  if true then\n${STYLE}  end\nend\n`],
    ["a loop of a scene", `scene other\n  while false do\n${STYLE}  end\nend\n`],
  ])("one in %s is not an earlier definition", (_place, dropped) => {
    expect(compile(dropped).context?.["style"]?.["box"]).toBeUndefined();
    expect(redefinitions(compile(dropped + STYLE))).toEqual([]);
  });

  test("one written straight in a scene still defines, so a later one is a redefinition", () => {
    const placed = `scene other\n${STYLE}end\n`;
    expect(compile(placed).context?.["style"]?.["box"]).toMatchObject({ opacity: "0.5" });
    expect(redefinitions(compile(placed + STYLE))).toHaveLength(1);
  });
});

describe("the reports follow an edit as a cold compile gives them", () => {
  const session = (texts: Texts) => {
    const { compiler, compile: run } = programCompiler(texts, { seedBuiltinsIntoStory: true });
    const current = { ...texts };
    let version = 1;
    let program = run().program;
    const position = (text: string, offset: number) => {
      const lines = text.slice(0, offset).split("\n");
      return { line: lines.length - 1, character: lines.at(-1)!.length };
    };
    const check = () => {
      const cold = programCompiler(current, { seedBuiltinsIntoStory: true }).compile().program;
      expect(redefinitions(program)).toEqual(redefinitions(cold));
      expect(errorsOf(program)).toEqual(errorsOf(cold));
      expect(describeRoot(program.chunks!)).toEqual(describeRoot(cold.chunks!));
      return redefinitions(program);
    };
    check();
    return {
      compiler,
      check,
      edit(uri: string, find: string, by: string) {
        const text = current[uri]!;
        const at = text.indexOf(find);
        expect(at).toBeGreaterThanOrEqual(0);
        version += 1;
        compiler.updateDocument({
          textDocument: { uri, version },
          contentChanges: [{ range: { start: position(text, at), end: position(text, at + find.length) }, text: by }],
        });
        current[uri] = text.slice(0, at) + by + text.slice(at + find.length);
        program = run().program;
        return check();
      },
    };
  };

  test("adding, renaming, moving and removing a redefinition, in this file or another", () => {
    const mia = "define character.mia {\n}\n";
    const { edit } = session({ [MAIN_URI]: `${mia}${SCENE}`, [OTHER_URI]: "store a = 1\n" });
    expect(edit(OTHER_URI, "store a = 1\n", `store a = 1\n${mia}`)).toHaveLength(1);
    expect(edit(MAIN_URI, mia, `\n\n${mia}`)[0]).toMatch(/ redefinition-of-other-file .*"line":3,"path":"main\.sd"/);
    expect(edit(OTHER_URI, "character.mia", "character.zoe")).toEqual([]);
    expect(edit(OTHER_URI, "character.zoe", "color.red")).toHaveLength(1);
    expect(edit(MAIN_URI, "character.mia", "color.red")).toHaveLength(2);
    expect(edit(MAIN_URI, "define color.red", "override color.red")).toHaveLength(1);
    expect(edit(OTHER_URI, "define color.red {\n}\n", "")).toEqual([]);
    expect(edit(MAIN_URI, "\n\noverride color.red {\n}\n", 'layout main {\n  text "x"\n}\n')).toHaveLength(1);
    expect(edit(OTHER_URI, "store a = 1\n", 'layout main {\n  text "y"\n}\n')).toHaveLength(2);
    expect(edit(MAIN_URI, 'layout main {\n  text "x"\n}\n', "")).toHaveLength(1);
  });

  test("moving a definition into another's block and out again", () => {
    const { edit } = session({ [MAIN_URI]: `define style.span {\n}\ndefine style.box {\n}\n${SCENE}`, [OTHER_URI]: "define style.box {\n}\n" });
    expect(edit(MAIN_URI, "define style.span {\n}\ndefine style.box {\n}\n", "define style.span {\ndefine style.box {\n}\n}\n")).toEqual([]);
    expect(edit(MAIN_URI, "define style.span {\ndefine style.box {\n}\n}\n", "define style.span {\n}\ndefine style.box {\n}\n")).toHaveLength(1);
  });

  test("an edit that touches no declaration compares no definition again", () => {
    const defines = Array.from({ length: 40 }, (_, i) => `define color.own${i} {\n}\n`).join("");
    const { compiler, edit } = session({ [MAIN_URI]: `define color.red {\n}\n${defines}${SCENE}`, [OTHER_URI]: "define color.red {\n}\n" });
    expect(edit(MAIN_URI, "Hello.", "Hello again.")).toHaveLength(2);
    const { redefinitions: groups, "definition-headers": headers } = compiler.validationWorkStats;
    expect(groups!.evaluated).toBe(0);
    expect(headers!.evaluated).toBeLessThanOrEqual(1);
  });
});
