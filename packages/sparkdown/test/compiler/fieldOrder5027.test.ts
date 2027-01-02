import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { compiledStylesOf, declaredStylesOf, mergedStyles } from "../../src/compiler/context";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, errorsOf, MAIN_URI, programCompiler, recordedScript, storyBeats } from "../program/programHarness";

type Struct = Record<string, any>;

const isMap = (value: unknown): value is Struct => typeof value === "object" && value !== null && !Array.isArray(value);

const orderOf = (value: Struct): string =>
  Object.entries(value)
    .filter(([name]) => !name.startsWith("$"))
    .map(([name, field]) => (isMap(field) && orderOf(field) ? `${name}(${orderOf(field)})` : name))
    .join(" ");

const WEAPONS = `define weapon { power = 1 }
define weapon.axe { power = 2 }
define weapon.bow { power = 3 }
`;

const FIELDS = `{
  num = 1
  word = 'a'
  block {
    x = 1
    y = 2
    z = 3
  }
  list = { 1, 2 }
  ref = weapon.axe
  last = 9
}
`;

const WRITTEN = `{
  ref = weapon.bow
  list = { 3 }
  fresh = 1
  block {
    w = 9
    y = 5
    x = 4
  }
  word = 'b'
  num = 2
}
`;

const BASE = `${WEAPONS}define look { }
define look.base ${FIELDS}`;

const ALL = "num word block(x y z w) list ref last fresh";

const DUO = `define layeredimage.duo {
  assets {
    coat = image.coat_blue
    badge = image.badge
  }
}
`;

const HELD = `define weapon {
  power = 1
  reach = 1
}
define weapon.axe {
  power = 2
  reach = 3
}
define look { }
define look.base {
  first = 1
  held = weapon.axe
  last = 1
}
`;

const HELD_BLOCK = `{
  last = 2
  held {
    reach = 5
    power = 6
  }
}
`;

const STORED_LAYER = `define image.sand {
  src = 'sand.png'
}
store coat = image.sand
define layeredimage.duo {
  assets {
    coat = coat
    badge = image.badge
  }
}
`;

const LAID = "define look { }\ndefine look.base {\n  c = 1\n  a = 1\n  b = 1\n}\ndefine look.child as base {\n  u = 1\n  d = 1\n  c = 1\n}\n";

const STORED_HELD = `function pick()
  return 1
end
store near = pick()
${HELD}override look.base {
  held {
    reach = near
    power = 6
  }
}
override look.base {
  held {
    reach = 9
  }
}
`;

const SCENE = "scene start\n  Hello.\nend\n";

const LISTED = "define look {\n  first = 1\n}\ndefine look.axe {\n  power = 2\n}\n";

const HERO = "define look.hero {\n  second = 2\n  axe = 3\n}\n";

const ordersOf = (text: string, type: string, name: string) => {
  const { program, compiler } = compileScript(text + SCENE, { seedBuiltinsIntoStory: true });
  expect(errorsOf(program)).toEqual([]);
  const live = buildDefinesContext(compiler.chunkStore!.runtimeDefines(program.chunks!)) as Struct;
  return { compiled: orderOf((program.context as Struct)[type][name]), live: orderOf(live[type][name]) };
};

describe("a property written again keeps its place, and a new one goes after those already there", () => {
  test.each<[string, string, string, string, string]>([
    ["a definition that starts from another", `${BASE}define look.child as base ${WRITTEN}`, "look", "child", ALL],
    ["an `override`", `${BASE}override look.base ${WRITTEN}`, "look", "base", ALL],
    ["an `override` of a definition that starts from another", `${BASE}define look.child as base {\n  last = 1\n  num = 4\n}\noverride look.child ${WRITTEN}`, "look", "child", ALL],
    ["an `override` of the definition another starts from", `${BASE}define look.child as base {\n  fresh = 4\n  last = 1\n  num = 4\n}\noverride look.base ${WRITTEN}`, "look", "child", ALL],
    ["a definition over the values of its kind", `${WEAPONS}define look ${FIELDS}define look.child ${WRITTEN}`, "look", "child", ALL],
    ["an `override` of the kind", `${WEAPONS}define look ${FIELDS}define look.child {\n  fresh = 1\n  last = 2\n}\noverride look ${WRITTEN}`, "look", "child", ALL],
    ["a second `override`", `${BASE}override look.base ${WRITTEN}override look.base {\n  last = 1\n  fresh = 2\n  newer = 1\n}\n`, "look", "base", `${ALL} newer`],
    ["a property cleared and written again, which is new", `${BASE}override look.base {\n  word = nil\n  num = 5\n}\noverride look.base {\n  word = 'again'\n  num = 6\n}\n`, "look", "base", "num block(x y z) list ref last word"],
    ["a block over a reference", `${HELD}override look.base ${HELD_BLOCK}`, "look", "base", "first held(reach power) last"],
    ["a block over a reference of the definition it starts from", `${HELD}define look.child as base ${HELD_BLOCK}`, "look", "child", "first held(reach power) last"],
    ["a layer of a picture that starts from another", `${DUO}define layeredimage.trio as duo {\n  assets {\n    coat = image.coat_sand\n  }\n}\n`, "layeredimage", "trio", "assets(coat badge)"],
    ["a layer of an `override`", `${DUO}override layeredimage.duo {\n  assets {\n    coat = image.coat_sand\n  }\n}\n`, "layeredimage", "duo", "assets(coat badge)"],
    ["a layer held by the story, in a picture that starts from another", `${STORED_LAYER}define layeredimage.trio as duo {\n  assets {\n    coat = image.coat_sand\n  }\n}\n`, "layeredimage", "trio", "assets(coat badge)"],
    ["a layer held by the story, of an `override`", `${STORED_LAYER}override layeredimage.duo {\n  assets {\n    coat = image.coat_sand\n  }\n}\n`, "layeredimage", "duo", "assets(coat badge)"],
    ["a property of a block over a reference that the story held first", STORED_HELD, "look", "base", "first held(reach power) last"],
    ["a definition whose parent is replaced", `${LAID}replace look.base {\n  b = 1\n}\n`, "look", "child", "b u d c"],
    ["a definition whose parent loses a property", `${LAID}override look.base {\n  c = nil\n}\n`, "look", "child", "a b u d c"],
    ["a property with the name of another definition of the kind", `${LISTED}${HERO}`, "look", "hero", "first second axe"],
    ["and in a definition that starts from that one", `${LISTED}${HERO}define look.child as hero {\n  axe = 4\n  third = 1\n  second = 5\n}\n`, "look", "child", "first second axe third"],
    ["a property of the kind with the name of a definition, in an `override`", `${LISTED}override look {\n  second = 2\n  axe = 3\n}\ndefine look.hero {\n  own = 1\n}\n`, "look", "hero", "first second axe own"],
    ["a property of the kind with the name of a definition above the kind", "define look.axe {\n  power = 2\n}\ndefine look {\n  first = 1\n  axe = 3\n}\ndefine look.hero {\n  axe = 4\n  own = 2\n  first = 5\n}\n", "look", "hero", "first axe own"],
  ])("%s", (_name, text, type, name, expected) => {
    expect(ordersOf(text, type, name)).toEqual({ compiled: expected, live: expected });
  });

  test("after an edit, as in a first compile", () => {
    const text = `${BASE}override look.base {\n  word = 'b'\n  num = 2\n}\n${SCENE}`;
    const { compiler, compile } = programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: true });
    const orders = () => {
      const { program } = compile();
      expect(errorsOf(program)).toEqual([]);
      const live = buildDefinesContext(compiler.chunkStore!.runtimeDefines(program.chunks!)) as Struct;
      return [(program.context as Struct)["look"]["base"], live["look"]["base"]].map(orderOf);
    };
    const first = "num word block(x y z) list ref last";
    expect(orders()).toEqual([first, first]);
    const line = text.split("\n").indexOf("  word = 'b'");
    const edit = (version: number, end: number, inserted: string) =>
      compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: { line, character: 0 }, end: { line: end, character: 0 } }, text: inserted }],
      });
    edit(2, line, "  list = { 3 }\n  fresh = 1\n  block {\n    w = 1\n    x = 2\n  }\n");
    const second = "num word block(x y z w) list ref last fresh";
    expect(orders()).toEqual([second, second]);
    edit(3, line + 6, "");
    expect(orders()).toEqual([first, first]);
  });

  test("after an edit that only moves a value from the story", () => {
    const text = `store wide = '2px'\nlayout crate {\n  text "A"\n}\ndefine style.crate {\n  border = wide\n  border_top = '0'\n}\n${SCENE}`;
    const { compiler, compile } = programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: true });
    const drawn = () => {
      const { program } = compile();
      expect(errorsOf(program)).toEqual([]);
      const declared = declaredStylesOf(compiler.chunkStore!.runtimeDefines(program.chunks!))!;
      return { order: orderOf((mergedStyles(compiledStylesOf(program), declared) as Struct)["crate"]), revision: program.contextRevision };
    };
    const first = drawn();
    expect(first.order).toBe("border border_top");
    const line = text.split("\n").indexOf("  border = wide");
    compiler.updateDocument({
      textDocument: { uri: MAIN_URI, version: 2 },
      contentChanges: [{ range: { start: { line, character: 0 }, end: { line: line + 2, character: 0 } }, text: "  border_top = '0'\n  border = wide\n" }],
    });
    const second = drawn();
    expect(second.order).toBe("border_top border");
    expect(second.revision).not.toBe(first.revision);
  });

  test("a value from the story", () => {
    const text = `store q = 5\n${BASE}override look.base {\n  last = q\n  block {\n    z = q\n    x = 7\n  }\n  word = q\n}\n`;
    expect(ordersOf(text, "look", "base").live).toBe("num word block(x y z) list ref last");
  });

  test("the kind's properties that the story keeps for each definition", () => {
    const text = "define look {\n  a = 1\n  store b = 2\n  c = 3\n}\ndefine look.base {\n  c = 4\n  d = 5\n}\n";
    expect(ordersOf(text, "look", "base").live).toBe("a b c d");
  });
});

const ORDER = `function order(t)
  local names = ''
  for name, _ in pairs(t) do names = names .. name .. ' ' end
  return names
end
`;

const readInStory = (declarations: string, reads: readonly string[], context: RecordingContext) =>
  storyBeats(recordedScript(`${declarations}${ORDER}scene start\n${reads.map((read) => `  {order(${read})}\n`).join("")}  end\nend\n`, context)).beats.map(({ text }) => text.trim());

describe("`pairs` reads a definition's properties in that order", () => {
  test.for<[string, string, string[], string[]]>([
    ["an override", `${BASE}override look.base ${WRITTEN}`, ["look.base", "look.base.block"], ["num word block list ref last fresh", "x y z w"]],
    ["a definition that starts from another", `${BASE}define look.child as base ${WRITTEN}`, ["look.child", "look.child.block"], ["num word block list ref fresh", "x y z w"]],
    ["an override of the kind", `${WEAPONS}define look ${FIELDS}define look.child {\n  fresh = 1\n  last = 2\n}\noverride look ${WRITTEN}`, ["look.child", "look.child.block"], ["last fresh", "x y z w"]],
    ["an override of a stored property", "define look {\n  a = 1\n  store b = 2\n  c = 3\n}\ndefine look.base {\n  c = 4\n  d = 5\n}\noverride look.base {\n  d = 1\n  b = 3\n  a = 7\n}\n", ["look.base"], ["a b c d"]],
    ["a block over a reference", `${HELD}override look.base ${HELD_BLOCK}`, ["look.base", "look.base.held"], ["first held last", "reach power"]],
    ["a property with the name of another definition", `${LISTED}${HERO}`, ["look.hero"], ["second axe"]],
    ["a kind's property with the name of a definition", `${LISTED}${HERO}override look {\n  second = 2\n  axe = 3\n}\n`, ["look.hero"], ["second axe"]],
    ["a definition whose parent is replaced", `${LAID}replace look.base {\n  b = 1\n}\n`, ["look.child"], ["u d c"]],
    ["a definition whose parent loses a property", `${LAID}override look.base {\n  c = nil\n}\n`, ["look.child"], ["u d c"]],
    ["a definition replaced after its places were given", `${LAID}replace look.child {\n  d = 1\n  c = 1\n  u = 1\n}\nreplace look.base {\n  b = 1\n}\n`, ["look.child"], ["d c u"]],
    ["a property cleared and written again", `${BASE}override look.base {\n  word = nil\n  num = 5\n}\noverride look.base {\n  word = 'again'\n  num = 6\n}\n`, ["look.base"], ["num block list ref last word"]],
    ["the rules of a style", "store tint = 'red'\nlayout crate {\n  text 'A'\n}\ndefine style.crate {\n  (@hovered) { color = tint }\n  (@pressed) { color = tint }\n}\noverride style.crate {\n  (@focused) { color = tint }\n  (@hovered) { opacity = tint, color = tint }\n}\n", ["style.crate", "style.crate['@hovered']"], ["@hovered @pressed @focused", "color opacity"]],
    ["the properties and rules that an override writes in a style", "store tint = 'red'\nlayout crate {\n  text 'A'\n}\ndefine style.crate {\n  gap = tint\n}\noverride style.crate {\n  color = tint\n  (@pressed) { color = tint }\n  border = tint\n}\n", ["style.crate"], ["gap color @pressed border"]],
    ["and in the kind `style`", "store tint = 'red'\nlayout crate {\n  text 'A'\n}\noverride style {\n  color = tint\n  (@pressed) { color = tint }\n  border = tint\n}\ndefine style.crate {\n  border = tint\n  (@pressed) { gap = tint }\n  color = tint\n}\n", ["style.crate"], ["color @pressed border"]],
  ])("%s", ([_name, declarations, reads, expected], context) => {
    expect(readInStory(declarations, reads, context as unknown as RecordingContext)).toEqual(expected);
  });
});

describe("a rule of a style keeps its place, whether its values are fixed or from the story", () => {
  const TINT = "store tint = 'red'\n";

  const PANEL = `define animation.sway {
  keyframes {
    (from) { translate = "0 0" }
    (to) { translate = "8px 0" }
  }
}
define style.panel {
  (>> plain) { background_color = "red" }
  (>> swaying) { background_color = "red", animation = animation.sway }
  (@showing(panel)) { (>> plain, >> swaying) { background_color = "green" } }
}
`;

  const rulesOf = (text: string, name: string) => {
    const layout = `layout ${name} {\n  text "A"\n}\n`;
    const { program, compiler } = compileScript(layout + text + SCENE, { seedBuiltinsIntoStory: true });
    expect(errorsOf(program)).toEqual([]);
    const declared = declaredStylesOf(compiler.chunkStore!.runtimeDefines(program.chunks!));
    return Object.keys((mergedStyles(compiledStylesOf(program), declared ?? {}) as Struct)[name]).filter((key) => !key.startsWith("$"));
  };

  test.each<[string, string, string, string[]]>([
    ["a rule that names a definition", PANEL, "panel", [">> plain", ">> swaying", "@showing(panel)"]],
    ["an `override` of the first of two rules", "define style.crate {\n  (@hovered) { color = 'red' }\n  (@pressed) { color = 'blue' }\n}\noverride style.crate {\n  (@hovered) { color = 'green' }\n}\n", "crate", ["@hovered", "@pressed"]],
    ["an `override` of a rule and a new property above it, which the rule is to win over", "define style.crate {\n  (@hovered) { color = 'red' }\n  (@pressed) { color = 'blue' }\n}\noverride style.crate {\n  color = 'white'\n  (@hovered) { color = 'green' }\n}\n", "crate", ["color", "@hovered", "@pressed"]],
    ["and the same while the kind `style` has a value from the story", `${TINT}override style {\n  gap = tint\n}\ndefine style.crate {\n  (@hovered) { color = 'red' }\n  (@pressed) { color = 'blue' }\n}\noverride style.crate {\n  color = 'white'\n  (@hovered) { color = 'green' }\n}\n`, "crate", ["gap", "color", "@hovered", "@pressed"]],
    ["an `override` from the story", `${TINT}define style.crate {\n  (@hovered) { color = 'red' }\n  (@pressed) { color = 'blue' }\n}\noverride style.crate {\n  (@hovered) { color = tint }\n}\n`, "crate", ["@hovered", "@pressed"]],
    ["a property of the kind in the other spelling", `${TINT}override style {\n  border_color = tint\n  border_top_color = 'red'\n}\ndefine style.crate {\n  ['border-color'] = 'blue'\n}\n`, "crate", ["border-color", "border_top_color"]],
    ["a style that starts from another", `${TINT}define style.crate {\n  (@hovered) { color = 'green' }\n  (@pressed) { color = tint }\n  (@focused) { color = 'blue' }\n}\ndefine style.kid as crate {\n  (@checked) { color = tint }\n  (@focused) { color = tint }\n}\n`, "kid", ["@hovered", "@pressed", "@focused", "@checked"]],
  ])("%s", (_name, text, name, expected) => {
    expect(rulesOf(text, name)).toEqual(expected);
  });
});
