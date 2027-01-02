import { describe, expect, test } from "vitest";
import { buildDefinesContext, compiledStylesOf, declaredStylesOf, mergedStyles } from "../../src/compiler/context";
import type { SparkdownCompilerConfig } from "../../src/compiler/types/configTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { REDEFINITION_CODES } from "../../src/compiler/validators/statement/redefinitions";
import { ChunkStore } from "../../src/program/ChunkStore";
import { describeRoot, errorsOf, MAIN_URI, programCompiler, recordedScript, warningsOf } from "../program/programHarness";

type Texts = Record<string, string>;

const OTHER_URI = "inmemory:///scripts/other.sd";
const SCENE = "\nscene start\n  Hello.\n  fin\nend\n";
const SEEDED: SparkdownCompilerConfig = { seedBuiltinsIntoStory: true };

const redefinitionsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .filter(({ code }) => typeof code === "string" && REDEFINITION_CODES.has(code));

const withoutPlaces = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value ?? null, (key, held) => (key === "span" || key === "line" || key === "from" || key === "to" ? undefined : held)));

const liveOf = (program: SparkProgram): Record<string, any> => {
  const defines = new ChunkStore().runtimeDefines(program.chunks!);
  return { ...buildDefinesContext(defines), style: mergedStyles(compiledStylesOf(program), declaredStylesOf(defines) ?? {}) };
};

const publishedBy = (program: SparkProgram) =>
  withoutPlaces({
    context: program.context,
    live: liveOf(program),
    layouts: program.sparkle?.layouts,
    components: program.sparkle?.components,
    morphs: program.morphs,
    layers: program.definitionLayers,
    bindings: [...(program.defineBindings ?? [])].map(([key, { kind, name, parent }]) => [key, kind, name, parent]),
  });

const compile = (texts: Texts, config: SparkdownCompilerConfig = {}): SparkProgram => programCompiler(texts, config).compile().program;

const BUILTINS: [string, string][] = [
  ["config.assets", "define config.assets {\n  predict_distance = 10\n}\n"],
  ["config.ui", "define config.ui {\n  breakpoints {\n    xs = 1\n  }\n}\n"],
  ["config.interpreter", 'define config.interpreter {\n  fallbacks {\n    text = "mine"\n  }\n}\n'],
  ["config", "define config {\n  mine = 1\n}\n"],
  ["animation", "define animation {\n  timing {\n    duration = 7\n  }\n}\n"],
  ["animation.pulse", "define animation.pulse {\n  timing {\n    duration = 7\n  }\n}\n"],
  ["color.red", 'define color.red {\n  value = "#f00"\n}\n'],
  ["style", "define style {\n  opacity = 0.5\n}\n"],
  ["style.button", "define style.button {\n  opacity = 0.5\n}\n"],
  ["style.button with a parent", "define style.button as text {\n  opacity = 0.5\n}\n"],
  ["style.button reading the script", "define style.button {\n  opacity = seen\n}\n"],
  ["morph", "define morph {\n  timing {\n    duration = 9\n  }\n}\n"],
  ["typewriter", "define typewriter {\n  letter_pause = 3\n}\n"],
  ["synth.character", "define synth.character {\n  volume = 0.1\n}\n"],
  ["layout main", 'layout main {\n  text "Mine"\n}\n'],
  ["layout textbox", 'layout textbox {\n  text "Mine"\n}\n'],
  ["layout main with an expression", "layout main {\n  text {seen + 1}\n}\n"],
  ["component card", 'component card(text) {\n  text "Mine"\n}\n'],
];

const OWN: [string, string, string][] = [
  ["a kind", "define item {\n  x = 1\n  function f()\n    return 1\n  end\n}\n", "define item {\n  x = 2\n  y = 3\n  function f()\n    return 2\n  end\n  function g()\n    return 3\n  end\n}\n"],
  ["a definition", 'define character.mia {\n  name = "Mia"\n}\n', 'define character.mia {\n  name = "Zoe"\n  aliases = { "Z" }\n}\n'],
  ["a definition that gains a parent", "define tool {\n  x = 0\n}\ndefine tool.big {\n  x = 9\n}\ndefine tool.axe {\n  x = 1\n}\n", "define tool.axe as big {\n  x = 2\n}\n"],
  ["a style", "define style.gadget {\n  opacity = 1\n}\n", 'define style.gadget as button {\n  opacity = 0.5\n  color = "red"\n}\n'],
  ["a style reading the script", "define style.gadget {\n  opacity = seen\n}\n", "define style.gadget {\n  opacity = 0.5\n  scale = seen\n}\n"],
  ["an animation", "define animation.sway {\n  timing {\n    duration = 1\n  }\n}\n", "define animation.sway {\n  timing {\n    delay = 2\n  }\n}\n"],
  ["a morph", `define morph.shift {
  method = "bend"
  timing {
    duration = 1
  }
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}
`, `define morph.shift {
  method = "bend"
  timing {
    duration = 5
  }
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}
`],
  ["a layout", 'layout menu {\n  text "One"\n}\n', 'layout menu {\n  text "Two"\n  extra "Three"\n}\n'],
  ["a component", 'component panel(title) {\n  text "One"\n}\n', 'component panel(name) {\n  text "Two"\n}\n'],
];

const STORE = "store seen = 1\n";

const expectSameButForTheError = (before: SparkProgram, after: SparkProgram) => {
  expect(errorsOf(before)).toEqual([]);
  expect(redefinitionsOf(after).map(({ severity }) => severity)).toEqual([1]);
  expect(errorsOf(after)).toHaveLength(1);
  const warnings = warningsOf(after).map(([, text]) => text);
  for (const [, warning] of warningsOf(before)) expect(warnings).toContain(warning);
  expect(publishedBy(after)).toEqual(publishedBy(before));
};

describe.each([["with the built-ins in the story", SEEDED], ["with the built-ins beside the story", {}]])("a redefinition is an error and changes nothing, %s", (_mode, config) => {
  test.each(BUILTINS)("of the built-in %s", (_name, text) => {
    const before = compile({ [MAIN_URI]: `${STORE}${SCENE}` }, config);
    expectSameButForTheError(before, compile({ [MAIN_URI]: `${STORE}${text}${SCENE}` }, config));
  });

  test.each(OWN)("of the project's own: %s", (_name, first, second) => {
    const before = compile({ [MAIN_URI]: `${STORE}${first}${SCENE}` }, config);
    expectSameButForTheError(before, compile({ [MAIN_URI]: `${STORE}${first}${second}${SCENE}` }, config));
  });

  test.each(OWN)("of the project's own, in another script: %s", (_name, first, second) => {
    const texts = { [MAIN_URI]: `${STORE}${first}${SCENE}`, [OTHER_URI]: "store other = 1\n" };
    const before = compile(texts, config);
    expectSameButForTheError(before, compile({ ...texts, [OTHER_URI]: `store other = 1\n${second}` }, config));
  });
});

describe("the definition in place", () => {
  test("keeps its values and its methods while the story runs", (context) => {
    const text = [
      "define item {",
      "  x = 1",
      "  function f()",
      "    return 1",
      "  end",
      "}",
      "define item.key {",
      "  x = 2",
      "}",
      "define item {",
      "  x = 5",
      "  function f()",
      "    return 5",
      "  end",
      "}",
      "define item.key {",
      "  x = 6",
      "}",
      "scene start",
      "  {item.x} {item.key.x} {item.f()}",
      "  fin",
      "end",
      "",
    ].join("\n");
    expect(errorsOf(compile({ [MAIN_URI]: text }))).toHaveLength(2);
    expect(recordedScript(text, context).ContinueMaximally()).toBe("1 2 1\n");
  });

  test("is the first in the order the project's scripts are read, in a scene or out of one", () => {
    const inScene = "scene other\n  define style.x {\n    opacity = 0.5\n  }\n  fin\nend\n";
    const { context } = compile({ [MAIN_URI]: `${inScene}define style.x {\n  opacity = 1\n}\n${SCENE}` });
    expect(context!["style"]!["x"]).toMatchObject({ opacity: "0.5" });
    const later = compile({ [MAIN_URI]: `define style.x {\n  opacity = 1\n}\n${inScene}${SCENE}` });
    expect(errorsOf(later)).toHaveLength(1);
    expect(later.context!["style"]!["x"]).toMatchObject({ opacity: "1" });
  });

  test("is what `override` and `replace` change", () => {
    const text = [
      "define item.key {\n  x = 1\n  y = 1\n}",
      "define item.key {\n  x = 2\n  z = 2\n}",
      "override item.key {\n  y = 3\n}",
      'layout main {\n  text "Mine"\n}',
      'replace layout main {\n  text "Whole"\n}',
      SCENE,
    ].join("\n");
    const program = compile({ [MAIN_URI]: `define item {\n}\n${text}` }, SEEDED);
    expect(errorsOf(program)).toHaveLength(2);
    expect(program.context!["item"]!["key"]).toMatchObject({ x: 1, y: 3 });
    expect(program.context!["item"]!["key"]).not.toHaveProperty("z");
    expect(liveOf(program)["item"]!["key"]).toMatchObject({ x: 1, y: 3 });
    expect(JSON.stringify(program.sparkle!.layouts!["main"])).toContain("Whole");
  });

  test("a redefinition whose header can't be read changes nothing either", () => {
    const own = "define style.x {\n  opacity = 1\n}\n";
    const program = compile({ [MAIN_URI]: `${own}define style.x wide {\n  opacity = 0.5\n}\n${SCENE}` });
    expect(errorsOf(program)).not.toEqual([]);
    expect(program.context!["style"]!["x"]).toMatchObject({ opacity: "1" });
    const first = compile({ [MAIN_URI]: `define style.x wide {\n  opacity = 0.5\n}\n${own}${SCENE}` });
    expect(redefinitionsOf(first)).toEqual([]);
    expect(first.context!["style"]!["x"]).toMatchObject({ opacity: "1" });
  });
});

describe("adding and removing a redefinition", () => {
  const session = (texts: Texts, config: SparkdownCompilerConfig) => {
    const { compiler, compile: run } = programCompiler(texts, config);
    const current = { ...texts };
    let version = 1;
    run();
    const position = (text: string, offset: number) => {
      const lines = text.slice(0, offset).split("\n");
      return { line: lines.length - 1, character: lines.at(-1)!.length };
    };
    return (uri: string, find: string, by: string): SparkProgram => {
      const text = current[uri]!;
      const at = text.indexOf(find);
      expect(at).toBeGreaterThanOrEqual(0);
      version += 1;
      compiler.updateDocument({
        textDocument: { uri, version },
        contentChanges: [{ range: { start: position(text, at), end: position(text, at + find.length) }, text: by }],
      });
      current[uri] = text.slice(0, at) + by + text.slice(at + find.length);
      const { program } = run();
      const cold = compile(current, config);
      expect(errorsOf(program)).toEqual(errorsOf(cold));
      expect(warningsOf(program)).toEqual(warningsOf(cold));
      expect(publishedBy(program)).toEqual(publishedBy(cold));
      expect(describeRoot(program.chunks!)).toEqual(describeRoot(cold.chunks!));
      return program;
    };
  };

  const MARK = "store mark = 1\n";

  test.each([
    ...BUILTINS.map(([name, text]) => [name, "", text]),
    ...OWN,
  ])("on a later edit gives what a cold compile gives: %s", (_name, first, second) => {
    for (const config of [SEEDED, {}]) {
      const edit = session({ [MAIN_URI]: `${STORE}${first}${MARK}${SCENE}`, [OTHER_URI]: "store other = 1\n" }, config);
      expect(redefinitionsOf(edit(MAIN_URI, MARK, `${MARK}${second}`))).toHaveLength(1);
      expect(redefinitionsOf(edit(MAIN_URI, "Hello.", "Hello again."))).toHaveLength(1);
      expect(redefinitionsOf(edit(MAIN_URI, `${MARK}${second}`, MARK))).toEqual([]);
      expect(redefinitionsOf(edit(OTHER_URI, "store other = 1\n", `store other = 1\n${second}`))).toHaveLength(1);
      if (first) expect(redefinitionsOf(edit(MAIN_URI, first, ""))).toEqual([]);
      expect(redefinitionsOf(edit(OTHER_URI, `store other = 1\n${second}`, "store other = 1\n"))).toEqual([]);
    }
  });

  test("the later definition takes effect once the earlier one has another name", () => {
    const edit = session({ [MAIN_URI]: `define item {\n}\ndefine item.a {\n  x = 1\n}\ndefine item.a {\n  x = 2\n}\nscene start\n  {item.a.x}\n  fin\nend\n` }, SEEDED);
    const renamed = edit(MAIN_URI, "define item.a {\n  x = 1", "define item.b {\n  x = 1");
    expect(errorsOf(renamed)).toEqual([]);
    expect(renamed.context!["item"]).toMatchObject({ a: { x: 2 }, b: { x: 1 } });
    const again = edit(MAIN_URI, "define item.b", "define item.a");
    expect(errorsOf(again)).toHaveLength(1);
    expect(again.context!["item"]!["a"]).toMatchObject({ x: 1 });
  });
});

test("a project without the built-ins defines a kind and its defaults itself", () => {
  const program = compile({ [MAIN_URI]: `define animation {\n  timing {\n    duration = 7\n  }\n}\ndefine color.red {\n  value = 1\n}\n${SCENE}` }, { useBuiltinsPrelude: false });
  expect(redefinitionsOf(program)).toEqual([]);
  expect(program.context!["animation"]!["$default"]).toMatchObject({ timing: { duration: 7 } });
});
